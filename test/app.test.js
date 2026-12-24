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
  assert.match(server, /function taskNeedsCreative/);
  assert.match(server, /function taskNeedsMarketing/);
  assert.match(server, /name: "Loyiha menejeri"/);
  assert.match(server, /specialist\.attachments \|\| \[\]/);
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
  assert.match(app, /saveVideoForStudio/);
  assert.match(server, /inlineData: \{ mimeType: file\.mimeType, data: file\.data \}/);
  assert.match(server, /rawAttachments\.length > 4/);
  assert.match(server, /totalBytes > 50 \* 1024 \* 1024/);
});

test("larger media uploads are configured", () => {
  assert.ok(server.includes("80 * 1024 * 1024"));
  assert.ok(server.includes("25 * 1024 * 1024"));
  assert.ok(server.includes("50 * 1024 * 1024"));
  assert.match(server, /Har bir fayl 25 MB/);
  assert.match(server, /Barcha fayllar jami 50 MB/);
  assert.match(app, /25 MB dan katta/);
  assert.ok(app.includes("MAX_FILE=25*1024*1024"));
  assert.ok(html.includes("har biri 25 MB, jami 50 MB gacha"));
  assert.match(server, /https:\/\/aihorde\.net\/api\/v2\/generate\/async/);
  assert.match(app, /gen\.pollinations\.ai\/video/);
  assert.doesNotMatch(app, /location\.href="https:\/\/enter\.pollinations\.ai\/authorize/);
  assert.match(app, /Sahna rejasi tayyor/);
  assert.doesNotMatch(app, /generateFreeMotionVideo/);
  assert.match(server, /So‘rovdagi gaplarni ekranga yoziladigan matn deb/);
  assert.match(app, /detectMediaIntent/);
  assert.match(app, /if\(mediaIntent\)\{notice\.remove\(\);addExternalMediaHelp\(mediaIntent,message\);return\}/);
  assert.match(app, /So‘rovingiz bo‘yicha rasm tayyorlanmoqda/);
});

test("Motion Studio uses AI-generated image backgrounds with cinematic camera movement", () => {
  const studio = fs.readFileSync(new URL("../public/motion-studio.js", import.meta.url), "utf8");
  const page = fs.readFileSync(new URL("../public/motion-studio.html", import.meta.url), "utf8");
  assert.match(studio, /fetch\("\/api\/image-generate"/);
  assert.match(studio, /api\/image-jobs/);
  assert.match(studio, /const panX=/);
  assert.match(studio, /ctx\.drawImage\(photo/);
  assert.match(studio, /fade=Math\.min\(1,progress\*7/);
  assert.match(studio, /const shade=ctx\.createLinearGradient/);
  assert.match(page, /AI RASM ONLAYN/);
  assert.doesNotMatch(studio, /image\.pollinations\.ai\/prompt/);
});

test("free AI image generation uses the community image queue and returns a real image URL", () => {
  assert.match(server, /url\.pathname === "\/api\/image-generate"/);
  assert.match(server, /https:\/\/aihorde\.net\/api\/v2\/generate\/async/);
  assert.match(server, /api\/v2\/generate\/check/);
  assert.match(server, /api\/v2\/generate\/status/);
  assert.match(server, /apikey": "0000000000"/);
  assert.match(server, /image-jobs/ );
  assert.match(server, /url\.pathname\.endsWith\("\/file"\)/);
  assert.match(server, /let imagePrompt = brief/);
  assert.match(server, /AI rasm prompt optimizatsiyasi o‘tkazib yuborildi/);
  assert.match(app, /fetch\("\/api\/image-generate"/);
  assert.match(app, /api\/image-jobs/ );
  assert.match(app, /encodeURIComponent\(started\.jobId\)\+"\/file"/);
  assert.doesNotMatch(app, /image\.pollinations\.ai\/prompt/);
});

test("motion design requests generate an AI-image-based motion video in chat", () => {
  assert.match(app, /return"motion"/);
  assert.match(app, /async function generateChatMotionVideo/);
  assert.match(app, /canvas\.captureStream\(30\)/);
  assert.match(app, /new MediaRecorder/);
  assert.match(app, /seconds=10/);
  assert.match(app, /AI rasm asosidagi motion dizayn/);
  assert.match(app, /kind==="motion"/);
});

test("AI video prompts are semantically expanded and fake text-only fallback is disabled", () => {
  assert.match(server, /So‘rovdagi gaplarni ekranga yoziladigan matn deb/);
  assert.match(server, /4 ta izchil kadr/);
  assert.match(app, /\/api\/video-prompt/);
  assert.match(app, /AI video xizmatini ulash/);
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
  assert.match(motion, /async function importPendingVideo/);
  assert.match(motion, /agentlar-ofisi-media/);
  assert.match(motion, /Chatdan avtomatik yuklandi/);
  assert.match(motion, /getVideoStream/);
  assert.match(motion, /playbackRate=speed/);
  assert.match(motion, /enter\.pollinations\.ai\/authorize/);
  assert.match(motion, /gen\.pollinations\.ai\/video/);
  assert.match(motion, /budget:"0"/);
  assert.match(motion, /fetch\("\/api\/image-generate"/);
});


test("media creation bypasses the BOSS text pipeline", () => {
  assert.ok(app.includes("if(mediaIntent){notice.remove();addExternalMediaHelp(mediaIntent,message);return}"));
  assert.ok(app.includes('addTextMessage(result.reply||"Javob olinmadi.","bot")'));
  assert.doesNotMatch(app, /addTextMessage\(result\.reply\|\|"Javob olinmadi\.",\"bot\"\);if\(mediaIntent\)/);
});

test("real AI video is used only when a free provider model and quota are available", () => {
  assert.ok(app.includes("async function generateChatVideo"));
  assert.ok(app.includes("/video/models?free=true"));
  assert.ok(app.includes("if(!list.length)throw Error"));
  assert.ok(app.includes("AI video xizmatini ulash"));
  assert.doesNotMatch(app, /generateFreeMotionVideo/);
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
