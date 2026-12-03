const CFG_PATHS = {
  cs2: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\csgo\\cfg\\",
  dota2: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\dota 2 beta\\game\\dota\\cfg\\gamestate_integration\\",
};
const TEXT_FIELDS = ["serverUrl", "token", "maxVideoSeconds", "photoMaxSeconds"];
const CHECKS = ["minimizeMainWindow", "scrollOnDeath", "scrollWhenGameClosed", "scrollInMainMenu", "dotaScrollDuringDraft"];
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

function renderStatus(st = {}) {
  $("dot").className = "dot" + (st.connected ? " on" : "");
  $("conn").textContent = st.connected ? "Connected" : st.enabled ? "Connecting…" : "Disconnected";
  $("game").textContent = st.game || "Idle";
  $("state").textContent = st.enabled ? (st.playing ? "Playing PiP" : "Paused") + (st.reason ? ` · ${st.reason}` : "") : "Stopped";
  $("error").textContent = st.error || "";
  $("toggle").textContent = st.enabled ? "Stop" : "Start";
  $("toggle").className = st.enabled ? "stop" : "";
}

async function load() {
  for (const game of Object.keys(CFG_PATHS)) $(`path-${game}`).textContent = CFG_PATHS[game];
  await send({ cmd: "status" });
  const s = await chrome.storage.local.get([...TEXT_FIELDS, ...CHECKS]);
  const defaults = { serverUrl: "https://tiktok.vnchx.com", maxVideoSeconds: 30, photoMaxSeconds: 15, minimizeMainWindow: true, scrollWhenGameClosed: true, scrollInMainMenu: true };
  for (const k of TEXT_FIELDS) $(k).value = s[k] ?? defaults[k] ?? "";
  for (const k of CHECKS) $(k).checked = s[k] ?? defaults[k] ?? false;
  renderStatus((await chrome.storage.session.get("status")).status);
}

chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.status) renderStatus(changes.status.newValue);
});

$("toggle").addEventListener("click", async () => {
  const btn = $("toggle");
  btn.disabled = true;
  try {
    const res = await send({ cmd: btn.textContent === "Start" ? "start" : "stop" });
    if (res && !res.ok) $("error").textContent = res.error || "Failed";
  } finally {
    btn.disabled = false;
  }
});

document.querySelectorAll("[data-dl]").forEach((btn) =>
  btn.addEventListener("click", async () => {
    await saveSettings(); // the .cfg embeds the server URL + token shown here
    const res = await send({ cmd: "downloadCfg", game: btn.dataset.dl });
    btn.textContent = res && res.ok ? "Downloaded ✓" : "Failed";
    setTimeout(() => (btn.textContent = "Download .cfg"), 1500);
  }),
);

document.querySelectorAll("[data-copy]").forEach((btn) =>
  btn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(CFG_PATHS[btn.dataset.copy]);
    btn.textContent = "Copied ✓";
    setTimeout(() => (btn.textContent = "Copy path"), 1500);
  }),
);

$("regen").addEventListener("click", () => {
  $("token").value = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
});

async function saveSettings() {
  const token = $("token").value.trim();
  const serverUrl = $("serverUrl").value.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(token)) throw ($("error").textContent = "Token: letters, digits, - and _ only");
  if (!/^https?:\/\/\S+$/i.test(serverUrl)) throw ($("error").textContent = "Server URL must start with http(s)://");
  const settings = {
    serverUrl,
    token,
    maxVideoSeconds: Number($("maxVideoSeconds").value) || 30,
    photoMaxSeconds: Number($("photoMaxSeconds").value) || 15,
  };
  for (const k of CHECKS) settings[k] = $(k).checked;
  await send({ cmd: "saveSettings", settings });
}

$("save").addEventListener("click", async () => {
  try {
    await saveSettings();
    $("saved").textContent = "Saved ✓";
    setTimeout(() => ($("saved").textContent = ""), 1500);
  } catch (_) {}
});

load();
