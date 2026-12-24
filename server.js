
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

async function ask(role, task, useSearch = false, useCode = false, attachments = []) {
  if (!KEY) throw new Error("GEMINI_API_KEY kiritilmagan");

  const ai = new GoogleGenAI({ apiKey: KEY });
  const prompt = `Sen ${role}san. O'zbek tilida ishlagin.
Vazifa: ${task}

Faqat haqiqatda bajargan ishingni bildir.
Internet yoki tashqi dasturdan foydalanmagan bo'lsang,
foydalandim deb aytma. Natijani aniq va tushunarli yoz.
${useSearch ? "Google Search orqali internetdan dolzarb ma'lumot izla. Muhim faktlarni manbalar bilan asosla." : ""}`;
  const contents = attachments.length
    ? [{ role: "user", parts: [{ text: prompt }, ...attachments.map(file => ({ inlineData: { mimeType: file.mimeType, data: file.data } }))] }]
    : prompt;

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
      const temporary = /500|502|503|504|UNAVAILABLE|overload|temporar/i.test(detail);
      // 429 kvota tugaganini bildiradi; qayta urinish kvotani tiklamaydi.
      if (!temporary || attempt === 2) throw error;
      const delay = 2000 * (attempt + 1);
      console.warn(`Gemini vaqtinchalik xatosi. ${delay}ms dan keyin qayta uriniladi.`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw new Error("Gemini javob bermadi. Keyinroq qayta urinib ko‘ring.");
}

async function runTeam(message, onProgress = () => {}, attachments = []) {
  // Bitta topshiriq uchun bitta Gemini so'rovi: API kvotasini tejaydi.
  await onProgress({ current: 1, total: 1, agent: agents[0] });
  const task = `Foydalanuvchi vazifasi: ${message}

Quyidagi mutaxassis rollarini bitta javob ichida qo'lla:
1. Reja agenti: vazifani bosqichlarga ajrat.
2. Tadqiqot agenti: mavjud bilimlaring asosida bahola; internetdan qidirdim deb da'vo qilma.
3. Tahlilchi: xavf, xato va mantiqiy kamchiliklarni aniqlagin.
4. Dasturchi: kerak bo'lsa texnik yechim yoki kod taklif qil.
5. Dizayner: kerak bo'lsa interfeys/vizual yechim taklif qil.
6. Marketing: kerak bo'lsa auditoriya va targ'ibot tomonini ko'rib chiq.
7. Ijro agenti: bajariladigan aniq amallarni yoz.
8. Loyiha menejeri: ustuvorlik va yakuniy nazoratni qil.

Natijani o'zbek tilida bitta yaxlit, amaliy hisobot shaklida ber.
Haqiqatan bajarilmagan tashqi amalni bajarildi deb ko'rsatma.`;
  const mediaNote = attachments.length ? `\n\nFoydalanuvchi ${attachments.length} ta media fayl biriktirdi. Har birini vizual tahlil qil. Video bo‘lsa: kadrlar ketma-ketligi, kamera harakati, montaj ritmi, rang, yorug‘lik, kompozitsiya va audio haqida fikr bildir; kuchli motion-design konsepsiyasi, sekundma-sekund montaj rejasi, transition, text animation, SFX va musiqa yo‘nalishini taklif qil. Rasm bo‘lsa: kompozitsiya, sifat, rang va tahrir/generatsiya uchun aniq prompt taklif qil. Faylni tahrir qildim yoki yangi media yaratdim deb yolg‘on aytma; faqat haqiqatan bajarilgan amalni bildir.` : "";
  const output = await ask(agents[0], task + mediaNote, false, false, attachments);
  const steps = [{ agent: agents[0], result: output.text, sources: output.sources }];
  await onProgress({ current: 1, total: 1, agent: agents[0] });
  return { reply: output.text, steps, sources: output.sources || [] };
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
      if (body.length + chunk.length > 60 * 1024 * 1024) {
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
        const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
        if (!message && !rawAttachments.length) throw new Error("Vazifa matni yoki media fayl yuboring.");
        if (rawAttachments.length > 4) throw new Error("Bir xabarda ko‘pi bilan 4 ta fayl yuborish mumkin.");
        let totalBytes = 0;
        const attachments = rawAttachments.map(file => {
          const mimeType = typeof file?.mimeType === "string" ? file.mimeType : "";
          const data = typeof file?.data === "string" ? file.data : "";
          if (!(mimeType.startsWith("image/") || ["video/mp4", "video/webm", "video/quicktime", "video/x-flv", "video/mpeg", "video/mpg", "video/avi", "video/x-msvideo", "video/wmv", "video/3gpp"].includes(mimeType))) throw new Error("Bu rasm yoki video formati qo‘llab-quvvatlanmaydi.");
          if (!data || !/^[A-Za-z0-9+/]+=*$/.test(data)) throw new Error("Media fayl formati noto‘g‘ri.");
          const size = Buffer.from(data, "base64").length;
          if (size > 20 * 1024 * 1024) throw new Error("Har bir fayl 20 MB dan kichik bo‘lishi kerak.");
          totalBytes += size;
          return { name: String(file.name || "media").slice(0, 150), mimeType, data };
        });
        if (totalBytes > 40 * 1024 * 1024) throw new Error("Barcha fayllar jami 40 MB dan oshmasligi kerak.");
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
        const initialJob = { status: "running", message, progress: { current: 0, total: 1, agent: "BOSS" }, createdAt: now };
        try {
          await saveJob(jobId, initialJob);
        } catch (error) {
          jobs.delete(jobId);
          res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ error: "Vazifani bazaga saqlab bo‘lmadi. Supabase sozlamalarini tekshiring: " + error.message }));
        }
        res.writeHead(202, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ jobId, status: "running" }));

        runTeam(message || "Biriktirilgan media fayllarni tahlil qil.", async progress => {
          const current = jobs.get(jobId);
          if (current?.status === "running") {
            await saveJob(jobId, { ...current, progress });
          }
        }, attachments)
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
