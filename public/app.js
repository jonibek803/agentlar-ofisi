const form = document.getElementById("chat");
const input = document.getElementById("message");
const messages = document.getElementById("messages");
const statusText = document.getElementById("status");
const sendButton = form.querySelector("button");

function addMessage(text, type) {
  const item = document.createElement("div");
  item.className = `message ${type}`;
  item.textContent = text;
  messages.appendChild(item);
  item.scrollIntoView({ behavior: "smooth", block: "end" });
}

async function checkStatus() {
  try {
    const response = await fetch("/api/health");
    const data = await response.json();
    statusText.textContent = data.ai ? "AI ulangan" : "Demo rejim";
  } catch {
    statusText.textContent = "Server bilan aloqa yo‘q";
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = input.value.trim();
  if (!message) return;

  addMessage(message, "user");
  input.value = "";
  sendButton.disabled = true;
  sendButton.textContent = "...";

  try {
    const response = await fetch("/api/boss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Xatolik yuz berdi");
    addMessage(data.reply, "bot");
  } catch (error) {
    addMessage("Xatolik: " + error.message, "bot");
  } finally {
    sendButton.disabled = false;
    sendButton.textContent = "Yuborish ↑";
  }
});

checkStatus();
