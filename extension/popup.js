const CFG_PATHS = {
  cs2: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\csgo\\cfg\\",
  dota2: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\dota 2 beta\\game\\dota\\cfg\\gamestate_integration\\",
};
const TEXT_FIELDS = ["serverUrl", "token", "maxVideoSeconds", "photoMaxSeconds", "lang"];
const CHECKS = ["minimizeMainWindow", "scrollOnDeath", "scrollWhenGameClosed", "scrollInMainMenu", "dotaScrollDuringDraft"];
const DEFAULTS = {
  serverUrl: "https://tiktok.vnchx.com",
  maxVideoSeconds: 30,
  photoMaxSeconds: 15,
  lang: "auto",
  minimizeMainWindow: true,
  scrollWhenGameClosed: true,
  scrollInMainMenu: true,
};
const I18N = globalThis.__afterlifeI18n;
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);

let lang = I18N.detect("auto");
let lastStatus = {};
const t = (key, ...args) => I18N.t(lang, key, ...args);

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  // Only our own fixed strings (bold/code markup), never server or page data.
  document.querySelectorAll("[data-i18n-html]").forEach((el) => (el.innerHTML = t(el.dataset.i18nHtml)));
  document.querySelectorAll("[data-i18n-title]").forEach((el) => (el.title = t(el.dataset.i18nTitle)));
  renderStatus(lastStatus);
}

function renderStatus(st = {}) {
  lastStatus = st || {};
  $("dot").className = "dot" + (st.connected ? " on" : "");
  $("conn").textContent = t(st.connected ? "connected" : st.enabled ? "connecting" : "disconnected");
  $("game").textContent = st.game || t("idle");
  const reason = I18N.reason(lang, st.reason);
  $("state").textContent = st.enabled ? t(st.playing ? "playing" : "paused") + (reason ? ` · ${reason}` : "") : t("stopped");
  $("error").textContent = st.error || "";
  $("note").textContent = st.note ? t("reattached", st.note) : "";
  $("toggle").textContent = t(st.enabled ? "stop" : "start");
  $("toggle").className = st.enabled ? "stop" : "";
  $("toggle").dataset.action = st.enabled ? "stop" : "start";
}

async function load() {
  for (const game of Object.keys(CFG_PATHS)) $(`path-${game}`).textContent = CFG_PATHS[game];
  await send({ cmd: "status" });
  const s = await chrome.storage.local.get([...TEXT_FIELDS, ...CHECKS]);
  for (const k of TEXT_FIELDS) $(k).value = s[k] ?? DEFAULTS[k] ?? "";
  for (const k of CHECKS) $(k).checked = s[k] ?? DEFAULTS[k] ?? false;
  lang = I18N.detect($("lang").value);
  lastStatus = (await chrome.storage.session.get("status")).status || {};
  applyLang();
}

chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.status) renderStatus(changes.status.newValue);
});

$("toggle").addEventListener("click", async () => {
  const btn = $("toggle");
  btn.disabled = true;
  try {
    const res = await send({ cmd: btn.dataset.action === "stop" ? "stop" : "start" });
    if (res && !res.ok) $("error").textContent = res.error || t("failed");
  } finally {
    btn.disabled = false;
  }
});

// Language switches immediately and is saved on its own (no need to press Save).
$("lang").addEventListener("change", async () => {
  lang = I18N.detect($("lang").value);
  applyLang();
  await send({ cmd: "saveSettings", settings: { lang: $("lang").value } });
});

document.querySelectorAll("[data-dl]").forEach((btn) =>
  btn.addEventListener("click", async () => {
    try {
      await saveSettings(); // the .cfg embeds the server URL + token shown here
    } catch (_) {
      return;
    }
    const res = await send({ cmd: "downloadCfg", game: btn.dataset.dl });
    btn.textContent = t(res && res.ok ? "downloaded" : "failed");
    setTimeout(() => (btn.textContent = t("download")), 1500);
  }),
);

document.querySelectorAll("[data-copy]").forEach((btn) =>
  btn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(CFG_PATHS[btn.dataset.copy]);
    btn.textContent = t("copied");
    setTimeout(() => (btn.textContent = t("copyPath")), 1500);
  }),
);

$("regen").addEventListener("click", () => {
  $("token").value = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
});

async function saveSettings() {
  const token = $("token").value.trim();
  const serverUrl = $("serverUrl").value.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(token)) throw ($("error").textContent = t("errToken"));
  if (!/^https?:\/\/\S+$/i.test(serverUrl)) throw ($("error").textContent = t("errUrl"));
  const settings = {
    serverUrl,
    token,
    maxVideoSeconds: Number($("maxVideoSeconds").value) || 30,
    photoMaxSeconds: Number($("photoMaxSeconds").value) || 15,
    lang: $("lang").value,
  };
  for (const k of CHECKS) settings[k] = $(k).checked;
  await send({ cmd: "saveSettings", settings });
}

$("save").addEventListener("click", async () => {
  try {
    await saveSettings();
    $("saved").textContent = t("saved");
    setTimeout(() => ($("saved").textContent = ""), 1500);
  } catch (_) {}
});

load();
