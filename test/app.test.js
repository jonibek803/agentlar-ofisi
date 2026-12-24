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
  assert.match(html, /9 ta AI agent/);
});

test("agent tasks run as background jobs with status polling", () => {
  assert.match(server, /runTeam\(message, async progress/);
  assert.match(server, /url\.pathname\.startsWith\("\/api\/jobs\/"\)/);
  assert.match(app, /\/api\/jobs\//);
  assert.match(app, /state\.status === "completed"/);
  assert.match(app, /state\.status === "failed"/);
});

test("long-running tasks report progress", () => {
  assert.match(server, /onProgress\(\{ current: i, total: agents\.length - 1, agent: agents\[i\] \}\)/);
  assert.match(app, /state\.progress\.agent/);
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
  assert.match(app, /item\.textContent = text/);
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
