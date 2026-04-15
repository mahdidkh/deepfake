/**
 * background.js — Service Worker (Manifest V3)
 * ─────────────────────────────────────────────────────────────────────────────
 * Responsibilities:
 *   1. Relay OPEN_DETAIL messages from content script to popup
 *   2. Store pending detail requests for popup to pick up
 *   3. Manage scan history log (Feature #3)
 *   4. Context menu: right-click any image → "Scan for Deepfake"
 */

// ── Context Menu Setup ────────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "dfdet-scan",
    title: "🔍 Scan for Deepfake",
    contexts: ["image", "video"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "dfdet-scan") {
    const src = info.srcUrl;
    // Store pending request for sidebar to pick up
    chrome.storage.local.set({
      pendingDetail: { src, lastResult: null, timestamp: Date.now() },
    }, () => {
      // Tell active tab to open sidebar
      if (tab?.id) {
        chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_SIDEBAR", forceOpen: true }).catch(() => { });
      }
    });
  }
});

// ── Extension Icon Click ───────────────────────────────────────────────────
chrome.action.onClicked.addListener((tab) => {
  // Toggle the sidebar in the active tab
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_SIDEBAR" }).catch(() => { });
  }
});

// ── Message Relay from Content Script ────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "OPEN_DETAIL") {
    const { src, lastResult } = message.payload;

    // Store for sidebar to read immediately on open
    chrome.storage.local.set({
      pendingDetail: { src, lastResult, timestamp: Date.now() },
    }, () => {
      // Log to scan history
      appendScanHistory({ src, lastResult, tabId: sender.tab?.id });

      // Tell the sender tab to open the sidebar
      if (sender.tab?.id) {
        chrome.tabs.sendMessage(sender.tab.id, { action: "TOGGLE_SIDEBAR", forceOpen: true }).catch(() => { });
      }
    });

    sendResponse({ ok: true });
    return true;
  }

  if (message.action === "OPEN_URL") {
    chrome.tabs.create({ url: message.url });
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === "GET_API_BASE") {
    chrome.storage.sync.get(["apiBase"], (data) => {
      sendResponse({ apiBase: data.apiBase || "https://your-username-deepfake-detector.hf.space" });
    });
    return true;
  }
});

// ── Scan History (Feature #3) ──────────────────────────────────────────────
async function appendScanHistory(entry) {
  const MAX_HISTORY = 200;
  chrome.storage.local.get(["scanHistory"], (data) => {
    const history = data.scanHistory || [];
    history.unshift({
      src: entry.src,
      verdict: entry.lastResult?.verdict || "PENDING",
      confidence_pct: entry.lastResult?.confidence_pct || null,
      timestamp: Date.now(),
      tabId: entry.tabId,
    });
    // Keep only last 200 entries
    chrome.storage.local.set({ scanHistory: history.slice(0, MAX_HISTORY) });
  });
}
