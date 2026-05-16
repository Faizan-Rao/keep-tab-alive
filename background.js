const DEFAULT_SITES = [
  "https://colab.research.google.com",
  "https://www.kaggle.com",
  "https://kaggle.com",
];

const ALARM_NAME = "keepTabAlive";
const ACTIVE_TABS_KEY = "activeTabIds";
const PENDING_TABS_KEY = "pendingTabIds";

const NON_SCRIPTABLE_PREFIXES = [
  "chrome:",
  "chrome-extension:",
  "chrome-devtools:",
  "edge:",
  "devtools:",
  "about:",
  "view-source:",
  "file:",
];

const togglingTabs = new Set();

async function getAllowedSites() {
  const { allowedSites } = await chrome.storage.sync.get({
    allowedSites: DEFAULT_SITES,
  });
  if (!Array.isArray(allowedSites)) {
    return [...DEFAULT_SITES];
  }
  return allowedSites.map((s) => (typeof s === "string" ? s.trim() : "")).filter(Boolean);
}

function isScriptableUrl(url) {
  if (!url) {
    return false;
  }
  return !NON_SCRIPTABLE_PREFIXES.some((prefix) => url.startsWith(prefix));
}

function normalizePrefix(prefix) {
  return prefix.replace(/\/+$/, "");
}

function urlMatchesAllowed(url, allowedSites) {
  if (!url || !isScriptableUrl(url)) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return allowedSites.some((site) => {
      const entry = site.trim();
      if (!entry) {
        return false;
      }
      if (entry.startsWith("http://") || entry.startsWith("https://")) {
        const prefix = normalizePrefix(entry);
        return url === prefix || url.startsWith(prefix + "/") || url.startsWith(prefix + "?");
      }
      return parsed.hostname === entry || parsed.hostname.endsWith("." + entry);
    });
  } catch {
    return false;
  }
}

async function getActiveTabIds() {
  const data = await chrome.storage.session.get({ [ACTIVE_TABS_KEY]: [] });
  const ids = data[ACTIVE_TABS_KEY];
  return Array.isArray(ids) ? ids : [];
}

async function setActiveTabIds(tabIds) {
  await chrome.storage.session.set({ [ACTIVE_TABS_KEY]: tabIds });
}

async function getPendingTabIds() {
  const data = await chrome.storage.session.get({ [PENDING_TABS_KEY]: [] });
  const ids = data[PENDING_TABS_KEY];
  return Array.isArray(ids) ? ids : [];
}

async function setPendingTabIds(tabIds) {
  await chrome.storage.session.set({ [PENDING_TABS_KEY]: tabIds });
}

async function addPendingTab(tabId) {
  const pending = await getPendingTabIds();
  if (!pending.includes(tabId)) {
    pending.push(tabId);
    await setPendingTabIds(pending);
  }
}

async function removePendingTab(tabId) {
  const pending = (await getPendingTabIds()).filter((id) => id !== tabId);
  await setPendingTabIds(pending);
}

async function ensureAlarmScheduled() {
  const alarm = await chrome.alarms.get(ALARM_NAME);
  if (!alarm) {
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  }
}

async function clearAlarmIfIdle() {
  const active = await getActiveTabIds();
  const pending = await getPendingTabIds();
  if (active.length === 0 && pending.length === 0) {
    await chrome.alarms.clear(ALARM_NAME);
  }
}

async function updateBadge(tabId, state) {
  // state: "on" | "off" | "denied" | "wait" | "discarded"
  const map = {
    on: { text: "ON", color: "#0a0" },
    off: { text: "", color: "#888" },
    denied: { text: "!", color: "#c00" },
    wait: { text: "…", color: "#f80" },
    discarded: { text: "X", color: "#c00" },
  };
  const { text, color } = map[state] || map.off;
  await chrome.action.setBadgeText({ text, tabId });
  await chrome.action.setBadgeBackgroundColor({ color, tabId });
}

async function injectContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"],
  });
}

/** Best-effort poke; false only means the message path failed (often a busy main thread). */
async function pokeTab(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "poke" });
    return true;
  } catch {
    try {
      await injectContentScript(tabId);
      await chrome.tabs.sendMessage(tabId, { type: "poke" });
      return true;
    } catch {
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          func: () => {
            document.dispatchEvent(
              new MouseEvent("mousemove", { bubbles: true, cancelable: true, view: window })
            );
            const y = window.scrollY;
            if (document.documentElement) {
              window.scrollTo(window.scrollX, y + 1);
              setTimeout(() => window.scrollTo(window.scrollX, y), 50);
            }
          },
        });
        return true;
      } catch {
        return false;
      }
    }
  }
}

/**
 * Background keep-alive that does not depend on the page main thread responding.
 * Returns whether the tab should stay in the active keep-alive list.
 */
