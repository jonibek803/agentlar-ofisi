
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
  res.setHeader("Set-Cookie", SESSION_COOKIE + "=" + encodeURIComponent(token) + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200" + secure);
}
function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", SESSION_COOKIE + "=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" + secure);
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
const imageJobs = new Map();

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

function taskNeedsWeb(message) {
  return /internet|onlayn|hozirgi|bugungi|so'nggi|so‘nggi|yangilik|narx|bozor|raqobatchi|manba|tadqiqot|statistika|202[5-9]|202[0-9]/i.test(message);
}
function taskNeedsCode(message) {
  return /kod|dastur|sayt|ilova|server|api|debug|xato|funksiya|javascript|python|html|css|sql|github|supabase|render/i.test(message);
}
function taskNeedsCreative(message) {
  return /rasm|surat|video|rolik|reels|motion|animats|dizayn|design|logo|banner|poster|afisha|montaj|edit/i.test(message);
}
function taskNeedsMarketing(message) {
  return /instagram|smm|marketing|target|reklama|brend|kontent|auditoriya|followers|obunachi|sotuv/i.test(message);
}

async function runTeam(message, onProgress = () => {}, attachments = []) {
  const steps = [];
  const needsWeb = taskNeedsWeb(message);
  const needsCode = taskNeedsCode(message);
  const needsCreative = taskNeedsCreative(message);
  const needsMarketing = taskNeedsMarketing(message);
  const mediaNote = attachments.length
    ? `\nFoydalanuvchi ${attachments.length} ta rasm/video biriktirdi. Fayllarni ko'rib, aniq dalillarga tayangan holda tahlil qil. Video bo'lsa kadrlar ketma-ketligi, kamera harakati, montaj ritmi, rang, yorug'lik, kompozitsiya, transition, text animation, SFX va musiqa yo'nalishini ko'rib chiq. Rasm bo'lsa kompozitsiya, sifat, rang va tahrir bo'yicha fikr bildir. Faylni o'zgartirdim yoki yangi media yaratdim deb da'vo qilma.`
    : "";
  const context = `Foydalanuvchining asl topshirig'i: ${message}${mediaNote}\n\nTopshiriqni mustaqil tushun. Keraksiz savol bilan ishni to'xtatma; yetishmayotgan mayda tafsilotlarda oqilona taxmin qil va taxminni ochiq ayt. Bajarilmagan ishni bajarildi deb ko'rsatma.`;

  await onProgress({ current: 1, total: 6, agent: "Reja agenti", detail: "Vazifa tushunilib, ish rejasi tuzilmoqda" });
  const plan = await ask("Reja agenti", context + "\n\nVazifani 3-6 aniq bosqichga ajrat. Maqsad, kerakli natija, cheklovlar va tekshiruv mezonlarini yoz. Hozircha yakuniy javob bermagin.", false, false, []);
  steps.push({ agent: "Reja agenti", result: plan.text, sources: plan.sources || [] });

  const specialists = [
    { name: "Tadqiqot agenti", instruction: "Kerakli faktlar, dalillar va variantlarni o'rgan. Faqat zarur bo'lsa internetdan izla; manbalarni tekshir va taxminni fakt sifatida yozma.", search: needsWeb },
    { name: "Tahlilchi agent", instruction: "Reja va biriktirilgan media materiallarini tanqidiy tekshir. Mantiqiy xatolar, xavflar, noma'lum jihatlar va sifat mezonlarini aniqlagin.", attachments },
    ...(needsCode
      ? [{ name: "Dasturchi agent", instruction: "Texnik yechimni ishlab chiq. Kod kerak bo'lsa to'liq, ishlatishga tayyor va xavfsiz kod yoz; mavjud loyiha kontekstiga zid taxmin qilma.", code: true }]
      : needsCreative
        ? [{ name: "Dizayner agenti", instruction: "Professional vizual konsepsiya, kompozitsiya, rang, tipografiya, kadrlar, harakat va yakuniy media sifati bo'yicha aniq yechim ishlab chiq." }]
        : needsMarketing
          ? [{ name: "Marketing agenti", instruction: "Auditoriya, pozitsiyalash, taklif, kanal va natija ko'rsatkichlariga asoslangan marketing yechimini ishlab chiq." }]
          : [{ name: "Ijro agenti", instruction: "Topshiriq uchun amaliy natija, bajarish materiallari va aniq keyingi ishlarni tayyorla." }]),
    ...(needsCreative && needsMarketing ? [{ name: "Marketing agenti", instruction: "Auditoriya, platforma, kontent tarqatish va natija ko'rsatkichlari bo'yicha marketing rejasini ishlab chiq." }] : []),
    { name: "Loyiha menejeri", instruction: "Oldingi agentlar natijalarini ko'rib chiq. To'liqlik, muddat, ustuvorlik, xavf va yakuniy tekshiruvni bahola. Yetishmayotgan muhim ishni ko'rsat." }
  ];
  const total = specialists.length + 2;
  const outputs = [];
  for (let i = 0; i < specialists.length; i++) {
    const specialist = specialists[i];
    await onProgress({ current: i + 2, total, agent: specialist.name, detail: specialist.name + " ishlayapti" });
    const prior = outputs.length
      ? "\n\nOLDINGI AGENTLAR NATIJALARI:\n" + outputs.map(x => "### " + x.agent + "\n" + x.result).join("\n\n")
      : "";
    const result = await ask(
      specialist.name,
      context + "\n\nBOSS tuzgan reja:\n" + plan.text + prior + "\n\nSening alohida vazifang: " + specialist.instruction + "\nFaqat o'z yo'nalishing bo'yicha puxta natija tayyorla.",
      !!specialist.search,
      !!specialist.code,
      specialist.attachments || []
    );
    outputs.push({ agent: specialist.name, result: result.text, sources: result.sources || [] });
    steps.push(outputs[outputs.length - 1]);
  }

  await onProgress({ current: total, total, agent: "BOSS — yakuniy nazorat", detail: "Barcha agentlar natijalari tekshirilib, yakuniy javob tayyorlanmoqda" });
  const synthesis = await ask("BOSS — bosh direktor va sifat nazoratchisi",
    context + "\n\nISH REJASI:\n" + plan.text + "\n\nMUTAXASSISLAR NATIJALARI:\n" + outputs.map(x => "### " + x.agent + "\n" + x.result).join("\n\n") +
    "\n\nBarcha natijalarni solishtir, qarama-qarshiliklarni hal qil va foydalanuvchiga bitta yaxlit, aniq, amaliy javob ber. Loyiha menejeri topgan kamchiliklarni yakuniy javobda tuzat. Vazifa matn, reja yoki kontent so'rasa, tayyor variantni ber. Texnik topshiriq bo'lsa, bajarish uchun kerakli kod/ko'rsatmalarni to'liq ber. Tashqi amal yoki media generatsiyasi haqiqatda bajarilmagan bo'lsa, buni ochiq ayt. Keraksiz agent ichki jarayonlarini ko'rsatma.",
    false, false, []);
  steps.push({ agent: "BOSS — yakuniy nazorat", result: synthesis.text, sources: synthesis.sources || [] });
  const sources = [...steps.flatMap(x => x.sources || [])].filter((x, i, a) => a.findIndex(y => y.url === x.url) === i);
  return { reply: synthesis.text, steps, sources };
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

  if (url.pathname === "/api/video-prompt" && req.method === "POST") {
    try {
      const payload = await readJson(req, 12000);
      const brief = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
      if (!brief) throw new Error("Video topshirig‘i bo‘sh.");
      const skill = fs.readFileSync(path.join(ROOT, "skills/motion-video/SKILL.md"), "utf8");
      const result = await ask("Motion Video Director — professional motion-design rejissyori",
        skill + "\n\nFOYDALANUVCHI TOPSHIRIG‘I:\n" + brief +
        "\n\nFoydalanuvchi topshirig‘ini mazmunan talqin qil: u nimani ko‘rishni xohlayapti, qaysi obyekt/qahramonlar ko‘rinishi, ular nima ish qilishi va voqea qayerda kechishi kerak. So‘rovdagi gaplarni ekranga yoziladigan matn deb QABUL QILMA. Ekranda matn, subtitr, sarlavha yoki logo faqat foydalanuvchi aynan shuni so‘raganida bo‘lsin. Bitta inglizcha, ishlab chiqarishga tayyor text-to-video prompt yoz. 4 ta izchil kadrni vaqt bo‘yicha tasvirla: (1) ochilish va joy, (2) asosiy qahramon/obyekt harakati, (3) yaqin plan va muhim detal, (4) yakuniy kadr. Har kadrda aniq vizual obyekt, fizik harakat, kamera rakursi va kamera harakati bo‘lsin. Foydalanuvchi bergan brend, ism, kiyim, joy va obyektlarni saqla; yangi odam yoki voqeani o‘zboshimchalik bilan qo‘shma. 9:16, 1080x1920, 30fps, 8–12 seconds. Natural cinematic motion, coherent scene continuity, realistic lighting, purposeful editing. NEGATIVE: no prompt text displayed on screen, no random typography, no poster, no slideshow, no static image, no generic abstract shapes unless explicitly requested. Faqat promptni qaytar; izoh, sarlavha yoki markdown qo‘shma.",
        false, false, []);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ prompt: result.text.trim() }));
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: error.message || "Video prompt tayyorlanmadi." }));
    }
  }

  if (url.pathname === "/api/image-generate" && req.method === "POST") {
    try {
      const payload = await readJson(req, 12000);
      const brief = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
      if (!brief) throw new Error("Rasm topshirig‘i bo‘sh.");
      if (brief.length > 3000) throw new Error("Rasm topshirig‘i 3000 belgidan oshmasin.");
      for (const [id, job] of imageJobs) if (Date.now() - job.createdAt > 30 * 60 * 1000) imageJobs.delete(id);
      if ([...imageJobs.values()].filter(job => job.status === "running").length >= 2) {
        res.writeHead(429, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ error: "Hozir ikkita rasm navbatda. Bittasi tugagach qayta urinib ko‘ring." }));
      }
      const id = randomUUID();
      imageJobs.set(id, { status: "running", progress: "Rasm uchun prompt tayyorlanmoqda…", createdAt: Date.now() });
      res.writeHead(202, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ jobId: id, status: "running" }));
      (async () => {
        let imagePrompt = brief;
        try {
          const optimized = await ask("Professional AI Image Director",
            "Turn this Uzbek user brief into one precise English text-to-image prompt. Preserve the requested subject, identity, objects, setting, brand details and intended style. Do not turn the prompt into visible text. Choose a strong composition, lighting, camera/lens, materials, color grade and professional art direction. For a vertical social image use a 9:16 portrait composition. Add a concise negative prompt after ### to avoid artifacts, extra fingers, warped text/logos, duplicate subjects and low quality. Return only the prompt.\n\nUSER BRIEF:\n" + brief,
            false, false, []);
          if (optimized.text?.trim()) imagePrompt = optimized.text.trim();
        } catch (error) {
          console.warn("AI rasm prompt optimizatsiyasi o‘tkazib yuborildi:", error.message);
        }
        const headers = { "apikey": "0000000000", "Client-Agent": "agentlar-ofisi:1.0:anonymous", "User-Agent": "agentlar-ofisi/1.0" };
        const response = await fetch("https://aihorde.net/api/v2/generate/async", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: imagePrompt,
            params: { n: 1, width: 768, height: 1344, steps: 24, cfg_scale: 7.5, sampler_name: "k_euler", karras: true },
            nsfw: false, censor_nsfw: true, trusted_workers: false, slow_workers: true, extra_slow_workers: true,
            allow_downgrade: true, dry_run: false
          }),
          signal: AbortSignal.timeout(20000)
        });
        const accepted = await response.json().catch(() => ({}));
        if (!response.ok || !accepted.id) throw new Error(accepted.message || "Bepul rasm navbati so‘rovni qabul qilmadi (HTTP " + response.status + ").");
        const hordeId = String(accepted.id);
        let completed = false;
        for (let attempt = 0; attempt < 450; attempt++) {
          const current = imageJobs.get(id);
          if (!current || current.status !== "running") return;
          imageJobs.set(id, { ...current, progress: "AI Horde navbatida rasm yaratilmoqda… (" + (attempt + 1) + "/180)" });
          await new Promise(resolve => setTimeout(resolve, 2000));
          const checkResponse = await fetch("https://aihorde.net/api/v2/generate/check/" + encodeURIComponent(hordeId), {
            headers, signal: AbortSignal.timeout(12000)
          });
          const check = await checkResponse.json().catch(() => ({}));
          if (!checkResponse.ok) throw new Error(check.message || "Rasm navbati tekshirilayotganda xatolik.");
          if (check.faulted) throw new Error("Bepul rasm serveridagi ishchi vazifani bajara olmadi. Qayta urinib ko‘ring.");
          if (check.done) { completed = true; break; }
        }
        if (!completed) throw new Error("Bepul rasm navbati 15 daqiqada tugamadi. Keyinroq urinib ko‘ring.");
        const resultResponse = await fetch("https://aihorde.net/api/v2/generate/status/" + encodeURIComponent(hordeId), {
          headers, signal: AbortSignal.timeout(15000)
        });
        const result = await resultResponse.json().catch(() => ({}));
        const imageUrl = result.generations?.[0]?.img;
        if (!resultResponse.ok || typeof imageUrl !== "string" || !imageUrl.startsWith("https://")) {
          throw new Error(result.message || "Rasm yaratildi, lekin tayyor fayl havolasi olinmadi.");
        }
        imageJobs.set(id, { status: "completed", result: { imageUrl, model: result.generations?.[0]?.model || "AI Horde", seed: result.generations?.[0]?.seed || null }, createdAt: Date.now() });
      })().catch(error => {
        imageJobs.set(id, { status: "failed", error: error.message || "Rasm yaratilmadi.", createdAt: Date.now() });
      });
      return;
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: error.message || "Rasm topshirig‘i qabul qilinmadi." }));
    }
  }

  if (url.pathname.startsWith("/api/image-jobs/") && url.pathname.endsWith("/file") && req.method === "GET") {
    const id = url.pathname.slice("/api/image-jobs/".length, -"/file".length);
    const job = imageJobs.get(id);
    if (!job || job.status !== "completed" || !job.result?.imageUrl) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ error: "Tayyor rasm topilmadi." }));
    }
    try {
      const target = new URL(job.result.imageUrl);
      if (target.protocol !== "https:") throw new Error("Rasm manzili xavfsiz emas.");
      const upstream = await fetch(target, { signal: AbortSignal.timeout(20000) });
      if (!upstream.ok) throw new Error("AI rasm faylini yuklab bo‘lmadi.");
      const declaredSize = Number(upstream.headers.get("content-length") || 0);
      if (declaredSize > 15 * 1024 * 1024) throw new Error("AI rasm fayli hajmi ruxsat etilgan chegaradan oshdi.");
      const type = (upstream.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (!["image/png", "image/jpeg", "image/webp"].includes(type)) throw new Error("AI xizmatidan rasm formati noto‘g‘ri qaytdi.");
      const bytes = Buffer.from(await upstream.arrayBuffer());
      if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error("AI rasm fayli hajmi ruxsat etilgan chegaradan oshdi.");
      res.writeHead(200, { "Content-Type": type, "Content-Length": String(bytes.length), "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" });
      return res.end(bytes);
    } catch (error) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ error: error.message || "Rasm fayli olinmadi." }));
    }
  }

  if (url.pathname.startsWith("/api/image-jobs/") && req.method === "GET") {
    const id = url.pathname.slice("/api/image-jobs/".length);
    const job = imageJobs.get(id);
    res.writeHead(job ? 200 : 404, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(job || { error: "Rasm vazifasi topilmadi. Server qayta ishga tushgan bo‘lishi mumkin." }));
  }

  if (url.pathname === "/api/boss" && req.method === "POST") {
    let body = "";
    let bodyTooLarge = false;
    req.on("data", chunk => {
      if (body.length + chunk.length > 80 * 1024 * 1024) {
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
          if (size > 25 * 1024 * 1024) throw new Error("Har bir fayl 20 MB dan kichik bo‘lishi kerak.");
          totalBytes += size;
          return { name: String(file.name || "media").slice(0, 150), mimeType, data };
        });
        if (totalBytes > 50 * 1024 * 1024) throw new Error("Barcha fayllar jami 40 MB dan oshmasligi kerak.");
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
