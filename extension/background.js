// Service worker: WebSocket client for the server, chrome.debugger driver for the
// TikTok tab, window minimize/restore, and .cfg downloads.

importScripts("i18n.js");
const I18N = globalThis.__afterlifeI18n;

const DEFAULTS = {
  serverUrl: "https://tiktok.vnchx.com",
  token: "",
  enabled: false,
  activeTabId: null,
  windowId: null,
  // Playback
  scrollOnDeath: false,
  maxVideoSeconds: 30,
  photoMaxSeconds: 15,
  minimizeMainWindow: true,
  // Sent to the server, which decides play/pause
  scrollWhenGameClosed: true,
  scrollInMainMenu: true,
  dotaScrollDuringDraft: false,
  // UI language: "auto" (Ukrainian for uk/ru browsers), "en" or "uk"
  lang: "auto",
};

const TIKTOK_URLS = ["https://www.tiktok.com/*", "https://tiktok.com/*"];
const TIKTOK_HOME = "https://www.tiktok.com/foryou";
const POLL_MS = 500;
const KEEPALIVE_ALARM = "keepalive";
const CFG_PATHS = {
  cs2: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\csgo\\cfg\\",
  dota2: "C:\\Program Files (x86)\\Steam\\steamapps\\common\\dota 2 beta\\game\\dota\\cfg\\gamestate_integration\\",
};

// ---------------------------------------------------------------- runtime state
// Lost whenever Chrome stops the service worker; resume() rebuilds it from storage.
const rt = {
  ws: null,
  connected: false,
  reconnectDelay: 1000,
  reconnectTimer: null,
  tabId: null,
  shouldPlay: null,
  needPip: false,
  game: null,
  reason: "",
  error: "",
  pollTimer: null,
  tickBusy: false,
  lastPipAttempt: 0,
  starting: null,
  note: "", // last time Chrome dropped the debugger session and we reattached
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let chain = Promise.resolve();
// Serialises everything that touches the tab so a state change never interleaves
// with a half-finished scroll or PiP open.
// Each job gets at most 15s: one hung job must never block respawn handling.
function enqueue(fn) {
  const p = chain.then(() => withTimeout(fn(), 15000, "queued job")).catch((e) => console.warn("[afterlife]", e));
  chain = p;
  return p;
}

// ---------------------------------------------------------------- settings
async function getSettings() {
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  if (!s.token) {
    s.token = newToken();
    await chrome.storage.local.set({ token: s.token });
  }
  return s;
}

function newToken() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

function baseUrl(serverUrl) {
  return String(serverUrl || DEFAULTS.serverUrl).trim().replace(/\/+$/, "");
}

async function publishStatus() {
  const s = await getSettings();
  await chrome.storage.session.set({
    status: {
      enabled: s.enabled,
      connected: rt.connected,
      game: rt.game,
      reason: rt.reason,
      playing: rt.shouldPlay === true,
      error: rt.error,
      note: rt.note,
    },
  });
  chrome.action.setBadgeText({ text: s.enabled ? (rt.connected ? (rt.shouldPlay ? "▶" : "on") : "…") : "" });
  chrome.action.setBadgeBackgroundColor({ color: rt.connected ? "#10b981" : "#71717a" });
}

async function tr(key, ...args) {
  return I18N.t(I18N.detect((await getSettings()).lang), key, ...args);
}

function setError(msg) {
  rt.error = msg || "";
  publishStatus();
}

// ---------------------------------------------------------------- debugger / CDP
async function cdp(method, params = {}) {
  if (rt.tabId == null) throw new Error("not attached");
  return chrome.debugger.sendCommand({ tabId: rt.tabId }, method, params);
}

function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function evaluate(expression, { userGesture = false, awaitPromise = false, timeoutMs = 5000 } = {}) {
  const res = await withTimeout(
    cdp("Runtime.evaluate", { expression, userGesture, awaitPromise, returnByValue: true }),
    timeoutMs,
    "Runtime.evaluate",
  );
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || "evaluate failed");
  return res.result ? res.result.value : undefined;
}

