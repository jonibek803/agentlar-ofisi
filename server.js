
import http from "node:http";
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const PORT = process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || ADMIN_PASSWORD;
let SUPABASE_URL = process.env.SUPABASE_URL || "";
while (SUPABASE_URL.endsWith("/")) SUPABASE_URL = SUPABASE_URL.slice(0, -1);
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const HAS_SUPABASE = !!(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
const MODEL = "gemini-3.5-flash-lite";
const ROOT = path.dirname(fileURLToPath(import.meta.url));


const loginAttempts = new Map();
const SESSION_COOKIE = "ofis_session";
const SESSION_TTL = 12 * 60 * 60 * 1000;

function signSession(payload) {
  return createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
}
function validSession(req) {
  if (!ADMIN_PASSWORD || !SESSION_SECRET) return false;
  const cookie = req.headers.cookie || "";
  const match = cookie.split(";").map(v => v.trim()).find(v => v.startsWith(SESSION_COOKIE + "="));
  if (!match) return false;
  let token;
  try { token = decodeURIComponent(match.slice(SESSION_COOKIE.length + 1)); }
  catch { return false; }
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;
  const expected = signSession(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return Number.isFinite(data.exp) && data.exp > Date.now();
  } catch { return false; }
}
function setSessionCookie(res) {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_TTL })).toString("base64url");
  const token = payload + "." + signSession(payload);
  const secure = "; Secure";
  res.setHeader("Set-Cookie", SESSION_COOKIE + "=" + encodeURIComponent(token) + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200" + secure);
}
function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", SESSION_COOKIE + "=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0" + secure);
}
function readJson(req, limit = 20000) {
  return new Promise((resolve, reject) => {
    let body = "";
    let tooLarge = false;
    req.on("data", chunk => {
      if (body.length + chunk.length > limit) { tooLarge = true; return; }
      body += chunk;
    });
    req.on("end", () => {
      if (tooLarge) return reject(Object.assign(new Error("So‘rov juda katta."), { statusCode: 413 }));
      try { resolve(JSON.parse(body || "{}")); }
      catch { reject(new Error("So‘rov formati noto‘g‘ri.")); }
    });
    req.on("error", reject);
  });
}

const jobs = new Map();

async function supabaseRequest(resource, options = {}) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/" + resource, {
    ...options,
    headers: {
      // Supabase sb_secret_* keys are API keys, not JWTs.
      // Send them only in the apikey header; Bearer would cause Invalid JWT.
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error("Supabase saqlash xatosi (" + response.status + "): " + detail.slice(0, 300));
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function saveJob(jobId, job) {
  jobs.set(jobId, job);
  if (!HAS_SUPABASE) return;
  const row = {
    id: jobId,
    message: job.message || null,
    status: job.status,
    progress: job.progress || null,
    result: job.result || null,
    error: job.error || null,
    created_at: new Date(job.createdAt || Date.now()).toISOString(),
    updated_at: new Date().toISOString()
  };
  await supabaseRequest("agent_jobs?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(row)
  });
}

async function loadJob(jobId) {
  if (jobs.has(jobId)) return jobs.get(jobId);
  if (!HAS_SUPABASE) return null;
  const rows = await supabaseRequest("agent_jobs?id=eq." + encodeURIComponent(jobId) + "&select=*");
  if (!Array.isArray(rows) || !rows.length) return null;
  const row = rows[0];
  let job = {
    message: row.message,
    status: row.status,
    progress: row.progress,
    result: row.result,
    error: row.error,
    createdAt: Date.parse(row.created_at) || Date.now()
  };
  if (job.status === "running") {
    job = { status: "failed", error: "Server qayta ishga tushgan. Bu vazifa avtomatik davom ettirilmadi.", createdAt: job.createdAt };
    await saveJob(jobId, job);
  }
  jobs.set(jobId, job);
  return job;
}

const agents = [
  "BOSS — vazifani boshqarish va yakuniy nazorat",
  "Reja agenti — vazifani bosqichlarga ajratish",
  "Tadqiqot agenti — mavjud bilimlar asosida ma’lumot yig‘ish",
  "Tahlilchi agent — ma’lumotlarni tekshirish va xulosa qilish",
  "Dasturchi agent — texnik yechim va kod takliflari",
  "Dizayner agenti — interfeys va vizual yechimlar",
  "Marketing agenti — auditoriya va targ‘ibot rejasi",
  "Ijro agenti — bajarish rejasini shakllantirish",
  "Loyiha menejeri — muddat, ustuvorlik va yakuniy hisobot"
];

