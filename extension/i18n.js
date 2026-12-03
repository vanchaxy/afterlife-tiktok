// Shared UI strings. Loaded by the popup, the service worker (importScripts) and the
// TikTok page (MAIN world, before content.js), so it only defines one global.
(() => {
  const STRINGS = {
    en: {
      server: "Server",
      game: "Game",
      state: "State",
      connected: "Connected",
      connecting: "Connecting…",
      disconnected: "Disconnected",
      idle: "Idle",
      playing: "Playing PiP",
      paused: "Paused",
      stopped: "Stopped",
      start: "Start",
      stop: "Stop",
      gameSetup: "Game setup",
      download: "Download .cfg",
      downloaded: "Downloaded ✓",
      failed: "Failed",
      copyPath: "Copy path",
      copied: "Copied ✓",
      tipMove: "Move the downloaded file from <b>Downloads</b> into the folder above.",
      tipDota: "Dota 2 needs <code>-gamestateintegration</code> in Steam launch options (CS2 doesn't).",
      tipWindow: "Use <b>Borderless Window / Fullscreen Windowed</b> so the PiP stays on top.",
      tipInfobar: "After Start, Chrome shows a <b>“started debugging this browser”</b> bar. <b>Leave it open</b>: closing it (✕ or Cancel) stops the extension.",
      settings: "Settings",
      serverUrl: "Server URL",
      token: "Token",
      newToken: "New token",
      skipVideos: "Skip long videos after (s)",
      skipPhotos: "Skip photos after (s)",
      minimize: "Minimize Chrome while PiP is open",
      scrollOnDeath: "Jump to a fresh video on death",
      playNoGame: "Play when no game is running",
      playMenus: "Play in menus / post-game",
      playDraft: "Play during Dota draft",
      save: "Save",
      saved: "Saved ✓",
      cfgNote: "Changing the server URL or token means re-downloading the .cfg files.",
      language: "Language",
      auto: "Auto",
      errToken: "Token: letters, digits, - and _ only",
      errUrl: "Server URL must start with http(s)://",
      errUnsupported: "This Chrome has no Document Picture-in-Picture (needs Chrome 116+).",
      errCancelled: "Stopped: Chrome's debugging bar was closed (✕ and Cancel both stop the extension). Click Start and leave the bar open.",
      errBadUrl: "Bad server URL: {0}",
      errNoScript: "TikTok page did not load the extension script",
      reattached: "Chrome dropped the connection to the TikTok tab ({0}); reconnected automatically.",
      // PiP HUD
      keep: "Keep",
      kept: "Kept ✓",
      pause: "⏸ Pause",
      play: "▶ Play",
      next: "Next ⏭",
      skipIn: "Skip in {0}s",
      photoLeft: "Photo • {0}s",
      photoKept: "Photo • Kept",
      full: "Full ({0}s)",
      liveKept: "LIVE • Kept",
      loading: "Loading TikTok...",
      extStopped: "Extension stopped: it won't close on respawn. Press Start in the extension popup.",
      // Server reasons
      dead: "Dead ({0}s)",
    },
    uk: {
      server: "Сервер",
      game: "Гра",
      state: "Стан",
      connected: "Підключено",
      connecting: "Підключення…",
      disconnected: "Відключено",
      idle: "Немає гри",
      playing: "Відтворення PiP",
      paused: "Пауза",
      stopped: "Зупинено",
      start: "Запустити",
      stop: "Зупинити",
      gameSetup: "Налаштування гри",
      download: "Завантажити .cfg",
      downloaded: "Завантажено ✓",
      failed: "Помилка",
      copyPath: "Копіювати шлях",
      copied: "Скопійовано ✓",
      tipMove: "Перемістіть завантажений файл із <b>Завантажень</b> у папку, вказану вище.",
      tipDota: "Для Dota 2 додайте <code>-gamestateintegration</code> у параметри запуску Steam (для CS2 не потрібно).",
      tipWindow: "Увімкніть режим <b>Borderless Window / Fullscreen Windowed</b>, щоб PiP був поверх гри.",
      tipInfobar: "Після запуску Chrome покаже панель <b>«почало налагодження цього браузера»</b>. <b>Не закривайте її</b>: закриття (✕ або «Скасувати») зупиняє розширення.",
      settings: "Налаштування",
      serverUrl: "Адреса сервера",
      token: "Токен",
      newToken: "Новий токен",
      skipVideos: "Пропускати довгі відео після (с)",
      skipPhotos: "Пропускати фото після (с)",
      minimize: "Згортати Chrome, поки відкрито PiP",
      scrollOnDeath: "Після смерті одразу гортати на нове відео",
      playNoGame: "Відтворювати, коли гра не запущена",
      playMenus: "Відтворювати в меню / після матчу",
      playDraft: "Відтворювати під час драфту в Dota",
      save: "Зберегти",
      saved: "Збережено ✓",
      cfgNote: "Після зміни адреси сервера або токена завантажте .cfg файли заново.",
      language: "Мова",
      auto: "Авто",
      errToken: "Токен: лише латинські літери, цифри, - та _",
      errUrl: "Адреса сервера має починатися з http(s)://",
      errUnsupported: "У цьому Chrome немає Document Picture-in-Picture (потрібен Chrome 116+).",
      errCancelled: "Зупинено: панель налагодження Chrome закрили (і ✕, і «Скасувати» зупиняють розширення). Натисніть «Запустити» і не закривайте панель.",
      errBadUrl: "Неправильна адреса сервера: {0}",
      errNoScript: "Сторінка TikTok не завантажила скрипт розширення",
      reattached: "Chrome розірвав зʼєднання з вкладкою TikTok ({0}); підключено знову автоматично.",
      keep: "Залишити",
      kept: "Залишено ✓",
      pause: "⏸ Пауза",
      play: "▶ Грати",
      next: "Далі ⏭",
      skipIn: "Пропуск через {0}с",
      photoLeft: "Фото • {0}с",
      photoKept: "Фото • Залишено",
      full: "Повністю ({0}с)",
      liveKept: "LIVE • Залишено",
      loading: "Завантаження TikTok...",
      extStopped: "Розширення зупинено: вікно не закриється після відродження. Натисніть «Запустити» у вікні розширення.",
      dead: "Мертвий ({0}с)",
    },
  };

  // Fixed reason strings the server sends; "Dead (24s)" is handled separately.
  const REASONS_UK = {
    "Waiting for game": "Очікування гри",
    "Main menu / Match over": "Головне меню / Матч завершено",
    "Loading / Menu": "Завантаження / Меню",
    "Dead (spectating)": "Мертвий (спостереження)",
    Dead: "Мертвий",
    "Alive in match": "Живий у матчі",
    "Main menu": "Головне меню",
    "Post-game": "Після матчу",
    "Draft / Hero selection": "Драфт / Вибір героя",
    "Menu / Loading": "Меню / Завантаження",
    "Spectating / No local hero": "Спостереження / Немає свого героя",
    "Game closed": "Гру закрито",
  };

  // Ukrainian when the browser's preferred language is Ukrainian or Russian:
  // the first of uk/ua/ru/en in the browser's language list decides.
  function detect(pref) {
    if (pref === "en" || pref === "uk") return pref;
    const langs = (globalThis.navigator && navigator.languages && navigator.languages.length
      ? navigator.languages
      : [(globalThis.navigator && navigator.language) || "en"]
    ).map((l) => String(l).toLowerCase());
    for (const l of langs) {
      if (/^(uk|ua|ru)\b/.test(l)) return "uk";
      if (/^en\b/.test(l)) return "en";
    }
    return "en";
  }

  function t(lang, key, ...args) {
    const s = (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key] || key;
    return s.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)] ?? ""));
  }

  function reason(lang, text) {
    if (!text || lang !== "uk") return text || "";
    const m = /^Dead \((\d+)s\)$/.exec(text);
    if (m) return t(lang, "dead", m[1]);
    return REASONS_UK[text] || text;
  }

  globalThis.__afterlifeI18n = { detect, t, reason };
})();
