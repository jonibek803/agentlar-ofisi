import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const schema = fs.readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");

test("server exposes nine specialist roles including BOSS", () => {
  const roles = server.match(/^\s+"[^"]+—[^"]+",?$/gm) || [];
  assert.equal(roles.length, 9);
  assert.match(html, /Media chat/);
});

test("agent tasks run as background jobs with status polling", () => {
  assert.match(server, /runTeam\(message \|\|/);
  assert.match(server, /url\.pathname\.startsWith\("\/api\/jobs\/"\)/);
  assert.match(app, /\/api\/jobs\//);
  assert.match(app, /d\.status==="completed"/);
  assert.match(app, /d\.status==="failed"/);
});

test("long-running tasks report progress", () => {
  assert.match(server, /onProgress\(\{ current: 1, total, agent: "Reja agenti"/);
  assert.match(server, /const specialists = \[/);
  assert.match(server, /BOSS — yakuniy nazorat/);
  assert.match(app, /d\.progress\.current/);
});

test("API validates task size and limits concurrent jobs", () => {
  assert.match(server, /message\.length > 6000/);
  assert.match(server, /activeJobs >= 2/);
  assert.match(server, /bodyTooLarge/);
});

test("temporary Gemini failures are retried", () => {
  assert.match(server, /500\|502\|503\|504/);
  assert.doesNotMatch(server, /RESOURCE_EXHAUSTED/);
  assert.match(server, /attempt === 2/);
});

test("UI inserts model output as text, not raw HTML", () => {
  assert.match(app, /body\.textContent=text/);
  assert.doesNotMatch(app, /\.innerHTML\s*=/);
});

test("agent API is protected by administrator sessions", () => {
  assert.match(server, /ADMIN_PASSWORD/);
  assert.match(server, /validSession\(req\)/);
  assert.match(server, /url\.pathname === "\/api\/login"/);
  assert.match(server, /url\.pathname === "\/api\/session"/);
  assert.match(html, /id="login-form"/);
  assert.match(app, /fetch\("\/api\/login"/);
  assert.match(app, /bootSession\(\)/);
});

test("public health endpoint does not expose the administrator password", () => {
  assert.match(server, /loginConfigured: !!ADMIN_PASSWORD/);
  assert.doesNotMatch(server, /password: ADMIN_PASSWORD/);
});

test("Supabase can persist job state outside server memory", () => {
  assert.match(server, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(server, /async function saveJob/);
  assert.match(server, /async function loadJob/);
  assert.match(server, /agent_jobs/);
  assert.match(server, /persistence: HAS_SUPABASE/);
  assert.match(schema, /create table if not exists public\.agent_jobs/);
  assert.match(schema, /enable row level security/);
  assert.match(schema, /grant all on table public\.agent_jobs to service_role/);
});

test("Supabase job records include the original user task", () => {
  assert.match(server, /message: job\.message \|\| null/);
  assert.match(server, /message, progress:/);
  assert.match(schema, /message text/);
});

test("media chat accepts image and video attachments for Gemini analysis", () => {
  assert.match(html, /id="file-input"/);
  assert.match(app, /fileToBase64|toBase64/);
  assert.match(server, /inlineData: \{ mimeType: file\.mimeType, data: file\.data \}/);
  assert.match(server, /rawAttachments\.length > 4/);
  assert.match(server, /totalBytes > 40 \* 1024 \* 1024/);
});

test("larger media uploads are configured", () => {
  assert.ok(server.includes("60 * 1024 * 1024"));
  assert.ok(server.includes("20 * 1024 * 1024"));
  assert.ok(server.includes("40 * 1024 * 1024"));
  assert.ok(app.includes("MAX_FILE=20*1024*1024"));
  assert.ok(html.includes("har biri 20 MB, jami 40 MB gacha"));
  assert.match(app, /https:\/\/reframe-os\.netlify\.app\//);
  assert.match(app, /https:\/\/image\.pollinations\.ai\/prompt/);
  assert.match(app, /gen\.pollinations\.ai\/video/);
  assert.doesNotMatch(app, /location\.href="https:\/\/enter\.pollinations\.ai\/authorize/);
  assert.match(app, /Sahna rejasi tayyor/);
  assert.doesNotMatch(app, /generateFreeMotionVideo/);
  assert.match(app, /So‘rovdagi gaplarni ekranga yoziladigan matn deb/);
  assert.match(app, /detectMediaIntent/);
  assert.match(app, /if\(mediaIntent\)\{notice\.remove\(\);addExternalMediaHelp\(mediaIntent,message\);return\}/);
  assert.match(app, /So‘rovingiz bo‘yicha rasm tayyorlanmoqda/);
});

test("AI video prompts are semantically expanded and fake text-only fallback is disabled", () => {
  assert.match(server, /So‘rovdagi gaplarni ekranga yoziladigan matn deb/);
  assert.match(server, /4 ta izchil kadr/);
  assert.match(app, /\/api\/video-prompt/);
  assert.match(app, /soxta, faqat yozuvlardan iborat video chiqarmadim/);
  assert.doesNotMatch(app, /generateFreeMotionVideo/);
});

test("AI video output is validated and long jobs are polled", () => {
  assert.match(app, /async function readGeneratedVideo/);
  assert.match(app, /pollChatVideoJob/);
  assert.match(app, /application\/json/);
  assert.match(app, /video\//);
  assert.ok(app.includes("Videoni ochish / saqlash"));
  assert.match(server, /SameSite=Lax/);
});
test("free local motion studio is available without external media API", () => {
  const studio = fs.readFileSync(new URL("../public/motion-studio.html", import.meta.url), "utf8");
  const motion = fs.readFileSync(new URL("../public/motion-studio.js", import.meta.url), "utf8");
  assert.match(app, /\/motion-studio\.html/);
  assert.match(studio, /id="stage"/);
  assert.match(studio, /9:16 — Reels/);
  assert.match(studio, /Video yaratish/);
  assert.match(studio, /Rasm saqlash/);
  assert.match(motion, /canvas\.toBlob/);
  assert.match(motion, /canvas\.captureStream\(30\)/);
  assert.match(motion, /new MediaRecorder/);
  assert.match(motion, /agentlar-ofisi-motion\./);
  assert.match(studio, /id="sourceVideo"/);
  assert.match(studio, /id="aiImageBtn"/);
  assert.match(studio, /id="connectAiBtn"/);
  assert.match(studio, /id="aiVideoBtn"/);
  assert.match(studio, /id="trimStart"/);
  assert.match(studio, /id="speed"/);
  assert.match(studio, /id="videoCaption"/);
  assert.match(studio, /Montajni eksport/);
  assert.match(motion, /getVideoStream/);
  assert.match(motion, /playbackRate=speed/);
  assert.match(motion, /enter\.pollinations\.ai\/authorize/);
  assert.match(motion, /gen\.pollinations\.ai\/video/);
  assert.match(motion, /budget:"0"/);
  assert.match(motion, /image\.pollinations\.ai\/prompt/);
});


test("video generation starts independently from agent completion", () => {
  assert.match(app, /if\(!r\.ok\)throw Error\(started\.error\|\|"Server xatosi"\);if\(mediaIntent\)addExternalMediaHelp\(mediaIntent,message\);const result=await pollJob/);
  assert.doesNotMatch(app, /addTextMessage\(result\.reply\|\|"Javob olinmadi\.","bot"\);if\(mediaIntent\)addExternalMediaHelp/);
  assert.match(app, /const model=entry\.id\|\|entry\.name\|\|entry\.model/);
  assert.match(app, /allowed_durations/);
  assert.match(app, /tashlab ber/);
});


test("chat creates an exportable motion-video fallback when free AI video is unavailable", () => {
  assert.match(app, /async function generateFreeMotionVideo/);
  assert.match(app, /canvas\.captureStream\(30\)/);
  assert.match(app, /new MediaRecorder/);
  assert.match(app, /Professional motion-design video render qilinmoqda/);
  assert.match(app, /Pollinations hisobida bepul video modeli mavjud emas/);
  assert.match(app, /result\.fallback\?"MOTION VIDEO — TAYYOR"/);
  assert.match(app, /agentlar-ofisi-video\."/);
});


test("motion video director skill is installed and used to optimize provider prompts", () => {
  const skill = fs.readFileSync(new URL("../skills/motion-video/SKILL.md", import.meta.url), "utf8");
  assert.ok(skill.includes("Quality gate"));
  assert.ok(skill.includes("actual video file"));
  assert.ok(server.includes('url.pathname === "/api/video-prompt"'));
  assert.ok(server.includes('skills/motion-video/SKILL.md'));
  assert.ok(app.includes('fetch("/api/video-prompt"'));
  assert.ok(app.includes("encodeURIComponent(optimizedPrompt)"));
});