async function maintainActiveTab(tabId) {
  const allowedSites = await getAllowedSites();
  let tab;

  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { keep: false, reason: "gone" };
  }

  const url = tab.url || tab.pendingUrl || "";

  if (tab.discarded) {
    return { keep: false, reason: "discarded" };
  }

  if (!urlMatchesAllowed(url, allowedSites)) {
    return { keep: false, reason: "url" };
  }

  if (!isScriptableUrl(url)) {
    return { keep: false, reason: "url" };
  }

  try {
    await chrome.tabs.update(tabId, { autoDiscardable: false });
  } catch {
    return { keep: false, reason: "gone" };
  }

  // Poke is optional; never drop keep-alive when this fails (training can block the main thread).
  await pokeTab(tabId);

  return { keep: true };
}

async function isTabActive(tabId) {
  return (await getActiveTabIds()).includes(tabId);
}

async function resetAutoDiscardable(tabId) {
  try {
    await chrome.tabs.update(tabId, { autoDiscardable: true });
  } catch {
    // Tab may be closed.
  }
}

async function enableKeepAlive(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url || tab.pendingUrl || "";
  const allowedSites = await getAllowedSites();

  if (!url) {
    await addPendingTab(tabId);
    await updateBadge(tabId, "wait");
    return false;
  }

  if (!urlMatchesAllowed(url, allowedSites)) {
    return false;
  }

  if (!isScriptableUrl(url)) {
    return false;
  }

  if (tab.status !== "complete") {
    await addPendingTab(tabId);
    await updateBadge(tabId, "wait");
    return false;
  }

  if (tab.discarded) {
    // Do not auto-reload — that would interrupt Colab/Kaggle training.
    await updateBadge(tabId, "discarded");
    return false;
  }

  try {
    await chrome.tabs.update(tabId, { autoDiscardable: false });
  } catch {
    return false;
  }

  await pokeTab(tabId);

  const active = await getActiveTabIds();
  if (!active.includes(tabId)) {
    active.push(tabId);
    await setActiveTabIds(active);
  }
  await removePendingTab(tabId);
  await updateBadge(tabId, "on");
  await ensureAlarmScheduled();
  return true;
}

async function disableKeepAlive(tabId) {
  await removePendingTab(tabId);

  const active = (await getActiveTabIds()).filter((id) => id !== tabId);
  await setActiveTabIds(active);
  await updateBadge(tabId, "off");
  await resetAutoDiscardable(tabId);
  await clearAlarmIfIdle();
}

async function deactivateTab(tabId, badgeState = "off") {
  await removePendingTab(tabId);
  const active = (await getActiveTabIds()).filter((id) => id !== tabId);
  await setActiveTabIds(active);
  await updateBadge(tabId, badgeState);
  await resetAutoDiscardable(tabId);
  await clearAlarmIfIdle();
}

async function finishPendingTab(tabId) {
  if (!(await getPendingTabIds()).includes(tabId)) {
    return;
  }

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    await removePendingTab(tabId);
    return;
  }

  if (tab.discarded) {
    await removePendingTab(tabId);
    await updateBadge(tabId, "discarded");
    return;
  }

  if (tab.status !== "complete") {
    return;
  }

  await removePendingTab(tabId);
  await enableKeepAlive(tabId);
}

async function reconcileActiveTabs() {
  const allowedSites = await getAllowedSites();
  const active = await getActiveTabIds();
  const stillActive = [];

  for (const tabId of active) {
    try {
      const tab = await chrome.tabs.get(tabId);
      const url = tab.url || "";

      if (!urlMatchesAllowed(url, allowedSites)) {
        await resetAutoDiscardable(tabId);
        await updateBadge(tabId, "off");
        continue;
      }

      if (tab.discarded) {
        await deactivateTab(tabId, "discarded");
        continue;
      }

      await chrome.tabs.update(tabId, { autoDiscardable: false });
      stillActive.push(tabId);
    } catch {
      await resetAutoDiscardable(tabId);
    }
  }

  await setActiveTabIds(stillActive);
  await clearAlarmIfIdle();
  if (stillActive.length > 0) {
    await ensureAlarmScheduled();
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id || togglingTabs.has(tab.id)) {
    return;
  }

  togglingTabs.add(tab.id);
  try {
    const url = tab.url || tab.pendingUrl || "";
    const allowedSites = await getAllowedSites();

    if (!url) {
      await addPendingTab(tab.id);
      await updateBadge(tab.id, "wait");
      return;
    }

    if (!urlMatchesAllowed(url, allowedSites)) {
      await updateBadge(tab.id, "denied");
      if (isScriptableUrl(url)) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (sites) => {
              alert(
                "This tab is not on your allowed list.\n\nAdd a prefix such as:\n" +
                  sites.slice(0, 5).join("\n") +
                  (sites.length > 5 ? "\n…" : "") +
                  "\n\nOpen extension Options to edit sites."
              );
            },
            args: [allowedSites],
          });
        } catch {
          // Restricted or unloaded tab — badge only.
        }
      }
      return;
    }

    const active = await isTabActive(tab.id);
    const pending = (await getPendingTabIds()).includes(tab.id);

    if (active) {
      await disableKeepAlive(tab.id);
    } else if (pending) {
      await disableKeepAlive(tab.id);
    } else {
      await enableKeepAlive(tab.id);
    }
  } finally {
    togglingTabs.delete(tab.id);
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) {
    return;
  }

  const active = await getActiveTabIds();
  const stillActive = [];

  for (const tabId of active) {
    const result = await maintainActiveTab(tabId);

    if (result.keep) {
      stillActive.push(tabId);
      await updateBadge(tabId, "on");
      continue;
    }

    if (result.reason === "discarded") {
      await deactivateTab(tabId, "discarded");
    } else if (result.reason === "url") {
      await disableKeepAlive(tabId);
    } else {
      await resetAutoDiscardable(tabId);
    }
  }

  await setActiveTabIds(stillActive);
  await clearAlarmIfIdle();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await removePendingTab(tabId);
  if (await isTabActive(tabId)) {
    const active = (await getActiveTabIds()).filter((id) => id !== tabId);
    await setActiveTabIds(active);
    await clearAlarmIfIdle();
  }
});

