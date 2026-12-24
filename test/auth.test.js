import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test("administrator login protects API and logout ends session", { timeout: 20000 }, async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "production",
      GEMINI_API_KEY: "",
      ADMIN_PASSWORD: "test-admin-password",
      SESSION_SECRET: "test-session-secret-with-enough-length"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  const base = "http://127.0.0.1:" + port;
  let ready = false;
  try {
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw new Error("Server test jarayonida to‘xtadi.");
      try {
        const response = await fetch(base + "/api/session");
        if (response.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    assert.equal(ready, true, "Server test uchun ishga tushishi kerak.");

    const anonymous = await fetch(base + "/api/agents");
    assert.equal(anonymous.status, 401);

    const wrong = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong-password" })
    });
    assert.equal(wrong.status, 401);

    const login = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "test-admin-password" })
    });
    assert.equal(login.status, 200);
    const cookieHeader = login.headers.get("set-cookie") || "";
    assert.match(cookieHeader, /HttpOnly/);
    assert.match(cookieHeader, /SameSite=Strict/);
    assert.match(cookieHeader, /Secure/);
    const cookie = cookieHeader.split(";")[0];

    const authorized = await fetch(base + "/api/agents", { headers: { Cookie: cookie } });
    assert.equal(authorized.status, 200);
    const data = await authorized.json();
    assert.equal(data.agents.length, 9);

    const logout = await fetch(base + "/api/logout", { method: "POST" });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(base + "/api/agents");
    assert.equal(afterLogout.status, 401);
  } finally {
    child.kill("SIGTERM");
  }
});
