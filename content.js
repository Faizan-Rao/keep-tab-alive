(function () {
  if (globalThis.__keepTabAliveInstalled) {
    return;
  }
  globalThis.__keepTabAliveInstalled = true;

  let wakeLock = null;
  let scrollResetTimer = null;

  const SCROLL_RESET_MS = 50;

  function poke() {
    try {
      document.dispatchEvent(
        new MouseEvent("mousemove", { bubbles: true, cancelable: true, view: window })
      );
      const y = window.scrollY;
      if (document.documentElement) {
        window.scrollTo(window.scrollX, y + 1);
        if (scrollResetTimer !== null) {
          clearTimeout(scrollResetTimer);
        }
        scrollResetTimer = setTimeout(() => {
          scrollResetTimer = null;
          window.scrollTo(window.scrollX, y);
        }, SCROLL_RESET_MS);
      }
    } catch {
      // Cross-origin iframe or detached document edge case.
    }
  }

  async function acquireWakeLock() {
    if (!("wakeLock" in navigator) || document.hidden) {
      return;
    }
    try {
      if (wakeLock) {
        return;
      }
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
      });
    } catch {
      // Denied when tab is in background or policy blocks it.
    }
  }

  poke();
  acquireWakeLock();

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      poke();
      acquireWakeLock();
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "poke") {
      return false;
    }
    try {
      poke();
      if (!document.hidden) {
        acquireWakeLock();
      }
      sendResponse({ ok: true });
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
    return true;
  });
})();