async function attach(tabId) {
  rt.tabId = tabId;
  try {
    // Survives a service-worker restart: if this works we are still attached.
    await evaluate("1");
    return;
  } catch (_) {}
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
  } catch (e) {
    rt.tabId = null;
    throw e;
  }
}

async function detach() {
  const tabId = rt.tabId;
  rt.tabId = null;
  if (tabId != null) {
    try {
      await chrome.debugger.detach({ tabId });
    } catch (_) {}
  }
}

function waitForTabLoad(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const done = () => {
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") done();
    };
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === "complete" && done(), done);
  });
}

async function findOrOpenTikTok(s) {
  if (s.activeTabId != null) {
    try {
      const tab = await chrome.tabs.get(s.activeTabId);
      if (/^https:\/\/(www\.)?tiktok\.com\//.test(tab.url || "")) return tab;
    } catch (_) {}
  }
  const tabs = await chrome.tabs.query({ url: TIKTOK_URLS });
  const tab = tabs.find((t) => t.active) || tabs[0];
  if (tab) return tab;
  const created = await chrome.tabs.create({ url: TIKTOK_HOME, active: true });
  await waitForTabLoad(created.id);
  return chrome.tabs.get(created.id);
}

// Tabs opened before the extension was installed have no content script: reload once.
async function ensureContentScript() {
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 10; j++) {
      try {
        if ((await evaluate("typeof window.__tiktokDocPipOpen")) === "function") return;
      } catch (_) {}
      await sleep(500);
    }
    if (i === 0) {
      await chrome.tabs.reload(rt.tabId);
      await waitForTabLoad(rt.tabId);
    }
  }
  throw new Error(await tr("errNoScript"));
}

// ---------------------------------------------------------------- window helpers
async function windowId() {
  if (rt.tabId == null) return null;
  try {
    return (await chrome.tabs.get(rt.tabId)).windowId;
  } catch (_) {
    return null;
  }
}

async function setMinimized(minimized) {
  const id = await windowId();
  if (id == null) return;
  try {
    const win = await chrome.windows.get(id);
    if ((win.state === "minimized") === minimized) return;
    await chrome.windows.update(id, { state: minimized ? "minimized" : "normal" });
  } catch (e) {
    console.warn("[afterlife] window state", e);
  }
}

async function isMinimized() {
  const id = await windowId();
  if (id == null) return false;
  try {
    return (await chrome.windows.get(id)).state === "minimized";
  } catch (_) {
    return false;
  }
}

// ---------------------------------------------------------------- TikTok actions
async function tryOpenPip() {
  try {
    const v = await evaluate("window.__tiktokDocPipOpen ? window.__tiktokDocPipOpen() : 'not-ready'", {
      userGesture: true,
      awaitPromise: true,
      timeoutMs: 8000,
    });
    if (v === "ok" || v === "already-open") return "ok";
    if (v === "not-ready") return "not-ready";
    if (v === "unsupported") setError(await tr("errUnsupported"));
    else console.warn("[afterlife] PiP open:", v);
  } catch (e) {
    console.warn("[afterlife] PiP open", e);
  }
  return "failed";
}

async function openDocPip() {
  rt.lastPipAttempt = Date.now();
  let status = await tryOpenPip();
  if (status === "failed" && (await isMinimized())) {
    await setMinimized(false);
    await sleep(150);
    status = await tryOpenPip();
  }
  if (status !== "ok") return false;
  rt.needPip = false;
  if ((await getSettings()).minimizeMainWindow) await setMinimized(true);
  return true;
}

async function closeDocPip() {
  try {
    await evaluate("window.__tiktokDocPipClose && window.__tiktokDocPipClose()");
  } catch (_) {}
}

async function pauseAll() {
  try {
    await evaluate("window.__tiktokPauseAll && window.__tiktokPauseAll()");
  } catch (_) {}
}

async function playActive() {
  try {
    await evaluate("window.__tiktokPlayActive ? window.__tiktokPlayActive() : null", {
      userGesture: true,
      awaitPromise: true,
    });
  } catch (_) {}
}

async function pressArrowDown() {
  if (await evaluate("window.__tiktokIsTyping ? window.__tiktokIsTyping() : false")) return false;
  const key = { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 };
  await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  return true;
}