chrome.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
  const active = await getActiveTabIds();
  const pending = await getPendingTabIds();
  let changed = false;

  if (active.includes(removedTabId)) {
    const idx = active.indexOf(removedTabId);
    active[idx] = addedTabId;
    changed = true;
    await setActiveTabIds(active);
    await updateBadge(addedTabId, "on");
    await enableKeepAlive(addedTabId);
  }

  if (pending.includes(removedTabId)) {
    const idx = pending.indexOf(removedTabId);
    pending[idx] = addedTabId;
    changed = true;
    await setPendingTabIds(pending);
    await finishPendingTab(addedTabId);
  }

  if (!changed) {
    return;
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.discarded) {
    if (await isTabActive(tabId)) {
      await deactivateTab(tabId, "discarded");
    }
    return;
  }

  const isComplete = changeInfo.status === "complete" || tab.status === "complete";
  if (!isComplete) {
    return;
  }

  if ((await getPendingTabIds()).includes(tabId)) {
    await finishPendingTab(tabId);
    return;
  }

  if (!(await isTabActive(tabId))) {
    return;
  }

  const allowedSites = await getAllowedSites();
  const url = tab.url || "";

  if (!urlMatchesAllowed(url, allowedSites)) {
    await disableKeepAlive(tabId);
    return;
  }

  await injectContentScript(tabId).catch(() => {});
  await pokeTab(tabId);
});

chrome.webNavigation.onCompleted.addListener(async (details) => {
  if (details.frameId !== 0) {
    return;
  }

  if ((await getPendingTabIds()).includes(details.tabId)) {
    await finishPendingTab(details.tabId);
    return;
  }

  if (!(await isTabActive(details.tabId))) {
    return;
  }

  const tab = await chrome.tabs.get(details.tabId);
  const allowedSites = await getAllowedSites();

  if (!urlMatchesAllowed(tab.url || "", allowedSites)) {
    await disableKeepAlive(details.tabId);
    return;
  }

  await injectContentScript(details.tabId).catch(() => {});
  await pokeTab(details.tabId);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "sync" && changes.allowedSites) {
    reconcileActiveTabs();
  }
});

async function restoreSession() {
  const active = await getActiveTabIds();
  const pending = await getPendingTabIds();
  if (active.length === 0 && pending.length === 0) {
    return;
  }

  await ensureAlarmScheduled();

  const allowedSites = await getAllowedSites();
  const stillActive = [];

  for (const tabId of active) {
    try {
      const tab = await chrome.tabs.get(tabId);
      const url = tab.url || "";

      if (!urlMatchesAllowed(url, allowedSites) || tab.discarded) {
        await resetAutoDiscardable(tabId);
        await updateBadge(tabId, tab.discarded ? "discarded" : "off");
        continue;
      }

      await chrome.tabs.update(tabId, { autoDiscardable: false });
      await injectContentScript(tabId).catch(() => {});
      await updateBadge(tabId, "on");
      stillActive.push(tabId);
    } catch {
      await resetAutoDiscardable(tabId);
    }
  }

  await setActiveTabIds(stillActive);

  for (const tabId of pending) {
    await finishPendingTab(tabId);
  }

  await clearAlarmIfIdle();
  if (stillActive.length > 0 || (await getPendingTabIds()).length > 0) {
    await ensureAlarmScheduled();
  }
}

async function ensureDefaultSites() {
  const { allowedSites } = await chrome.storage.sync.get({ allowedSites: [] });
  const current = Array.isArray(allowedSites) ? allowedSites : [];
  const merged = [...new Set([...current, ...DEFAULT_SITES])];
  if (merged.length !== current.length) {
    await chrome.storage.sync.set({ allowedSites: merged });
  }
}

chrome.runtime.onStartup.addListener(restoreSession);
chrome.runtime.onInstalled.addListener(async () => {
  await ensureDefaultSites();
  await restoreSession();
});
ensureDefaultSites().then(restoreSession);
