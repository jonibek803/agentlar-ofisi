
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";

const PORT = process.env.PORT || 3000;
const KEY = process.env.GEMINI_API_KEY;
const MODEL = "gemini-3.5-flash-lite";
const ROOT = path.dirname(fileURLToPath(import.meta.url));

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

async function ask(role, task) {
  if (!KEY) throw new Error("GEMINI_API_KEY kiritilmagan");

  const ai = new GoogleGenAI({ apiKey: KEY });
  const contents = `Sen ${role}san. O'zbek tilida ishlagin.
Vazifa: ${task}

Faqat haqiqatda bajargan ishingni bildir.
Internetga yoki tashqi dasturlarga kirmagan bo'lsang,
kirganman deb aytma. Natijani aniq va tushunarli yoz.`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: MODEL,
        contents
      });
      return response.text || "Javob olinmadi.";
    } catch (error) {
      const detail = String(error?.message || error);
      const temporary = /503|UNAVAILABLE|overload|temporar/i.test(detail);
      if (!temporary || attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 1200 * (attempt + 1)));
    }
  }

  throw new Error("Gemini javob bermadi. Keyinroq qayta urinib ko‘ring.");
}

async function runTeam(message) {
  const steps = [];
  let context = `Foydalanuvchi vazifasi: ${message}`;

  for (let i = 1; i < agents.length; i++) {
    const result = await ask(agents[i], `${context}

Oldingi agentlar natijalarini hisobga ol. O‘z roling doirasida aniq, amaliy natija ber.
Agar internet yoki tashqi tizimga ulanmagan bo‘lsang, buni ochiq ayt.`);
    steps.push({ agent: agents[i], result });
    context += `\n\n${agents[i]} natijasi:\n${result}`;
  }

  const final = await ask(agents[0], `Foydalanuvchi vazifasi: ${message}

Agentlar natijalari:
${context}

Barcha natijalarni birlashtir. Bajarilgan va faqat tavsiya qilingan ishlarni alohida ko‘rsat. Haqiqatda bajarilmagan ishni bajarildi deb yozma.`);
  steps.unshift({ agent: agents[0], result: final });
  return { reply: final, steps };
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      status: "online",
      ai: !!KEY,
      agents: agents.length
    }));
  }

  if (url.pathname === "/api/agents") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ agents }));
  }

  if (url.pathname === "/api/boss" && req.method === "POST") {
    let body = "";
    req.on("data", chunk => body += chunk);

    req.on("end", async () => {
      try {
        const { message } = JSON.parse(body || "{}");
        if (!message) throw new Error("Vazifa yozilmagan");

        const result = await runTeam(message);

        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8"
        });
        res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8"
        });
        res.end(JSON.stringify({ error: error.message }));
      }
    });
    return;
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