// Tries TikTok's next button, then a trusted ArrowDown, then the same again with the
// window restored (a minimized window can stall TikTok's scroll animation). Each
// attempt is verified by checking that the active post actually changed.
async function scrollNext() {
  const activeKey = () => evaluate("window.__tiktokActiveKey ? window.__tiktokActiveKey() : ''");
  try {
    const before = await activeKey();
    const moved = async () => {
      for (let i = 0; i < 6; i++) {
        await sleep(150);
        if ((await activeKey()) !== before) return true;
      }
      return false;
    };
    const attempt = async () => {
      if ((await evaluate("window.__tiktokClickNext ? window.__tiktokClickNext() : 'missing'", { userGesture: true })) === "clicked" && (await moved())) return "button";
      if ((await pressArrowDown()) && (await moved())) return "key";
      return "";
    };

    let how = await attempt();
    if (!how && (await isMinimized())) {
      await setMinimized(false);
      await sleep(200);
      how = (await attempt()) && "restored-window";
      if ((await getSettings()).minimizeMainWindow) await setMinimized(true);
    }
    console.info("[afterlife] scroll next:", how || "FAILED (post did not change)");

    await evaluate("window.__tiktokResetPost && window.__tiktokResetPost()");
    if (rt.shouldPlay) await playActive();
  } catch (e) {
    console.warn("[afterlife] scroll", e);
  }
}

// ---------------------------------------------------------------- play / pause state
async function applyState(msg) {
  rt.game = msg.game || null;
  rt.reason = msg.reason || "";
  const play = !!msg.play;
  if (play === rt.shouldPlay) return publishStatus();
  rt.shouldPlay = play;
  publishStatus();
  if (rt.tabId == null) return;

  if (play) {
    const s = await getSettings();
    try {
      await evaluate("window.__tiktokPipState && (window.__tiktokPipState.manualPaused = false)");
    } catch (_) {}
    if (msg.is_death && s.scrollOnDeath) await scrollNext();
    await playActive();
    rt.needPip = true;
    await openDocPip();
    startPolling();
  } else {
    rt.needPip = false;
    stopPolling();
    await closeDocPip();
    await pauseAll();
    if ((await getSettings()).minimizeMainWindow) await setMinimized(true);
  }
}

function startPolling() {
  if (rt.pollTimer) return;
  rt.pollTimer = setInterval(() => {
    if (rt.tickBusy) return;
    rt.tickBusy = true;
    enqueue(tick).finally(() => {
      rt.tickBusy = false;
    });
  }, POLL_MS);
}

function stopPolling() {
  clearInterval(rt.pollTimer);
  rt.pollTimer = null;
}

async function tick() {
  const now = Date.now();
  if (!rt.shouldPlay || rt.tabId == null) return;

  const s = await getSettings();
  if (rt.needPip && now - rt.lastPipAttempt > 1000) await openDocPip();

  const cfg = JSON.stringify({
    maxVideoSeconds: s.maxVideoSeconds,
    photoMaxSeconds: s.photoMaxSeconds,
    lang: I18N.detect(s.lang),
  });
  let info;
  try {
    info = await evaluate(
      `(window.__tiktokConfigure && window.__tiktokConfigure(${cfg}), window.__tiktokTick ? window.__tiktokTick() : null)`,
    );
  } catch (_) {
    return;
  }
  if (!info) return;

  // Auto-skip and Next run inside the PiP (content.js autopilot). We only step in when
  // its click on TikTok's next button didn't happen (button missing or disabled).
  if (info.needsFallback) {
    console.info("[afterlife] in-page next was", info.lastResult, "- falling back");
    return scrollNext();
  }
}

