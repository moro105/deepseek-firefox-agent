const $ = id => document.getElementById(id);
let history = [];
let approvalResolver = null;
let busy = false;
let currentContext = null;
const MEMORY_CATEGORIES = ["facts", "preferences", "projects", "instructions", "notes"];

$("settingsToggle").addEventListener("click", () => $("settings").classList.toggle("hidden"));
$("saveSettings").addEventListener("click", saveSettings);
$("saveMemory").addEventListener("click", saveMemory);
$("send").addEventListener("click", sendMessage);
$("prompt").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
$("approve").addEventListener("click", () => finishApproval(true));
$("deny").addEventListener("click", () => finishApproval(false));

async function init() {
  const s = await browser.storage.local.get(["apiKey", "model", "memoryEnabled"]);
  $("apiKey").value = s.apiKey || "";
  $("model").value = s.model || "deepseek-flash";
  $("memoryEnabled").checked = s.memoryEnabled !== false;
  await loadMemory();
  await updateTabInfo();

  browser.tabs.onActivated.addListener(() => updateTabInfo());
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (tab?.active && (changeInfo.status === "complete" || changeInfo.url || changeInfo.title)) {
      updateTabInfo();
    }
  });
  if (browser.windows?.onFocusChanged) {
    browser.windows.onFocusChanged.addListener(windowId => {
      if (windowId !== browser.windows.WINDOW_ID_NONE) updateTabInfo();
    });
  }

  browser.runtime.onMessage.addListener(msg => {
    if (msg?.type === "REQUEST_TOOL_APPROVAL") return requestApproval(msg);
    if (msg?.type === "ACTIVE_CONTEXT_UPDATED" && msg.context) {
      renderLiveContext(msg.context);
    }
  });
}

function renderLiveContext(ctx) {
  currentContext = ctx;
  const tab = ctx?.tab;
  const page = ctx?.page;
  if (!tab) {
    $("tabInfo").textContent = "No active tab";
    $("tabInfo").title = "";
    return;
  }
  const title = (page?.title || tab.title || "").trim();
  const url = (page?.url || tab.url || "").trim();
  const label = title ? `${title} — ${url}` : (url || "Current tab");
  $("tabInfo").textContent = label.slice(0, 72);
  $("tabInfo").title = `${title}\n${url}`;
}

async function loadMemory() {
  const memory = await browser.runtime.sendMessage({ type: "GET_STRUCTURED_MEMORY" });
  $("structuredMemory").value = JSON.stringify(memory, null, 2);
}

async function updateTabInfo() {
  const ctx = await browser.runtime.sendMessage({ type: "GET_LIVE_CONTEXT" }).catch(() => null);
  if (ctx) {
    renderLiveContext(ctx);
    return;
  }
  const t = await browser.runtime.sendMessage({ type: "GET_ACTIVE_TAB" }).catch(() => null);
  $("tabInfo").textContent = t ? (t.title || t.url || "Current tab").slice(0, 72) : "No active tab";
}

async function saveSettings() {
  await browser.storage.local.set({
    apiKey: $("apiKey").value.trim(),
    model: $("model").value.trim() || "deepseek-flash",
    memoryEnabled: $("memoryEnabled").checked
  });
  $("settingsStatus").textContent = "Settings saved locally.";
  setTimeout(() => { $("settingsStatus").textContent = ""; }, 2500);
}

async function saveMemory() {
  try {
    const parsed = JSON.parse($("structuredMemory").value);
    for (const key of Object.keys(parsed)) if (!MEMORY_CATEGORIES.includes(key)) throw new Error("Unknown category: " + key);
    for (const key of MEMORY_CATEGORIES) if (parsed[key] !== undefined && !Array.isArray(parsed[key])) throw new Error(key + " must be an array.");
    const result = await browser.runtime.sendMessage({ type: "SAVE_STRUCTURED_MEMORY", memory: parsed });
    $("structuredMemory").value = JSON.stringify(result.memory, null, 2);
    $("memoryStatus").textContent = "Structured memory saved locally.";
  } catch (e) { $("memoryStatus").textContent = "Memory not saved: " + (e.message || e); }
}

function addBubble(text, who = "assistant", extra = "") {
  const el = document.createElement("div");
  el.className = `bubble ${who} ${extra}`.trim();
  el.textContent = text;
  $("chat").appendChild(el);
  $("chat").scrollTop = $("chat").scrollHeight;
  return el;
}

async function sendMessage() {
  if (busy) return;
  const text = $("prompt").value.trim();
  if (!text) return;
  const s = await browser.storage.local.get(["apiKey"]);
  if (!s.apiKey) {
    $("settings").classList.remove("hidden");
    addBubble("Please add your DeepSeek API key in Settings first.", "assistant", "error");
    return;
  }
  $("prompt").value = "";
  addBubble(text, "user");
  busy = true;
  $("send").disabled = true;
  const wait = addBubble("Thinking…", "assistant");
  try {
    const result = await browser.runtime.sendMessage({ type: "DEEPSEEK_CHAT", text, history });
    wait.remove();
    history = result.history || history;
    if (result.context) renderLiveContext(result.context);
    addBubble(result.reply || "No response.", "assistant");
    await loadMemory();
  } catch (e) {
    wait.remove();
    addBubble(e.message || String(e), "assistant", "error");
  } finally {
    busy = false;
    $("send").disabled = false;
  }
}

function requestApproval(msg) {
  return new Promise(resolve => {
    approvalResolver = resolve;
    $("approvalTitle").textContent = "High-risk action needs approval";
    $("approvalDetails").textContent = (msg.riskReason || "This action may have important consequences.") + "\n\nTool: " + msg.tool + "\nArguments: " + JSON.stringify(msg.args, null, 2) + (msg.explanation ? "\n\nAgent note: " + msg.explanation : "");
    $("approval").classList.remove("hidden");
  });
}

function finishApproval(approved) {
  if (!approvalResolver) return;
  const resolve = approvalResolver;
  approvalResolver = null;
  $("approval").classList.add("hidden");
  resolve({ approved });
}

init();
