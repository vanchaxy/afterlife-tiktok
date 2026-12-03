// Runs in TikTok's MAIN world. Exposes window.__tiktok* hooks that background.js
// drives through chrome.debugger (Runtime.evaluate). Everything in the PiP window is
// built with createElement/textContent/style only: TikTok's CSP + Trusted Types
// reject innerHTML and <style>.
(() => {
  if (window.__tiktokPipInstalled) return;
  window.__tiktokPipInstalled = true;

  const PIP_W = 360;
  const PIP_H = 640;

  const state = (window.__tiktokPipState = {
    key: "",
    type: "video",
    duration: 0,
    watchedSeconds: 0,
    keep: false,
    manualPaused: false,
    skipRequested: false,
    userClosedPip: false,
    maxVideoSeconds: 30,
    photoMaxSeconds: 15,
    lang: (window.__afterlifeI18n && window.__afterlifeI18n.detect("auto")) || "en",
  });
  const t = (key, ...args) =>
    window.__afterlifeI18n ? window.__afterlifeI18n.t(state.lang, key, ...args) : key;

  const centeredBy = (els, vh) => {
    let best = null;
    let bestDist = Infinity;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const dist = Math.abs(r.top + r.height / 2 - vh / 2);
      if (dist < bestDist) {
        bestDist = dist;
        best = el;
      }
    }
    return best;
  };

  const videoMedia = (video, fallbackKey) => ({
    type: "video",
    visual: video,
    audio: video,
    key: (fallbackKey || "") + "|" + (video.currentSrc || video.src || "video"),
    // LIVE posts report an infinite duration: treat them as "long" so they get the
    // countdown + Keep instead of playing forever.
    duration: Number.isFinite(video.duration) ? video.duration : video.readyState >= 1 ? Infinity : 0,
    currentTime: video.currentTime || 0,
    paused: video.paused,
  });

  window.__tiktokFindActiveMedia = () => {
    const vh = window.innerHeight || 800;
    const section = centeredBy(document.querySelectorAll('section[data-e2e="feed-video"]'), vh);

    if (section) {
      const video = section.querySelector("video");
      if (video) return videoMedia(video, section.id || "section");

      const activeImg =
        section.querySelector(".swiper-slide-active img") ||
        section.querySelector(".swiper img") ||
        section.querySelector("img");
      if (activeImg) {
        const audio = section.querySelector("audio");
        // Keyed on the first slide + audio, NOT the active slide: Swiper advances
        // every ~3s and a changing key would reset the countdown forever.
        const firstSlideImg =
          section.querySelector('.swiper-slide[data-swiper-slide-index="0"] img') || activeImg;
        const key =
          "photo|" +
          (audio ? audio.currentSrc || audio.src || "" : "") +
          "|" +
          (firstSlideImg.currentSrc || firstSlideImg.src || section.id);
        return {
          type: "photo",
          visual: activeImg,
          audio: audio || null,
          key,
          duration: state.photoMaxSeconds,
          currentTime: audio ? audio.currentTime || 0 : 0,
          paused: audio ? audio.paused : false,
        };
      }
    }

    const video = centeredBy(document.querySelectorAll("video"), vh);
    return video ? videoMedia(video) : null;
  };

  // ---- autopilot
  // Runs from the PiP window's own animation frames: the PiP is visible, so they keep
  // firing while the main window is minimized, and Next / auto-skip work even if the
  // service worker is asleep or the debugger was detached.
  const auto = { lastNow: 0, lastTime: 0, stalledFor: 0, cooldownUntil: 0, playAt: 0, needsFallback: false, lastResult: "" };

  function advance(now) {
    const result = window.__tiktokClickNext();
    window.__tiktokResetPost();
    auto.lastResult = result;
    auto.lastTime = 0;
    auto.stalledFor = 0;
    auto.cooldownUntil = now + 1500;
    auto.playAt = now + 700;
    // Button missing/disabled: the background retries with a trusted ArrowDown.
    if (result !== "clicked") auto.needsFallback = true;
    return result;
  }
  window.__tiktokAdvance = () => advance(performance.now());

  function autopilot(now, media) {
    const dt = auto.lastNow ? Math.min(2, (now - auto.lastNow) / 1000) : 0;
    auto.lastNow = now;
    if (!media) return;

    if (state.key !== media.key) {
      state.key = media.key;
      window.__tiktokResetPost();
      auto.lastTime = media.currentTime;
    } else if (!state.manualPaused && (media.type === "photo" || !media.paused)) {
      state.watchedSeconds += dt;
    }
    state.type = media.type;
    state.duration = media.duration;

    // TikTok usually autoplays the next post; nudge it if it didn't.
    if (auto.playAt && now >= auto.playAt) {
      auto.playAt = 0;
      if (media.audio && media.audio.paused && !state.manualPaused) media.audio.play().catch(() => {});
    }
    if (now < auto.cooldownUntil) {
      auto.lastTime = media.currentTime;
      return;
    }
    if (state.skipRequested) {
      advance(now);
      return;
    }
    if (state.manualPaused) return;

    const photoDone = media.type === "photo" && !state.keep && state.watchedSeconds >= state.photoMaxSeconds;
    const longVideoDone =
      media.type === "video" &&
      media.duration > state.maxVideoSeconds &&
      !state.keep &&
      state.watchedSeconds >= state.maxVideoSeconds;
    // A "playing" video whose time hasn't moved for 10s is stuck (buffering, broken).
    auto.stalledFor =
      media.type === "video" && !media.paused && media.currentTime === auto.lastTime ? auto.stalledFor + dt : 0;
    const stalled = auto.stalledFor >= 10;
    const looped =
      media.type === "video" &&
      media.duration <= state.maxVideoSeconds &&
      auto.lastTime > 1.5 &&
      media.currentTime < auto.lastTime - 1.0;
    auto.lastTime = media.currentTime;
    if (photoDone || longVideoDone || looped || stalled) advance(now);
  }

  // Polled every ~500ms by the background: a snapshot + heartbeat. It only acts when
  // the in-page click failed (needsFallback).
  window.__tiktokTick = () => {
    state.lastBeat = Date.now();
    const media = window.__tiktokFindActiveMedia();
    if (!media) return null;

    return {
      key: media.key,
      type: media.type,
      duration: media.duration,
      currentTime: media.currentTime,
      paused: media.paused,
      watchedSeconds: state.watchedSeconds,
      keep: state.keep,
      manualPaused: state.manualPaused,
      skipRequested: state.skipRequested,
      needsFallback: auto.needsFallback,
      lastResult: auto.lastResult,
      pipOpen: window.__tiktokPipOpen(),
      userClosedPip: state.userClosedPip,
    };
  };

  window.__tiktokConfigure = (cfg) => {
    if (cfg && Number(cfg.maxVideoSeconds) > 0) state.maxVideoSeconds = Number(cfg.maxVideoSeconds);
    if (cfg && Number(cfg.photoMaxSeconds) > 0) state.photoMaxSeconds = Number(cfg.photoMaxSeconds);
    if (cfg && (cfg.lang === "en" || cfg.lang === "uk")) state.lang = cfg.lang;
    if (cfg && cfg.manualPaused === false) state.manualPaused = false;
    return true;
  };

  window.__tiktokResetPost = () => {
    state.watchedSeconds = 0;
    state.keep = false;
    state.manualPaused = false;
    state.skipRequested = false;
    auto.needsFallback = false;
  };

  window.__tiktokIsTyping = () => {
    const el = document.activeElement;
    return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
  };

  window.__tiktokActiveKey = () => {
    const media = window.__tiktokFindActiveMedia();
    return media ? media.key : "";
  };

  // TikTok's own "next post" arrow. Unlike a synthetic ArrowDown it doesn't depend
  // on which window/element has keyboard focus (the PiP steals it on every click).
  window.__tiktokClickNext = () => {
    const btn = document.querySelector('[data-e2e="feed-navigation-next"]');
    if (!btn) return "missing";
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return "disabled";
    btn.click();
    return "clicked";
  };

  window.__tiktokPauseAll = () => {
    document.querySelectorAll("video, audio").forEach((m) => {
      if (!m.paused) m.pause();
    });
  };

  // Fire-and-forget: in a minimized window play() can stay pending indefinitely, and
  // awaiting it used to block the background's whole action queue.
  window.__tiktokPlayActive = () => {
    const media = window.__tiktokFindActiveMedia();
    if (media && media.audio && media.audio.paused && !state.manualPaused) {
      media.audio.play().catch(() => {});
    }
    return true;
  };

  window.__tiktokPipOpen = () => !!(window.__tiktokPipWin && !window.__tiktokPipWin.closed);

  window.__tiktokDocPipClose = () => {
    const win = window.__tiktokPipWin;
    window.__tiktokPipWin = null;
    if (win && !win.closed) win.close();
    return true;
  };

  window.__tiktokDocPipOpen = () => {
    if (!("documentPictureInPicture" in window)) return "unsupported";
    if (window.__tiktokPipOpen()) return "already-open";
    state.userClosedPip = false;

    return window.documentPictureInPicture
      .requestWindow({
        width: PIP_W,
        height: PIP_H,
        disallowReturnToOpener: true,
        preferInitialWindowPlacement: true,
      })
      .then((pipWin) => {
        window.__tiktokPipWin = pipWin;
        buildPipUi(pipWin);
        return "ok";
      })
      .catch((err) => "err:" + (err && err.message));
  };

  function buildPipUi(pipWin) {
    const doc = pipWin.document;
    const el = (tag, style, parent) => {
      const node = doc.createElement(tag);
      Object.assign(node.style, style);
      if (parent) parent.appendChild(node);
      return node;
    };

    const fill = { margin: "0", padding: "0", width: "100%", height: "100%", background: "#09090b", overflow: "hidden" };
    Object.assign(doc.documentElement.style, fill);
    Object.assign(doc.body.style, fill, {
      fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif",
      userSelect: "none",
    });

    const canvas = el(
      "canvas",
      { position: "fixed", top: "0", left: "0", width: "100vw", height: "100vh", display: "block", background: "#09090b" },
      doc.body,
    );
    const ctx = canvas.getContext("2d");

    const bgCanvas = doc.createElement("canvas");
    bgCanvas.width = 64;
    bgCanvas.height = 114;
    const bgCtx = bgCanvas.getContext("2d");

    el(
      "div",
      {
        position: "fixed", top: "0", left: "0", right: "0", height: "68px",
        background: "linear-gradient(to bottom, rgba(0,0,0,0.65), rgba(0,0,0,0))",
        pointerEvents: "none", zIndex: "5",
      },
      doc.body,
    );

    const hud = el(
      "div",
      {
        position: "fixed", top: "10px", left: "10px", right: "10px", display: "flex",
        alignItems: "center", justifyContent: "space-between", gap: "6px", zIndex: "10", pointerEvents: "none",
      },
      doc.body,
    );
    const group = { display: "flex", alignItems: "center", gap: "6px", pointerEvents: "auto" };
    const left = el("div", group, hud);
    const right = el("div", group, hud);

    const pill = {
      padding: "5px 9px", borderRadius: "999px", fontSize: "11px", fontWeight: "600",
      letterSpacing: "0.2px", whiteSpace: "nowrap", backdropFilter: "blur(10px)",
      border: "1px solid rgba(255,255,255,0.16)", color: "#fff", fontFamily: "inherit",
    };
    const dark = "rgba(18, 18, 22, 0.72)";
    const red = "rgba(254, 44, 85, 0.92)";
    const green = "rgba(16, 185, 129, 0.92)";
    const blue = "rgba(59, 130, 246, 0.92)";

    const timerBadge = el("div", { ...pill, background: dark, display: "none", fontVariantNumeric: "tabular-nums" }, left);
    const keepBtn = el("button", { ...pill, background: red, border: "1px solid rgba(255,255,255,0.22)", cursor: "pointer", display: "none" }, left);
    keepBtn.textContent = t("keep");
    keepBtn.addEventListener("click", () => {
      state.keep = !state.keep;
    });

    const pauseBtn = el("button", { ...pill, background: dark, cursor: "pointer" }, right);
    pauseBtn.textContent = t("pause");
    pauseBtn.addEventListener("click", () => {
      const media = window.__tiktokFindActiveMedia();
      state.manualPaused = !state.manualPaused;
      if (media && media.audio) {
        if (state.manualPaused) media.audio.pause();
        else media.audio.play().catch(() => {});
      }
    });

    const nextBtn = el("button", { ...pill, background: dark, cursor: "pointer" }, right);
    nextBtn.textContent = t("next");
    nextBtn.addEventListener("click", () => {
      advance(performance.now());
    });

    // Shown when the extension stops polling (e.g. "Cancel" on Chrome's debugging bar):
    // the PiP still plays and scrolls, but it will no longer close when you respawn.
    const banner = el(
      "div",
      {
        position: "fixed", left: "10px", right: "10px", bottom: "12px", padding: "7px 10px",
        borderRadius: "8px", background: "rgba(120, 53, 15, 0.92)", color: "#fff", fontSize: "11px",
        fontWeight: "600", lineHeight: "1.35", zIndex: "10", display: "none", pointerEvents: "none",
      },
      doc.body,
    );

    const progTrack = el(
      "div",
      { position: "fixed", left: "0", right: "0", bottom: "0", height: "3px", background: "rgba(255,255,255,0.15)", zIndex: "10", pointerEvents: "none" },
      doc.body,
    );
    const progFill = el("div", { height: "100%", width: "0%", background: "#fe2c55", transition: "width 0.15s linear" }, progTrack);

    const setProgress = (pct, color) => {
      progFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      progFill.style.background = color;
    };

    let animId = 0;
    const render = () => {
      if (pipWin.closed) return;

      // Match the backing store to the real viewport every frame: a stale size
      // leaves a gray strip at the bottom after Chrome adjusts the PiP window.
      const dpr = pipWin.devicePixelRatio || 1;
      const vw = pipWin.innerWidth || doc.documentElement.clientWidth || PIP_W;
      const vh = pipWin.innerHeight || doc.documentElement.clientHeight || PIP_H;
      const cw = Math.max(1, Math.floor(vw * dpr));
      const ch = Math.max(1, Math.floor(vh * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      ctx.fillStyle = "#09090b";
      ctx.fillRect(0, 0, cw, ch);

      const media = window.__tiktokFindActiveMedia();
      autopilot(performance.now(), media);
      const vis = media ? media.visual : null;
      const isVideo = media && media.type === "video";
      const mw = vis ? (isVideo ? vis.videoWidth : vis.naturalWidth) : 0;
      const mh = vis ? (isVideo ? vis.videoHeight : vis.naturalHeight) : 0;
      const ready = !!vis && (isVideo ? vis.readyState >= 2 : vis.complete) && mw > 0 && mh > 0;

      if (ready) {
        try {
          const cover = Math.max(bgCanvas.width / mw, bgCanvas.height / mh);
          const bw = mw * cover;
          const bh = mh * cover;
          bgCtx.drawImage(vis, (bgCanvas.width - bw) / 2, (bgCanvas.height - bh) / 2, bw, bh);
          ctx.save();
          ctx.globalAlpha = 0.48;
          ctx.filter = "blur(18px) brightness(0.65)";
          ctx.drawImage(bgCanvas, -20, -20, cw + 40, ch + 40);
          ctx.restore();

          const scale = Math.min(cw / mw, ch / mh);
          const dw = mw * scale;
          const dh = mh * scale;
          ctx.drawImage(vis, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
        } catch (_) {}
      } else {
        ctx.fillStyle = "#a1a1aa";
        ctx.font = `600 ${14 * dpr}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText(t("loading"), cw / 2, ch / 2);
      }

      const stale = state.lastBeat && Date.now() - state.lastBeat > 15000;
      banner.style.display = stale ? "block" : "none";
      if (stale) banner.textContent = t("extStopped");

      pauseBtn.textContent = state.manualPaused ? t("play") : t("pause");
      nextBtn.textContent = t("next");
      pauseBtn.style.background = state.manualPaused ? blue : dark;

      const isPhoto = state.type === "photo";
      const limit = isPhoto ? state.photoMaxSeconds : state.maxVideoSeconds;
      const needsTimer = isPhoto || state.duration > state.maxVideoSeconds;
      const playedPct = media && state.duration > 0 && Number.isFinite(state.duration) ? (media.currentTime / state.duration) * 100 : 0;

      timerBadge.style.display = needsTimer ? "block" : "none";
      keepBtn.style.display = needsTimer ? "block" : "none";
      if (!needsTimer) {
        setProgress(playedPct, "#fe2c55");
      } else if (state.keep) {
        timerBadge.textContent = isPhoto ? t("photoKept") : (Number.isFinite(state.duration) ? t("full", Math.ceil(state.duration)) : t("liveKept"));
        keepBtn.textContent = t("kept");
        keepBtn.style.background = green;
        setProgress(isPhoto ? 100 : playedPct, "#10b981");
      } else {
        const rem = Math.max(0, Math.ceil(limit - state.watchedSeconds));
        timerBadge.textContent = isPhoto ? t("photoLeft", rem) : t("skipIn", rem);
        keepBtn.textContent = t("keep");
        keepBtn.style.background = red;
        setProgress(limit > 0 ? (state.watchedSeconds / limit) * 100 : 0, "#fe2c55");
      }

      animId = pipWin.requestAnimationFrame(render);
    };
    animId = pipWin.requestAnimationFrame(render);

    pipWin.addEventListener("pagehide", () => {
      pipWin.cancelAnimationFrame(animId);
      // Still registered means the user closed it (we clear the ref before closing).
      // Stop the audio too, otherwise TikTok keeps talking from a minimized window.
      if (window.__tiktokPipWin === pipWin) {
        window.__tiktokPipWin = null;
        state.userClosedPip = true;
        window.__tiktokPauseAll();
      }
    });
  }
})();