// ---------------------------------------------------------------- WebSocket
async function connectWs() {
  const s = await getSettings();
  if (!s.enabled || rt.ws) return;
  clearTimeout(rt.reconnectTimer);
  rt.reconnectTimer = null;

  const url = `${baseUrl(s.serverUrl).replace(/^http/i, "ws")}/ws?token=${encodeURIComponent(s.token)}`;
  let ws;
  try {
    ws = new WebSocket(url);
  } catch (e) {
    setError(await tr("errBadUrl", e.message));
    return;
  }
  rt.ws = ws;

  ws.onopen = () => {
    rt.connected = true;
    rt.reconnectDelay = 1000;
    rt.error = "";
    sendConfig(s);
    publishStatus();
  };
  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch (_) {
      return;
    }
    if (msg.type === "state") enqueue(() => applyState(msg));
  };
  ws.onclose = () => {
    if (rt.ws !== ws) return;
    rt.ws = null;
    rt.connected = false;
    publishStatus();
    scheduleReconnect();
  };
  ws.onerror = () => {};
}

function sendConfig(s) {
  if (!rt.ws || rt.ws.readyState !== WebSocket.OPEN) return;
  rt.ws.send(
    JSON.stringify({
      type: "config",
      scroll_when_game_closed: !!s.scrollWhenGameClosed,
      scroll_in_main_menu: !!s.scrollInMainMenu,
      dota_scroll_during_draft: !!s.dotaScrollDuringDraft,
    }),
  );
}

async function scheduleReconnect() {
  if (!(await getSettings()).enabled || rt.reconnectTimer) return;
  const delay = rt.reconnectDelay;
  rt.reconnectDelay = Math.min(30000, rt.reconnectDelay * 2);
  rt.reconnectTimer = setTimeout(() => {
    rt.reconnectTimer = null;
    connectWs();
  }, delay);
}

function closeWs() {
  clearTimeout(rt.reconnectTimer);
  rt.reconnectTimer = null;
  const ws = rt.ws;
  rt.ws = null;
  rt.connected = false;
  if (ws) ws.close();
}

// ---------------------------------------------------------------- start / stop
async function start() {
  await chrome.storage.local.set({ enabled: true });
  rt.error = "";
  try {
    await resume();
    return { ok: true };
  } catch (e) {
    await stop();
    setError(e.message || String(e));
    return { ok: false, error: rt.error };
  }
}

// Idempotent: (re)builds tab attachment + socket from storage. Runs on Start, on
// service-worker wake-up and on every keepalive alarm.
function resume() {
  if (!rt.starting) {
    rt.starting = (async () => {
      const s = await getSettings();
      if (!s.enabled) return;
      if (rt.tabId == null) {
        const tab = await findOrOpenTikTok(s);
        await attach(tab.id);
        await chrome.storage.local.set({ activeTabId: tab.id, windowId: tab.windowId });
        await ensureContentScript();
        rt.shouldPlay = null; // force the server snapshot to be applied
      }
      chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
      await connectWs();
      publishStatus();
    })().finally(() => {
      rt.starting = null;
    });
  }
  return rt.starting;
}

async function stop() {
  await chrome.storage.local.set({ enabled: false });
  chrome.alarms.clear(KEEPALIVE_ALARM);
  closeWs();
  stopPolling();
  rt.needPip = false;
  rt.shouldPlay = null;
  rt.game = null;
  rt.reason = "";
  if (rt.tabId != null) {
    await closeDocPip();
    await pauseAll();
    await setMinimized(false);
  } else {
    const { activeTabId } = await getSettings();
    if (activeTabId != null) await closePageWithoutDebugger(activeTabId);
  }
  await detach();
  publishStatus();
}

// ---------------------------------------------------------------- .cfg files
function cfgText(game, s) {
  const uri = `${baseUrl(s.serverUrl)}/gsi?token=${s.token}`;
  const data =
    game === "cs2"
      ? ['"provider" "1"', '"map" "1"', '"round" "1"', '"player_id" "1"', '"player_state" "1"']
      : ['"provider" "1"', '"map" "1"', '"player" "1"', '"hero" "1"'];
  const title = game === "cs2" ? "TikTok Integration" : "Dota 2 TikTok Integration";
  return [
    `"${title}"`,
    "{",
    `    "uri" "${uri}"`,
    '    "timeout" "5.0"',
    '    "buffer" "0.1"',
    '    "throttle" "0.1"',
    '    "heartbeat" "5.0"',
    '    "auth"',
    "    {",
    `        "token" "${s.token}"`,
    "    }",
    '    "data"',
    "    {",
    ...data.map((d) => `        ${d}`),
    "    }",
    "}",
    "",
  ].join("\r\n");
}

