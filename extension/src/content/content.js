/**
 * content.js — Injected into Facebook, Instagram, Twitter/X, YouTube
 * ─────────────────────────────────────────────────────────────────────────────
 * Architecture:
 *   1. IntersectionObserver watches for <img> / <video> entering viewport
 *   2. Each media element gets a floating badge overlay
 *   3. On badge click → full ensemble analysis + popup report
 *   4. Results cached in chrome.storage.local to avoid re-scanning same image
 *
 * Badge states:
 *   🟡 ANALYZING  — request in flight
 *   🟢 REAL       — prob_fake < 40%
 *   🔴 FAKE       — prob_fake ≥ 60%
 *   🟠 UNCERTAIN  — 40–60%
 *   ⚫ ERROR       — network failure
 */

(function () {
  "use strict";

  // ── Configuration ──────────────────────────────────────────────────────────
  let API_BASE = 'http://localhost:7860';
  chrome.storage.sync.get(["apiBase"], (data) => {
    if (data.apiBase) API_BASE = data.apiBase;
  });
  const MIN_IMG_SIZE = 80;          // px — ignore tiny icons/avatars
  const SCAN_DELAY_MS = 300;        // debounce after new elements enter viewport
  const CACHE_TTL_MS = 30 * 60 * 1000;  // 30 minutes

  // Streaming platforms whose video elements cannot be fetched as raw bytes
  const STREAMING_DOMAINS = ["youtube.com", "youtu.be", "vimeo.com", "tiktok.com", "instagram.com", "twitter.com", "x.com", "fb.watch"];

  // ── State ──────────────────────────────────────────────────────────────────
  const processedElements = new WeakSet();
  const pendingTimers = new Map();

  // ── Utility: get/set scan cache ────────────────────────────────────────────
  async function getCached(url) {
    return new Promise((resolve) => {
      chrome.storage.local.get(["cache_" + btoa(url).slice(0, 50)], (res) => {
        const entry = Object.values(res)[0];
        if (entry && Date.now() - entry.timestamp < CACHE_TTL_MS) {
          resolve(entry.result);
        } else {
          resolve(null);
        }
      });
    });
  }

  async function setCache(url, result) {
    const key = "cache_" + btoa(url).slice(0, 50);
    chrome.storage.local.set({ [key]: { result, timestamp: Date.now() } });
  }

  // ── Badge creation ─────────────────────────────────────────────────────────
  function createBadge(element) {
    const badge = document.createElement("div");
    badge.className = "dfdet-badge dfdet-analyzing";
    badge.setAttribute("data-dfdet", "true");
    badge.innerHTML = `
      <span class="dfdet-icon">🔍</span>
      <span class="dfdet-label">Scanning…</span>
    `;

    // Position badge relative to parent
    const wrapper = getOrCreateWrapper(element);
    wrapper.appendChild(badge);

    // Click → request full ensemble + open detail popup
    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      const src = getMediaSrc(element);
      if (src) openDetailPopup(src, badge._lastResult);
    });

    return badge;
  }

  function getOrCreateWrapper(element) {
    // Use existing positioned parent or create one
    const parent = element.parentElement;
    if (!parent) return element; // guard: no parent (shadow DOM root, detached node)
    if (getComputedStyle(parent).position === "static") {
      parent.style.position = "relative";
    }
    return parent;
  }

  function setBadgeState(badge, result) {
    badge._lastResult = result;
    badge.className = "dfdet-badge";

    if (!result) {
      badge.classList.add("dfdet-error");
      badge.innerHTML = `<span class="dfdet-icon">⚫</span><span class="dfdet-label">Error</span>`;
      return;
    }

    const { verdict, confidence_pct, tier_used } = result;
    const tierLabel = tier_used === 1 ? "⚡" : "🔬";

    if (verdict === "FAKE") {
      badge.classList.add("dfdet-fake");
      badge.innerHTML = `<span class="dfdet-icon">🔴</span><span class="dfdet-label">FAKE ${confidence_pct.toFixed(0)}% ${tierLabel}</span>`;
    } else if (verdict === "REAL") {
      badge.classList.add("dfdet-real");
      badge.innerHTML = `<span class="dfdet-icon">🟢</span><span class="dfdet-label">REAL ${(100 - confidence_pct).toFixed(0)}% ${tierLabel}</span>`;
    } else {
      badge.classList.add("dfdet-uncertain");
      badge.innerHTML = `<span class="dfdet-icon">🟠</span><span class="dfdet-label">UNCERTAIN ${tierLabel}</span>`;
    }
  }

  // ── Media source extraction ────────────────────────────────────────────────
  function getMediaSrc(element) {
    if (element.tagName === "VIDEO") {
      return element.currentSrc || element.src || null;
    }
    // For <img>: try srcset (pick largest), then src
    if (element.srcset) {
      const parts = element.srcset.split(",").map(p => p.trim().split(" "));
      // Sort by descriptor (width or density), pick largest
      parts.sort((a, b) => parseFloat(b[1] || 0) - parseFloat(a[1] || 0));
      if (parts[0]?.[0]) return parts[0][0];
    }
    return element.src || element.getAttribute("data-src") || null;
  }

  function isValidMediaElement(el) {
    if (el.tagName === "IMG") {
      if (el.naturalWidth < MIN_IMG_SIZE || el.naturalHeight < MIN_IMG_SIZE) return false;
      if (el.width < MIN_IMG_SIZE || el.height < MIN_IMG_SIZE) return false;
    }
    const src = getMediaSrc(el);
    if (!src || src.startsWith("data:") || src.startsWith("blob:")) return false;
    // Skip streaming platform video elements — their URLs can't be fetched as raw bytes
    if (el.tagName === "VIDEO" && STREAMING_DOMAINS.some(d => window.location.hostname.includes(d))) return false;
    // Skip icons, profile pictures < 80px
    return true;
  }

  // ── API call: fast scan (Tier-1) ───────────────────────────────────────────
  async function scanMedia(src, isVideo = false) {
    // Check cache first
    const cached = await getCached(src);
    if (cached) return cached;

    const formData = new FormData();
    formData.append("url", src);
    formData.append("fast_mode", "true");  // Tier-1 for scroll scanning

    const endpoint = isVideo ? "/detect/video" : "/detect/image";
    const resp = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      body: formData,
    });

    if (!resp.ok) throw new Error(`API error ${resp.status}`);
    const result = await resp.json();
    await setCache(src, result);
    return result;
  }

  // ── Process a single media element ────────────────────────────────────────
  async function processElement(element) {
    if (processedElements.has(element)) return;
    if (!isValidMediaElement(element)) return;

    processedElements.add(element);
    const badge = createBadge(element);

    const src = getMediaSrc(element);
    const isVideo = element.tagName === "VIDEO";

    if (!src) {
      setBadgeState(badge, null);
      return;
    }

    try {
      const result = await scanMedia(src, isVideo);
      setBadgeState(badge, result);

      // If Tier-1 says UNCERTAIN, auto-upgrade to Tier-2 in background
      if (result.verdict === "UNCERTAIN") {
        upgradeToFullEnsemble(src, badge, isVideo);
      }
    } catch (err) {
      console.warn("[Conan] Scan failed:", err);
      setBadgeState(badge, null);
    }
  }

  async function upgradeToFullEnsemble(src, badge, isVideo = false) {
    try {
      const formData = new FormData();
      formData.append("url", src);
      formData.append("fast_mode", "false");
      formData.append("include_heatmap", "false");

      const endpoint = isVideo ? "/detect/video" : "/detect/image";
      const resp = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        body: formData,
      });
      if (!resp.ok) return;
      const result = await resp.json();
      setBadgeState(badge, result);
      await setCache(src, result);
    } catch (e) { /* silent */ }
  }

  // ── Detail popup (full ensemble + heatmap) ────────────────────────────────
  function openDetailPopup(src, lastResult) {
    // Send message to background script to open the popup with this src
    chrome.runtime.sendMessage({
      type: "OPEN_DETAIL",
      payload: { src, lastResult },
    });
  }

  // ── IntersectionObserver — watches for elements entering viewport ──────────
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target;

        // Debounce: wait for scroll to settle
        if (pendingTimers.has(el)) clearTimeout(pendingTimers.get(el));
        pendingTimers.set(el, setTimeout(() => {
          pendingTimers.delete(el);
          processElement(el);
        }, SCAN_DELAY_MS));
      }
    },
    { threshold: 0.3 }   // 30% of element must be visible
  );

  // ── MutationObserver — watch for dynamically loaded content (infinite scroll)
  const mutationObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== 1) continue;   // elements only
        // Check the node itself
        if (node.tagName === "IMG" || node.tagName === "VIDEO") {
          observer.observe(node);
        }
        // Check descendants
        node.querySelectorAll?.("img, video").forEach((el) => {
          observer.observe(el);
        });
      }
    }
  });

  // ── Initialise ─────────────────────────────────────────────────────────────
  function init() {
    // Observe all existing images and videos
    document.querySelectorAll("img, video").forEach((el) => {
      observer.observe(el);
    });

    // Watch for new elements (infinite scroll, SPA navigation)
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });

    console.log("[Conan] Initialized on", window.location.hostname);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
