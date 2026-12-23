import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GEMINI_API_KEY;
const ROOT = process.cwd();

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  if (req.url === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ status: "online", ai: !!API_KEY }));
  }

  if (req.url === "/api/boss" && req.method === "POST") {
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", async () => {
      try {
        const { message } = JSON.parse(body || "{}");
        if (!message) throw new Error("Xabar bo‘sh");

        if (!API_KEY) {
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({
            reply: "Men BOSSman. Hozir demo rejimdaman. Gemini API kaliti ulanmagan."
          }));
        }

        const ai = new GoogleGenAI({ apiKey: API_KEY });
        const result = await ai.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents: `Sen Agentlar ofisining BOSS AI yordamchisisan. O‘zbek tilida javob ber. Vazifalarni aniq rejalashtir va foydalanuvchiga yordam ber.\n\nFoydalanuvchi: ${message}`
        });

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ reply: result.text || "Javob olinmadi." }));
      } catch (error) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: error.message }));
      }
    });
    return;
  }

  const requested = req.url === "/" ? "/index.html" : decodeURIComponent(req.url.split("?")[0]);
  const file = path.join(ROOT, "public", requested);

  if (!file.startsWith(path.join(ROOT, "public"))) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Sahifa topilmadi");
    }
    const ext = path.extname(file);
    const types = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css",
      ".js": "text/javascript"
    };
    res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`Agentlar ofisi: ${PORT} portda ishga tushdi`);
});