async function downloadCfg(game) {
  const s = await getSettings();
  const filename = game === "cs2" ? "gamestate_integration_tiktok_cs2.cfg" : "gamestate_integration_tiktok_dota2.cfg";
  // data: URL, because URL.createObjectURL does not exist in MV3 service workers.
  // octet-stream, not text/plain: Chrome on Windows renames text/plain downloads with
  // an unregistered extension (.cfg) to .txt.
  const url = `data:application/octet-stream,${encodeURIComponent(cfgText(game, s))}`;
  await chrome.downloads.download({ url, filename, conflictAction: "overwrite", saveAs: false });
  return { ok: true, path: CFG_PATHS[game] };
}

// ---------------------------------------------------------------- events
chrome.runtime.onInstalled.addListener(async () => {
  await getSettings();
  publishStatus();
});

chrome.runtime.onStartup.addListener(() => resume().catch((e) => setError(e.message)));

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) resume().catch((e) => setError(e.message));
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId == null || source.tabId !== rt.tabId) return;
  const tabId = rt.tabId;
  rt.tabId = null;
  stopPolling();
  console.warn("[afterlife] debugger detached:", reason);
  if (reason === "canceled_by_user") {
    // Chrome's debugging bar was closed (its ✕ and Cancel both report this): respect
    // it, but close the PiP / pause TikTok first so nothing stays over the game. That
    // can't go through the debugger any more, so use chrome.scripting.
    closePageWithoutDebugger(tabId)
      .then(() => stop())
      .then(async () => setError(await tr("errCancelled")));
    return;
  }
  // Chrome sometimes drops the session by itself ("target_closed") while the tab is
  // still alive. Reattach instead of switching off, or the PiP would stay up on respawn.
  rt.note = `${new Date().toLocaleTimeString()} ${reason}`;
  reattach(tabId);
});

async function closePageWithoutDebugger(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: () => {
        if (window.__tiktokDocPipClose) window.__tiktokDocPipClose();
        if (window.__tiktokPauseAll) window.__tiktokPauseAll();
      },
    });
  } catch (e) {
    console.warn("[afterlife] could not close PiP without debugger", e);
  }
}

async function reattach(tabId, attempt = 1) {
  try {
    await chrome.tabs.get(tabId);
  } catch (_) {
    return stop(); // the tab really is gone
  }
  if (!(await getSettings()).enabled) return;
  try {
    closeWs(); // reconnecting gets a fresh snapshot, which re-applies play/pause
    await resume();
    console.info("[afterlife] reattached to tab", tabId, "attempt", attempt);
  } catch (e) {
    console.warn("[afterlife] reattach failed", e);
    if (attempt < 5) setTimeout(() => reattach(tabId, attempt + 1), 1000 * attempt);
    else {
      await stop();
      setError(e.message || String(e));
    }
  }
  publishStatus();
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === rt.tabId) {
    rt.tabId = null;
    stop();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handle = async () => {
    switch (msg && msg.cmd) {
      case "start":
        return start();
      case "stop":
        await stop();
        return { ok: true };
      case "downloadCfg":
        return downloadCfg(msg.game);
      case "saveSettings": {
        const patch = {};
        for (const k of Object.keys(DEFAULTS)) {
          if (k in msg.settings && !["enabled", "activeTabId", "windowId"].includes(k)) patch[k] = msg.settings[k];
        }
        const before = await getSettings();
        await chrome.storage.local.set(patch);
        const after = await getSettings();
        if (before.enabled && (before.serverUrl !== after.serverUrl || before.token !== after.token)) {
          closeWs();
          rt.shouldPlay = null;
          await connectWs();
        } else {
          sendConfig(after);
        }
        return { ok: true };
      }
      case "status":
        await publishStatus();
        return { ok: true };
      default:
        return { ok: false, error: "unknown command" };
    }
  };
  handle().then(sendResponse, (e) => sendResponse({ ok: false, error: e.message || String(e) }));
  return true;
});

// Service worker woke up (alarm, message, startup): rebuild if we were running.
resume().catch((e) => setError(e.message));
