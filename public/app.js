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

async function checkStatus() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (!response.ok) throw new Error("Server javob bermadi");
    const data = await response.json();
    statusText.textContent = data.ai ? "Gemini AI ulangan" : "API kalit topilmadi";
    statusText.classList.toggle("online", !!data.ai);
    teamCount.textContent = `${data.agents || 0} / 9`;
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
  addMessage("BOSS vazifani jamoaga taqsimlamoqda. Agentlar navbat bilan ishlayapti…", "bot");

  try {
    const response = await fetch("/api/boss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Server xatosi");
    const notice = messages.querySelector(".message.bot:last-of-type");
    if (notice && notice.textContent.startsWith("BOSS vazifani")) notice.remove();
    addMessage(data.reply || "Yakuniy javob olinmadi.", "bot");
    if (Array.isArray(data.steps)) showAgentResults(data.steps);
  } catch (error) {
    addMessage("Xatolik: " + error.message, "bot");
  } finally {
    setWorking(false);
  }
});

checkStatus();
setInterval(checkStatus, 60000);