// Idle Blackout Lock - background service worker
const DEFAULT_IDLE_SECONDS = 300; // 5 min
const MIN_IDLE_SECONDS = 15;

async function getSettings() {
  const data = await chrome.storage.local.get(["passcodeHash", "salt", "passcodeLength", "idleSeconds", "locked", "lockOnStartup"]);
  return {
    passcodeHash: data.passcodeHash || null,
    salt: data.salt || null,
    passcodeLength: data.passcodeLength || null,
    idleSeconds: Math.max(MIN_IDLE_SECONDS, data.idleSeconds || DEFAULT_IDLE_SECONDS),
    locked: !!data.locked,
    lockOnStartup: data.lockOnStartup !== false // default ON
  };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function applyIdleInterval() {
  const { idleSeconds } = await getSettings();
  chrome.idle.setDetectionInterval(idleSeconds);
}

async function broadcast(message) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || !/^https?:|^file:/.test(tab.url || "")) continue;
    try {
      await chrome.tabs.sendMessage(tab.id, message);
    } catch (_) {
      // Content script not present (e.g. page loaded before install) -> inject it, then retry
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
        await chrome.tabs.sendMessage(tab.id, message);
      } catch (_) { /* chrome://, Web Store, PDF viewer etc. cannot be covered */ }
    }
  }
}

async function lockAll(reason) {
  const { passcodeHash } = await getSettings();
  if (!passcodeHash) {
    // No passcode yet: don't trap the user, open setup instead
    chrome.runtime.openOptionsPage();
    return;
  }
  await chrome.storage.local.set({ locked: true, lockReason: reason || "idle" });
  await broadcast({ type: "BLACKOUT_LOCK" });
}

async function unlockAll() {
  await chrome.storage.local.set({ locked: false });
  await broadcast({ type: "BLACKOUT_UNLOCK" });
}

const IDLE_OPTIONS = [
  { seconds: 60, label: "1分" },
  { seconds: 180, label: "3分" },
  { seconds: 300, label: "5分" },
  { seconds: 600, label: "10分" },
  { seconds: 900, label: "15分" },
  { seconds: 1800, label: "30分" },
  { seconds: 3600, label: "60分" }
];

// Extension menu (right-click the toolbar icon, or right-click a page):
// settings, lock now, and idle time — without opening the options page.
async function setupContextMenus() {
  try {
    await chrome.contextMenus.removeAll();
    const { idleSeconds } = await getSettings();
    chrome.contextMenus.create({ id: "settings", title: "設定を開く（パスコード変更）", contexts: ["action", "page"] });
    chrome.contextMenus.create({ id: "lock-now", title: "今すぐブラックアウト", contexts: ["action", "page"] });
    chrome.contextMenus.create({ id: "idle-parent", title: "無操作時間", contexts: ["action", "page"] });
    for (const opt of IDLE_OPTIONS) {
      chrome.contextMenus.create({
        id: `idle-${opt.seconds}`, parentId: "idle-parent",
        title: opt.label, type: "radio", checked: idleSeconds === opt.seconds,
        contexts: ["action", "page"]
      });
    }
  } catch (_) {}
}

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId === "settings") {
    chrome.runtime.openOptionsPage();
  } else if (info.menuItemId === "lock-now") {
    await lockAll("manual");
  } else if (typeof info.menuItemId === "string" && info.menuItemId.startsWith("idle-")) {
    const seconds = Number(info.menuItemId.slice(5));
    if (seconds > 0) {
      await chrome.storage.local.set({ idleSeconds: seconds });
      await setupContextMenus(); // refresh the radio checkmark
    }
  }
});

chrome.runtime.onInstalled.addListener(async (details) => {
  await applyIdleInterval();
  await setupContextMenus();
  chrome.alarms.create("idleWatchdog", { periodInMinutes: 0.5 });
  if (details.reason === "install") {
    chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await applyIdleInterval();
  await setupContextMenus();
  chrome.alarms.create("idleWatchdog", { periodInMinutes: 0.5 });
  // Lock on every Chrome startup when a passcode is set, even if Chrome
  // was closed while unlocked. Restored tabs pick this up via IS_LOCKED
  // when their content script loads, and via tabs.onUpdated when ready.
  const { passcodeHash, lockOnStartup } = await getSettings();
  if (passcodeHash && lockOnStartup) {
    await chrome.storage.local.set({ locked: true, lockReason: "startup" });
    await broadcast({ type: "BLACKOUT_LOCK" });
  }
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === "local" && changes.idleSeconds) {
    await applyIdleInterval();
    await setupContextMenus();
  }
});

chrome.idle.onStateChanged.addListener(async (state) => {
  if (state === "idle" || state === "locked") {
    await lockAll(state);
  }
  // Note: returning to "active" does NOT unlock. Passcode is required.
});

// Watchdog: service workers sleep, and idle events can be missed.
// Poll idle state periodically and re-assert the overlay while locked.
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== "idleWatchdog") return;
  const { idleSeconds, locked, passcodeHash } = await getSettings();
  if (!passcodeHash) return;
  if (locked) {
    await broadcast({ type: "BLACKOUT_LOCK" });
    return;
  }
  try {
    const state = await chrome.idle.queryState(idleSeconds);
    if (state === "idle" || state === "locked") await lockAll(state);
  } catch (_) {}
});

// New / finished-loading tabs must inherit the locked state
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== "complete") return;
  const { locked } = await getSettings();
  if (!locked) return;
  try { await chrome.tabs.sendMessage(tabId, { type: "BLACKOUT_LOCK" }); } catch (_) {}
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === "VERIFY_PASSCODE") {
      const { passcodeHash, salt } = await getSettings();
      if (!passcodeHash) { sendResponse({ ok: false, error: "no_passcode" }); return; }
      const candidate = await sha256Hex((salt || "") + ":" + String(msg.passcode || ""));
      if (candidate === passcodeHash) {
        await unlockAll();
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: "wrong" });
      }
    } else if (msg.type === "SET_PASSCODE") {
      const { passcodeHash, salt: oldSalt } = await getSettings();
      if (passcodeHash) {
        const current = await sha256Hex((oldSalt || "") + ":" + String(msg.currentPasscode || ""));
        if (current !== passcodeHash) { sendResponse({ ok: false, error: "wrong_current" }); return; }
      }
      const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
      const hash = await sha256Hex(salt + ":" + String(msg.newPasscode || ""));
      // Length only (not the code itself) — used for Enter-free auto-unlock.
      await chrome.storage.local.set({ passcodeHash: hash, salt, passcodeLength: String(msg.newPasscode || "").length });
      sendResponse({ ok: true });
    } else if (msg.type === "LOCK_NOW") {
      await lockAll("manual");
      sendResponse({ ok: true });
    } else if (msg.type === "GET_STATE") {
      const s = await getSettings();
      sendResponse({ ok: true, hasPasscode: !!s.passcodeHash, passcodeLength: s.passcodeLength, idleSeconds: s.idleSeconds, locked: s.locked, lockOnStartup: s.lockOnStartup });
    } else if (msg.type === "IS_LOCKED") {
      const s = await getSettings();
      sendResponse({ ok: true, locked: s.locked && !!s.passcodeHash });
    } else {
      sendResponse({ ok: false, error: "unknown" });
    }
  })();
  return true; // async response
});
