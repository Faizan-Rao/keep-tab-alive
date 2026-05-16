const DEFAULT_SITES = [
  "https://colab.research.google.com",
  "https://www.kaggle.com",
  "https://kaggle.com",
];

const siteList = document.getElementById("siteList");
const newSite = document.getElementById("newSite");
const addSite = document.getElementById("addSite");
const statusEl = document.getElementById("status");

function showStatus(message, isError) {
  if (!statusEl) {
    return;
  }
  statusEl.textContent = message;
  statusEl.style.color = isError ? "#c00" : "#060";
}

function normalizeSiteInput(raw) {
  return raw.trim();
}

function isValidSiteEntry(entry) {
  if (!entry) {
    return false;
  }
  if (entry.startsWith("http://") || entry.startsWith("https://")) {
    try {
      new URL(entry);
      return true;
    } catch {
      return false;
    }
  }
  // Hostname-only entries (e.g. kaggle.com)
  return /^[a-z0-9.-]+$/i.test(entry) && entry.includes(".");
}

function renderList(sites) {
  siteList.innerHTML = "";
  sites.forEach((site, index) => {
    const li = document.createElement("li");
    li.textContent = site;
    const removeBtn = document.createElement("button");
    removeBtn.textContent = "Remove";
    removeBtn.style.marginLeft = "10px";
    removeBtn.disabled = sites.length <= 1;
    removeBtn.title =
      sites.length <= 1 ? "At least one site is required" : "Remove this site";
    removeBtn.onclick = async () => {
      if (sites.length <= 1) {
        showStatus("Keep at least one allowed site.", true);
        return;
      }
      sites.splice(index, 1);
      await chrome.storage.sync.set({ allowedSites: sites });
      renderList(sites);
      showStatus("", false);
    };
    li.appendChild(removeBtn);
    siteList.appendChild(li);
  });
}

async function loadSites() {
  const { allowedSites } = await chrome.storage.sync.get({
    allowedSites: DEFAULT_SITES,
  });
  const sites = Array.isArray(allowedSites) && allowedSites.length ? allowedSites : DEFAULT_SITES;
  renderList(sites);
}

addSite.onclick = async () => {
  const entry = normalizeSiteInput(newSite.value);
  if (!entry) {
    return;
  }
  if (!isValidSiteEntry(entry)) {
    showStatus("Enter a valid URL prefix (https://…) or hostname (kaggle.com).", true);
    return;
  }

  const { allowedSites } = await chrome.storage.sync.get({
    allowedSites: DEFAULT_SITES,
  });
  const sites = Array.isArray(allowedSites) ? [...allowedSites] : [...DEFAULT_SITES];
  const normalized = entry.startsWith("http") ? entry.replace(/\/+$/, "") || entry : entry;

  if (sites.includes(normalized)) {
    showStatus("That site is already in the list.", true);
    return;
  }

  sites.push(normalized);
  await chrome.storage.sync.set({ allowedSites: sites });
  newSite.value = "";
  renderList(sites);
  showStatus("Site added.", false);
};

loadSites();
