(() => {
  try {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
  } catch (_) {}

  const blockVisibility = (e) => e.stopImmediatePropagation();
  document.addEventListener("visibilitychange", blockVisibility, true);
  window.addEventListener("visibilitychange", blockVisibility, true);

  try {
    Object.defineProperty(HTMLVideoElement.prototype, "disablePictureInPicture", {
      configurable: true,
      get: () => false,
      set: () => {},
    });
  } catch (_) {}
})();
