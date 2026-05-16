# Keep Specific Tabs Alive

A Chrome extension (Manifest V3) that keeps selected browser tabs from sleeping or being discarded—built for long **Google Colab** and **Kaggle** training runs where a dropped connection can stop your notebook.

## Features

- **Per-tab toggle** — Click the extension icon to turn keep-alive on or off for the current tab.
- **Discard protection** — Sets `autoDiscardable: false` so Chrome is less likely to unload the tab under memory pressure.
- **Background maintenance** — A service-worker alarm re-applies protection every minute, even when the page main thread is busy.
- **Resilient to slow pages** — Keep-alive stays on if `sendMessage` times out during heavy training; pokes are best-effort only.
- **Configurable allowlist** — Control which sites can use keep-alive (defaults include Colab and Kaggle).
- **Navigation-aware** — Re-injects after in-tab navigation; turns off if you leave an allowed site.

## Installation

1. Clone or download this folder.
2. Open `chrome://extensions` in Chrome (or `edge://extensions` in Edge).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select this directory.
5. Pin the extension for quick access (optional).

After updates, click **Reload** on the extension card.

## Usage

1. Open a Colab or Kaggle notebook tab and wait for the page to finish loading.
2. Click the extension icon once. The toolbar badge should show **ON**.
3. Click again to turn keep-alive off.

### Badge meanings

| Badge | Meaning |
|-------|---------|
| **ON** | Keep-alive is active for this tab |
| **…** | Waiting for the page to finish loading |
| **X** | Tab was discarded by the browser (focus or reload the tab; the extension will not auto-reload) |
| **!** | URL not on the allowlist, or enable failed |

## Options

Right-click the extension icon → **Options** (or open from `chrome://extensions`).

- Add URL **prefixes** (e.g. `https://colab.research.google.com`) or **hostnames** (e.g. `kaggle.com`).
- At least one allowed site is required.
- Use site-wide prefixes rather than a single notebook URL so all notebooks on that host match.

Default allowed sites:

- `https://colab.research.google.com`
- `https://www.kaggle.com`
- `https://kaggle.com`

## How it works

1. **Background (service worker)** — Tracks active tabs, schedules a 1-minute alarm, and sets `autoDiscardable: false` without needing the page to respond.
2. **Content script** — On each poke, dispatches a synthetic `mousemove` and a 1px scroll (reset after 50ms so the browser registers a real layout step).
3. **Wake Lock** — Requests a screen wake lock when the tab is visible (helps avoid sleep-related disconnects; not a guarantee).

Keep-alive does **not** depend on poke success. Pokes are optional activity signals for the host site; protection continues if the main thread is blocked.

## Limitations

- Training compute runs on Colab/Kaggle servers, but the **browser session** must stay connected. This extension reduces tab sleep/discard; it does not guarantee an uninterrupted run.
- Background tabs are timer-throttled by Chrome; the 1-minute alarm is the practical minimum for Manifest V3.
- **Incognito** — Enable “Allow in incognito” on the extension details page if you need it there.
- **System sleep** — Putting the PC to sleep can still disconnect you; wake lock only helps while the machine is awake.
- **Discarded tabs** — If Chrome discards a tab anyway, reload it manually; the extension will not auto-reload (to avoid killing an in-progress run).

## Project structure

```
keep_tab_alive/
├── manifest.json    # Extension manifest (MV3)
├── background.js    # Service worker, alarms, tab state
├── content.js       # In-page poke + wake lock
├── options.html     # Options UI
├── options.js       # Allowlist management
└── README.md
```

## Permissions

| Permission | Purpose |
|------------|---------|
| `tabs` | Read tab URLs, set `autoDiscardable`, badges |
| `scripting` | Inject content script and fallback pokes |
| `storage` | Sync allowlist; session active-tab IDs |
| `alarms` | Periodic keep-alive maintenance |
| `webNavigation` | Re-inject after navigations |
| `<all_urls>` | Script allowed tabs on any host in the list |

## License

No license file is included. Add one if you plan to publish or share the project.
