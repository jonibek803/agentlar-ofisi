const loginScreen = document.getElementById("login-screen");
const loginForm = document.getElementById("login-form");
const loginPassword = document.getElementById("login-password");
const loginError = document.getElementById("login-error");
const loginButton = document.getElementById("login-button");
const appRoot = document.getElementById("app");
const logoutButton = document.getElementById("logout");

async function bootSession() {
  try {
    const response = await fetch("/api/session", { cache: "no-store" });
    const session = await response.json();
    if (!session.loginConfigured) {
      loginError.textContent = "Serverda ADMIN_PASSWORD sozlanmagan. Render muhitiga administrator parolini qo‘shish kerak.";
      return;
    }
    if (session.authenticated) {
      loginScreen.hidden = true;
      appRoot.hidden = false;
      loadAgents();
      checkStatus();
    }
  } catch {
    loginError.textContent = "Server bilan aloqa yo‘q. Birozdan keyin qayta urinib ko‘ring.";
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginButton.disabled = true;
  loginButton.textContent = "Tekshirilmoqda…";
  loginError.textContent = "";
  try {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: loginPassword.value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Kirish amalga oshmadi.");
    loginPassword.value = "";
    await bootSession();
  } catch (error) {
    loginError.textContent = error.message;
  } finally {
    loginButton.disabled = false;
    loginButton.textContent = "Kirish";
  }
});

logoutButton.addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  appRoot.hidden = true;
  loginScreen.hidden = false;
  loginPassword.focus();
});

const form = document.getElementById("chat");
const input = document.getElementById("message");
const messages = document.getElementById("messages");
const statusText = document.getElementById("status");
const sendButton = form.querySelector("button");
const agentsBox = document.getElementById("agents");
const teamCount = document.getElementById("team-count");

function addMessage(text, type) {
  const item = document.createElement("div");
  item.className = `message ${type}`;
  item.textContent = text;
  messages.appendChild(item);
  item.scrollIntoView({ behavior: "smooth", block: "end" });
  return item;
}

function showAgentResults(steps) {
  const panel = document.createElement("section");
  panel.className = "results";
  const heading = document.createElement("h3");
  heading.textContent = "Agentlar hisoboti";
  panel.appendChild(heading);
  (steps || []).forEach((step, index) => {
    const card = document.createElement("details");
    card.className = "result-card";
    if (index === 0) card.open = true;
    const summary = document.createElement("summary");
    summary.textContent = step.agent || "Agent";
    const body = document.createElement("p");
    body.textContent = step.result || "Natija yo‘q";
    card.append(summary, body);
    (step.sources || []).forEach(source => {
      if (!source.url || !(source.url.startsWith("https://") || source.url.startsWith("http://"))) return;
      const link = document.createElement("a");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.className = "source-link";
      link.textContent = "Manba: " + (source.title || source.url);
      card.appendChild(link);
    });
    panel.appendChild(card);
  });
  messages.appendChild(panel);
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

function setWorking(active) {
  sendButton.disabled = active;
  sendButton.textContent = active ? "Jamoa ishlayapti…" : "Boshlash ↑";
  input.disabled = active;
  agentsBox.classList.toggle("working", active);
  teamCount.textContent = active ? "ISH JARAYONIDA" : "9 / 9";
}

async function loadAgents() {
  try {
    const response = await fetch("/api/agents", { cache: "no-store" });
    if (!response.ok) throw new Error("Agentlar ro‘yxati olinmadi");
    const data = await response.json();
    const list = Array.isArray(data.agents) ? data.agents : [];
    agentsBox.replaceChildren();
    list.forEach((name) => {
      const card = document.createElement("div");
      card.className = "agent";
      const dot = document.createElement("span");
      dot.className = "agent-dot";
      const details = document.createElement("div");
      const title = document.createElement("b");
      title.textContent = name.split("—")[0].trim();
      const subtitle = document.createElement("small");
      subtitle.textContent = name.includes("—") ? name.split("—").slice(1).join("—").trim() : "AI mutaxassis";
      details.append(title, subtitle);
      card.append(dot, details);
      agentsBox.appendChild(card);
    });
    teamCount.textContent = `${list.length} / 9`;
  } catch {
    teamCount.textContent = "RO‘YXAT YO‘Q";
  }
}

async function checkStatus() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (!response.ok) throw new Error("Server javob bermadi");
    const data = await response.json();
    statusText.textContent = !data.ai ? "API kalit topilmadi" : data.persistence ? "AI va Supabase ulangan" : "AI ishlaydi • Supabase ulanmagan";
    statusText.classList.toggle("online", !!data.ai);
  } catch {
    statusText.textContent = "Server bilan aloqa yo‘q";
    statusText.classList.remove("online");
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = input.value.trim();
  if (!message || sendButton.disabled) return;
  addMessage(message, "user");
  input.value = "";
  setWorking(true);
  const notice = addMessage("BOSS vazifani jamoaga taqsimlamoqda. Agentlar navbat bilan ishlayapti…", "bot");

  try {
    const response = await fetch("/api/boss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });
    const started = await response.json();
    if (!response.ok) throw new Error(started.error || "Server xatosi");
    if (!started.jobId) throw new Error("Vazifa navbatga qo‘yilmadi.");

    let data = null;
    for (let attempt = 0; attempt < 450; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const poll = await fetch("/api/jobs/" + encodeURIComponent(started.jobId), { cache: "no-store" });
      const state = await poll.json();
      if (!poll.ok) throw new Error(state.error || "Vazifa holatini olishda xatolik");
      if (state.status === "completed") {
        data = state.result;
        break;
      }
      if (state.status === "failed") throw new Error(state.error || "Agentlar vazifani bajara olmadi.");
      if (state.progress) {
        notice.textContent = state.progress.agent + " ishlayapti… (" + state.progress.current + "/" + state.progress.total + "). Sahifani yopmang.";
      }
    }
    if (!data) throw new Error("Vazifa 15 daqiqada yakunlanmadi. Keyinroq qayta urinib ko‘ring.");
    notice.remove();
    addMessage(data.reply || "Yakuniy javob olinmadi.", "bot");
    if (Array.isArray(data.steps)) showAgentResults(data.steps);
    if (Array.isArray(data.sources) && data.sources.length) {
      addMessage("Tadqiqot agenti internetdan " + data.sources.length + " ta manba topdi. Manbalar agentlar hisobotida ko‘rsatilgan.", "bot");
    }
  } catch (error) {
    notice.textContent = "Xatolik: " + error.message;
  } finally {
    setWorking(false);
  }
});

bootSession();
setInterval(() => { if (!appRoot.hidden) checkStatus(); }, 60000);