async function ask(role, task, useSearch = false, useCode = false) {
  if (!KEY) throw new Error("GEMINI_API_KEY kiritilmagan");

  const ai = new GoogleGenAI({ apiKey: KEY });
  const contents = `Sen ${role}san. O'zbek tilida ishlagin.
Vazifa: ${task}

Faqat haqiqatda bajargan ishingni bildir.
Internet yoki tashqi dasturdan foydalanmagan bo'lsang,
foydalandim deb aytma. Natijani aniq va tushunarli yoz.
${useSearch ? "Google Search orqali internetdan dolzarb ma'lumot izla. Muhim faktlarni manbalar bilan asosla." : ""}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: MODEL,
        contents,
        ...(useSearch ? { config: { tools: [{ googleSearch: {} }] } } : useCode ? { config: { tools: [{ codeExecution: {} }] } } : {})
      });
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const sources = chunks
        .map(item => item.web)
        .filter(item => item?.uri)
        .map(item => ({ title: item.title || item.uri, url: item.uri }));
      return { text: response.text || "Javob olinmadi.", sources };
    } catch (error) {
      const detail = String(error?.message || error);
      const temporary = /429|500|502|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|overload|temporar|rate.?limit/i.test(detail);
      if (!temporary || attempt === 2) throw error;
      const delay = 2000 * (attempt + 1);
      console.warn(`Gemini vaqtinchalik xatosi. ${delay}ms dan keyin qayta uriniladi.`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw new Error("Gemini javob bermadi. Keyinroq qayta urinib ko‘ring.");
}

async function runTeam(message, onProgress = () => {}) {
  const steps = [];
  let context = `Foydalanuvchi vazifasi: ${message}`;

  for (let i = 1; i < agents.length; i++) {
    const isResearch = agents[i].startsWith("Tadqiqot agenti");
    const isDeveloper = agents[i].startsWith("Dasturchi agent");
    const output = await ask(agents[i], `${context}

Oldingi agentlar natijalarini hisobga ol. O‘z roling doirasida aniq, amaliy natija ber.
${isResearch ? "Internetdan Google Search orqali izlanish olib bor, topilgan manbalarni keltir." : "Tadqiqot agenti topgan manbalarga tayangan holda ishlagin."}`, isResearch, isDeveloper);
    steps.push({ agent: agents[i], result: output.text, sources: output.sources });
    await onProgress({ current: i, total: agents.length - 1, agent: agents[i] });
    context += `\n\n${agents[i]} natijasi:\n${output.text}`;
  }

  const finalOutput = await ask(agents[0], `Foydalanuvchi vazifasi: ${message}

Agentlar natijalari:
${context}

Barcha natijalarni birlashtir. Bajarilgan va faqat tavsiya qilingan ishlarni alohida ko‘rsat. Internetdan foydalanilgan bo‘lsa, manbalar ro‘yxati borligini ayt. Haqiqatda bajarilmagan ishni bajarildi deb yozma.`);
  steps.unshift({ agent: agents[0], result: finalOutput.text, sources: [] });
  const sources = [...new Map(steps.flatMap(step => step.sources || []).map(source => [source.url, source])).values()];
  return { reply: finalOutput.text, steps, sources };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/api/login" && req.method === "POST") {
    if (!ADMIN_PASSWORD) {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: "Kirish paroli serverda sozlanmagan. Render muhitida ADMIN_PASSWORD kiriting." }));
    }
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress || "unknown";
    const attempt = loginAttempts.get(ip) || { count: 0, until: 0 };
    if (attempt.until > Date.now() && attempt.count >= 5) {
      res.writeHead(429, { "Content-Type": "application/json; charset=utf-8", "Retry-After": String(Math.ceil((attempt.until - Date.now()) / 1000)) });
      return res.end(JSON.stringify({ error: "Ko‘p urinish bo‘ldi. 15 daqiqadan keyin qayta urinib ko‘ring." }));
    }
    try {
      const payload = await readJson(req, 3000);
      const supplied = typeof payload.password === "string" ? payload.password : "";
      const a = Buffer.from(supplied);
      const b = Buffer.from(ADMIN_PASSWORD);
      const ok = a.length === b.length && timingSafeEqual(a, b);
      if (!ok) {
        const next = attempt.until > Date.now() ? attempt : { count: 0, until: Date.now() + 15 * 60 * 1000 };
        next.count++;
        loginAttempts.set(ip, next);
        res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ error: "Parol noto‘g‘ri." }));
      }
      loginAttempts.delete(ip);
      setSessionCookie(res);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ authenticated: true }));
    } catch (error) {
      res.writeHead(error.statusCode || 400, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: error.message }));
    }
  }

  if (url.pathname === "/api/session" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ authenticated: validSession(req), loginConfigured: !!ADMIN_PASSWORD }));
  }

  if (url.pathname === "/api/logout" && req.method === "POST") {
    clearSessionCookie(res);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ authenticated: false }));
  }

  if (url.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      status: "online",
      ai: !!KEY,
      loginConfigured: !!ADMIN_PASSWORD,
      persistence: HAS_SUPABASE,
      agents: agents.length
    }));
  }

  if (url.pathname.startsWith("/api/") && !["/api/health", "/api/session", "/api/login", "/api/logout"].includes(url.pathname) && !validSession(req)) {
    res.writeHead(401, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ error: "Kirish talab qilinadi. Avval administrator paroli bilan kiring." }));
  }

  if (url.pathname === "/api/agents") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ agents }));
  }

  if (url.pathname === "/api/boss" && req.method === "POST") {
    let body = "";
    let bodyTooLarge = false;
    req.on("data", chunk => {
      if (body.length + chunk.length > 20000) {
        bodyTooLarge = true;
        return;
      }
      body += chunk;
    });

    req.on("end", async () => {
      try {
        if (bodyTooLarge) {
          res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ error: "Vazifa matni juda uzun. 6000 belgidan qisqaroq yozing." }));
        }
        let payload;
        try {
          payload = JSON.parse(body || "{}");
        } catch {
          throw new Error("So‘rov formati noto‘g‘ri. Qayta urinib ko‘ring.");
        }
        const message = typeof payload.message === "string" ? payload.message.trim() : "";
        if (!message) throw new Error("Vazifa yozilmagan");
        if (message.length > 6000) throw new Error("Vazifa 6000 belgidan oshmasligi kerak.");

        const now = Date.now();
        for (const [id, job] of jobs) {
          if (now - job.createdAt > 60 * 60 * 1000) jobs.delete(id);
        }
        const activeJobs = [...jobs.values()].filter(job => job.status === "running").length;
        if (activeJobs >= 2) {
          res.writeHead(429, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ error: "Hozir ikkita vazifa bajarilmoqda. Bittasi tugagach qayta urinib ko‘ring." }));
        }

        const jobId = randomUUID();
        const initialJob = { status: "running", message, progress: { current: 0, total: agents.length - 1, agent: "Reja agenti" }, createdAt: now };
        try {
          await saveJob(jobId, initialJob);
        } catch (error) {
          jobs.delete(jobId);
          res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ error: "Vazifani bazaga saqlab bo‘lmadi. Supabase sozlamalarini tekshiring: " + error.message }));
        }
        res.writeHead(202, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ jobId, status: "running" }));

        runTeam(message, async progress => {
          const current = jobs.get(jobId);
          if (current?.status === "running") {
            await saveJob(jobId, { ...current, progress });
          }
        })
          .then(async result => {
            await saveJob(jobId, { status: "completed", result, createdAt: Date.now() });
          })
          .catch(async error => {
            const failed = { status: "failed", error: error.message || "Noma’lum xatolik", createdAt: Date.now() };
            try { await saveJob(jobId, failed); }
            catch (saveError) { console.error("Vazifa xatosini Supabase’ga saqlab bo‘lmadi:", saveError.message); }
          });
      } catch (error) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: error.message }));
      }
    });
    return;
  }

  if (url.pathname.startsWith("/api/jobs/") && req.method === "GET") {
    const jobId = url.pathname.slice("/api/jobs/".length);
    let job;
    try { job = await loadJob(jobId); }
    catch (error) {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: "Vazifa holatini bazadan olishda xatolik: " + error.message }));
    }
    res.writeHead(job ? 200 : 404, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(job || { error: "Vazifa topilmadi yoki server qayta ishga tushgan." }));
  }

  const requested = url.pathname === "/"
    ? "/index.html"
    : decodeURIComponent(url.pathname);

  const dir = path.resolve(ROOT, "public");
  const file = path.resolve(dir, "." + requested);

  if (!file.startsWith(dir + path.sep) && file !== dir) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404);
      return res.end("Sahifa topilmadi");
    }

    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8"
    };

    res.writeHead(200, {
      "Content-Type":
        types[path.extname(file)] || "application/octet-stream"
    });
    res.end(data);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Agentlar ofisi ishga tushdi: " + PORT);
});
