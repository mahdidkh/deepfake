/**
 * sidebar-injector.js  — DeepFake Detector
 * Uses Shadow DOM (no iframe) so host-page CSP never blocks it.
 * All UI logic lives here; detection logic stays untouched in content.js.
 */
(function () {
  "use strict";

  /* ── Guard: skip restricted pages ──────────────────────────────────────── */
  try {
    const p = location.protocol;
    if (p === "chrome:" || p === "chrome-extension:" || p === "about:" ||
      p === "devtools:" || p === "chrome-search:") return;
  } catch (_) { return; }

  if (document.getElementById("dfd-root")) return;

  /* ── Constants ──────────────────────────────────────────────────────────── */
  const DEFAULT_W = 380;
  const MIN_W = 320;
  const MAX_W = 600;
  const ANIM = 280; // ms
  const W_KEY = "dfd_w";
  const OPEN_KEY = "dfd_open";

  /* ── State ──────────────────────────────────────────────────────────────── */
  let isOpen = false, sidebarW = DEFAULT_W;
  let isResizing = false, startX = 0, startW = 0;

  /* ── CSS (injected into shadow root) ────────────────────────────────────── */
  const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
:root, .dfd-wrap {
  --bg: #f6f7fb;
  --surface: #ffffff;
  --surface2: #f9fafb;
  --border: #e5e7eb;
  --text: #1f2937;
  --dim: #6b7280;
  --accent: #ff7e67;
  --grad: linear-gradient(135deg, #93c5fd, #a78bfa, #f472b6);
  --real: #10b981;
  --fake: #ef4444;
  --warn: #f59e0b;
  --r: 16px;
  --shadow: 0 4px 20px rgba(0, 0, 0, 0.05);
}
.dfd-wrap {
  display:flex; flex-direction:column; width:100%; height:100%;
  background:var(--bg); color:var(--text);
  font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
  font-size:13px; overflow:hidden;
}
/* Header */
.hdr { display:flex; align-items:center; justify-content:space-between;
  padding:16px 20px; background:var(--surface);
  border-bottom:1px solid var(--border); flex-shrink:0; }
.hdr-title { display:flex; align-items:center; gap:8px; font-weight:700; font-size:15px; }
.hdr-logo { font-size:20px; }
.ver { font-size:11px; color:var(--dim); font-weight:500; }
/* Tabs */
.tabs { display:flex; gap:8px; padding:12px 20px; background:var(--surface);
  border-bottom:none; flex-shrink:0; }
.tab { flex:1; padding:8px; background:var(--surface2); border:none;
  border-radius:24px; color:var(--dim); font-size:12px; font-weight:600; cursor:pointer;
  transition:all .2s ease; font-family:inherit; }
.tab:hover { background:#f3f4f6; color:var(--text); }
.tab.on { background:var(--grad); color:#fff; box-shadow:0 4px 12px rgba(167,139,250,0.3); }
/* Content area */
.content { flex:1; min-height:0; overflow-y:auto; overflow-x:hidden; padding:8px 4px;
  overscroll-behavior: contain; scrollbar-width:thin; scrollbar-color:var(--border) transparent; }
.content::-webkit-scrollbar { width:4px; }
.content::-webkit-scrollbar-thumb { background:var(--border); border-radius:2px; }
/* Pages */
.page { display:none; padding:12px 16px; }
.page.on { display:block; }
/* Verdict card */
.vcard { border-radius:var(--r); padding:24px 20px; margin-bottom:16px;
  text-align:center; background:var(--surface); box-shadow:var(--shadow); border:none; }
.vicon { font-size:40px; margin-bottom:12px; }
.vtxt  { font-size:24px; font-weight:800; letter-spacing:1px; margin-bottom:6px; color:var(--text); }
.vconf { color:var(--dim); font-size:13px; font-weight:500; }
.vcard.fake     { background:linear-gradient(to bottom right, #ffffff, #fef2f2); border:1px solid #fee2e2; }
.vcard.real     { background:linear-gradient(to bottom right, #ffffff, #ecfdf5); border:1px solid #d1fae5; }
.vcard.uncertain{ background:linear-gradient(to bottom right, #ffffff, #fffbeb); border:1px solid #fef3c7; }
/* Breakdown */
.bsect { background:var(--surface); box-shadow:var(--shadow); border:none;
  border-radius:var(--r); padding:18px; margin-bottom:16px; }
.btitle { font-size:12px; font-weight:700; color:var(--dim);
  text-transform:uppercase; letter-spacing:.5px; margin-bottom:16px; }
.mrow { margin-bottom:14px; }
.mhdr { display:flex; justify-content:space-between; margin-bottom:6px; font-size:12px; font-weight:500; }
.mname { color:var(--text); } .mprob { color:var(--dim); }
.btrack { height:8px; background:var(--surface2); border-radius:4px; overflow:hidden; }
.bfill  { height:100%; border-radius:4px; transition:width .6s ease; }
.bfill.high { background:var(--fake); }
.bfill.mid  { background:var(--warn); }
.bfill.low  { background:var(--real); }
/* Heatmap */
.hmap { background:var(--surface); box-shadow:var(--shadow); border:none;
  border-radius:var(--r); padding:16px; margin-bottom:16px; }
.hmap img { width:100%; border-radius:12px; }
/* URL row */
.urow { display:flex; gap:8px; margin-bottom:16px; }
.urlinput { flex:1; min-width:0; padding:10px 14px;
  background:var(--surface); border:1px solid var(--border); box-shadow:inset 0 1px 2px rgba(0,0,0,0.02);
  border-radius:24px; color:var(--text); font-size:13px;
  outline:none; font-family:inherit; transition:border-color .2s ease; }
.urlinput:focus { border-color:var(--accent); }
.sbtn { padding:10px 20px; background:var(--grad); border:none;
  border-radius:24px; color:#fff; font-size:13px; font-weight:600;
  cursor:pointer; white-space:nowrap; transition:all .2s ease; font-family:inherit;
  box-shadow:0 4px 12px rgba(167,139,250,0.3); }
.sbtn:hover { opacity:.9; transform:scale(1.02); } .sbtn:disabled { opacity:.5; cursor:not-allowed; transform:none; }
/* Ghost button */
.gbtn { width:100%; padding:10px; background:var(--surface);
  border:1px solid var(--border); border-radius:24px; color:var(--text); font-weight:600;
  font-size:13px; cursor:pointer; transition:all .2s ease; font-family:inherit; }
.gbtn:hover { background:var(--surface2); border-color:#d1d5db; }
/* History */
.hitem { display:flex; align-items:center; gap:12px; padding:14px; margin-bottom:10px;
  background:var(--surface); border:none; border-radius:16px; box-shadow:var(--shadow); }
.hitem:last-child { margin-bottom:0; }
.hverdict { font-size:22px; flex-shrink:0; }
.hinfo { flex:1; overflow:hidden; }
.hmeta { font-size:12px; color:var(--text); font-weight:600; margin-bottom:2px; }
.hsrc  { font-size:11px; color:var(--dim); white-space:nowrap;
  overflow:hidden; text-overflow:ellipsis; }
/* Settings */
.srow { display:flex; justify-content:space-between; align-items:center;
  padding:16px; margin-bottom:10px; border:none; background:var(--surface); border-radius:16px; box-shadow:var(--shadow); }
.slabel { font-size:13px; font-weight:600; color:var(--text); } .sdesc { font-size:11px; color:var(--dim); margin-top:4px; }
.toggle { width:44px; height:24px; background:#d1d5db; border-radius:12px;
  border:none; cursor:pointer; position:relative; transition:background .2s;
  flex-shrink:0; }
.toggle.on { background:var(--grad); box-shadow:0 2px 8px rgba(167,139,250,0.2); }
.toggle::after { content:''; position:absolute; top:2px; left:2px;
  width:20px; height:20px; background:#fff; border-radius:50%; transition:transform .2s; box-shadow:0 2px 4px rgba(0,0,0,0.1); }
.toggle.on::after { transform:translateX(20px); }
/* Spinner */
.spin { text-align:center; padding:40px 16px; color:var(--dim); font-size:13px; }
.spin::before { content:''; display:inline-block; width:28px; height:28px;
  border:3px solid var(--border); border-top-color:var(--accent);
  border-radius:50%; animation:rot .8s linear infinite; margin-bottom:12px; }
@keyframes rot { to { transform:rotate(360deg); } }
/* Empty */
.empty { text-align:center; padding:40px 20px; color:var(--dim); font-size:13px; }
.eicon { font-size:40px; margin-bottom:12px; }
/* Status bar */
.status { display:flex; align-items:center; gap:8px; font-size:11px; color:var(--dim); font-weight:500;
  padding:10px 20px; background:var(--surface); box-shadow:0 -2px 10px rgba(0,0,0,0.02);
  border-top:1px solid var(--border); flex-shrink:0; }
.sdot { width:8px; height:8px; border-radius:50%; background:var(--dim); flex-shrink:0; }
.sdot.online { background:var(--real); box-shadow:0 0 6px rgba(16,185,129,0.4); } .sdot.offline { background:var(--fake); box-shadow:0 0 6px rgba(239,68,68,0.4); }
`;

  /* ── HTML template ──────────────────────────────────────────────────────── */
  const HTML = `
<div class="dfd-wrap">
  <div class="hdr">
    <div class="hdr-title"><span class="hdr-logo">🕵️</span> DeepFake Detector</div>
    <span class="ver">v1.0</span>
  </div>
  <div class="tabs">
    <button class="tab on"  data-tab="scan">🔍 Scan</button>
    <button class="tab"     data-tab="history">📋 History</button>
    <button class="tab"     data-tab="settings">⚙️ Settings</button>
  </div>
  <div class="content">
    <!-- SCAN -->
    <div class="page on" id="p-scan">
      <div style="margin-bottom: 12px;">
        <label for="analysis-mode" style="font-size: 12px; color: var(--dim); display: block; margin-bottom: 4px; font-weight: bold;">Mode d'analyse :</label>
        <select id="analysis-mode" class="urlinput" style="width: 100%; cursor: pointer;">
          <option value="ai">🧠 Analyse avec l'Intelligence Artificielle</option>
          <option value="scientific">🔬 Analyse Scientifique</option>
        </select>
      </div>
      <div class="urow">
        <input class="urlinput" id="url-in" type="text" placeholder="Paste image URL…">
        <button class="sbtn" id="scan-btn">Scan</button>
      </div>
      <div id="result-area">
        <div class="empty"><div class="eicon">🖼️</div>
          Click a badge, right-click an image → <strong>"Scan for Deepfake"</strong>, or paste URL.
        </div>
      </div>
    </div>
    <!-- HISTORY -->
    <div class="page" id="p-history">
      <div id="hist-list">
        <div class="empty"><div class="eicon">📭</div>No scans yet.</div>
      </div>
    </div>
    <!-- SETTINGS -->
    <div class="page" id="p-settings">
      <div class="srow">
        <div><div class="slabel">Auto-scan on scroll</div>
          <div class="sdesc">Automatically scan images as they appear</div></div>
        <button class="toggle on" id="t-autoscan"></button>
      </div>
      <div class="srow">
        <div><div class="slabel">Show heatmaps</div>
          <div class="sdesc">GradCAM overlay on detail view (slower)</div></div>
        <button class="toggle on" id="t-heatmap"></button>
      </div>
      <div class="srow">
        <div><div class="slabel">Auto-upgrade uncertain</div>
          <div class="sdesc">Run full ensemble on uncertain results</div></div>
        <button class="toggle on" id="t-upgrade"></button>
      </div>
      <div style="margin-top:16px">
        <div style="font-size:11px;color:var(--dim);margin-bottom:6px">API Endpoint</div>
        <div class="urow">
          <input class="urlinput" id="api-in" type="text">
          <button class="sbtn" id="save-api">Save</button>
        </div>
      </div>
    </div>
  </div>
  <div class="status">
    <div class="sdot" id="sdot"></div>
    <span id="stxt">Checking API…</span>
  </div>
</div>`;

  /* ══════════════════════════════════════════════════════════════════════════
     BUILD THE SHADOW HOST
  ══════════════════════════════════════════════════════════════════════════ */

  /* Restore saved width */
  try {
    const saved = localStorage.getItem(W_KEY);
    if (saved) sidebarW = Math.min(MAX_W, Math.max(MIN_W, +saved));
  } catch (_) { }

  /* Shadow host — this is the sliding panel */
  const host = document.createElement("div");
  host.id = "dfd-root";
  Object.assign(host.style, {
    position: "fixed",
    top: "0",
    left: "0",
    height: "100vh",
    width: sidebarW + "px",
    zIndex: "2147483645",
    transform: "translateX(-100%)",
    transition: `transform ${ANIM}ms cubic-bezier(.4,0,.2,1)`,
    boxShadow: "4px 0 24px rgba(0,0,0,.6)",
  });

  const shadow = host.attachShadow({ mode: "open" });
  const styleEl = document.createElement("style");
  styleEl.textContent = CSS;
  shadow.appendChild(styleEl);
  const wrapContainer = document.createElement("div");
  wrapContainer.innerHTML = HTML;
  shadow.appendChild(wrapContainer.firstElementChild);

  /* ── Resize handle ────────────────────────────────────────────────────── */
  const rh = document.createElement("div");
  rh.id = "dfd-rh";
  Object.assign(rh.style, {
    position: "fixed",
    top: "0",
    left: sidebarW + "px",
    width: "6px",
    height: "100vh",
    cursor: "ew-resize",
    zIndex: "2147483647",
    background: "transparent",
    transition: "background .15s",
    display: "none",
  });
  rh.addEventListener("mouseenter", () => { rh.style.background = "rgba(99,102,241,.55)"; });
  rh.addEventListener("mouseleave", () => { if (!isResizing) rh.style.background = "transparent"; });

  /* ── Toggle button ────────────────────────────────────────────────────── */
  const tb = document.createElement("button");
  tb.id = "dfd-tb";
  tb.setAttribute("aria-label", "Toggle DeepFake Detector");
  tb.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
    width="14" height="14"><path d="M15 18l-6-6 6-6"/></svg>`;
  Object.assign(tb.style, {
    position: "fixed",
    top: "calc(50% - 40px)",
    left: "0",
    zIndex: "2147483647",
    width: "28px",
    height: "80px",
    background: "linear-gradient(135deg, #93c5fd, #a78bfa, #f472b6)",
    border: "none",
    borderRadius: "0 16px 16px 0",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "white",
    boxShadow: "2px 0 14px rgba(167,139,250,.35)",
    transition: `left ${ANIM}ms cubic-bezier(.4,0,.2,1)`,
    padding: "0",
    outline: "none",
  });
  const arrow = tb.querySelector("svg");
  arrow.style.transition = `transform ${ANIM}ms ease`;

  /* ── Body offset <style> ──────────────────────────────────────────────── */
  const offStyle = document.createElement("style");
  offStyle.id = "dfd-off";

  /* ══════════════════════════════════════════════════════════════════════════
     OPEN / CLOSE
  ══════════════════════════════════════════════════════════════════════════ */
  function openSidebar() {
    isOpen = true;
    host.style.transform = "translateX(0)";
    rh.style.display = "block";
    tb.style.left = sidebarW + "px";
    arrow.style.transform = "rotate(180deg)";
    setOffset(sidebarW);
    saveState(true);
  }

  function closeSidebar() {
    isOpen = false;
    host.style.transform = "translateX(-100%)";
    rh.style.display = "none";
    tb.style.left = "0";
    arrow.style.transform = "rotate(0deg)";
    setOffset(0);
    saveState(false);
  }

  function setOffset(px) {
    offStyle.innerHTML = px > 0
      ? `html{margin-left:${px}px!important;width:calc(100% - ${px}px)!important;transition:margin-left ${ANIM}ms cubic-bezier(.4,0,.2,1),width ${ANIM}ms cubic-bezier(.4,0,.2,1)}`
      : `html{margin-left:0!important;width:100%!important;transition:margin-left ${ANIM}ms cubic-bezier(.4,0,.2,1),width ${ANIM}ms cubic-bezier(.4,0,.2,1)}`;
  }

  function setWidth(w) {
    sidebarW = Math.min(MAX_W, Math.max(MIN_W, w));
    host.style.width = sidebarW + "px";
    rh.style.left = sidebarW + "px";
    if (isOpen) { tb.style.left = sidebarW + "px"; setOffset(sidebarW); }
    try { localStorage.setItem(W_KEY, sidebarW); } catch (_) { }
    try { chrome.storage.local.set({ [W_KEY]: sidebarW }); } catch (_) { }
  }

  function saveState(open) {
    try { chrome.storage.local.set({ [OPEN_KEY]: open }); } catch (_) { }
  }

  /* ── Resize events ────────────────────────────────────────────────────── */
  rh.addEventListener("mousedown", (e) => {
    e.preventDefault();
    isResizing = true; startX = e.clientX; startW = sidebarW;
    rh.style.background = "rgba(99,102,241,.75)";
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ew-resize";
    host.style.pointerEvents = "none";
  });
  document.addEventListener("mousemove", (e) => {
    if (!isResizing) return;
    setWidth(startW + (e.clientX - startX));
  });
  document.addEventListener("mouseup", () => {
    if (!isResizing) return;
    isResizing = false;
    rh.style.background = "transparent";
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    host.style.pointerEvents = "auto";
  });

  tb.addEventListener("click", () => isOpen ? closeSidebar() : openSidebar());

  /* ── Listen for background script triggers ──────────────────────────────── */
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.action === "TOGGLE_SIDEBAR") {
        if (msg.forceOpen) openSidebar();
        else isOpen ? closeSidebar() : openSidebar();
      }
    });
  } catch (_) { }

  /* ══════════════════════════════════════════════════════════════════════════
     SIDEBAR LOGIC  (tabs, scan, history, settings, health)
  ══════════════════════════════════════════════════════════════════════════ */
  let API_BASE = "http://localhost:7860";
  let showHeatmaps = true, autoScan = true, autoUpgrade = true;

  /* Helpers to query inside shadow */
  const $ = (id) => shadow.getElementById(id);

  /* ── Settings from storage ─────────────────────────────────────────────── */
  try {
    chrome.storage.sync.get(["apiBase", "showHeatmaps", "autoScan", "autoUpgrade"], (d) => {
      if (d.apiBase) API_BASE = d.apiBase;
      if (d.showHeatmaps != null) showHeatmaps = d.showHeatmaps;
      if (d.autoScan != null) autoScan = d.autoScan;
      if (d.autoUpgrade != null) autoUpgrade = d.autoUpgrade;
      $("api-in").value = API_BASE;
      setToggle("t-autoscan", autoScan);
      setToggle("t-heatmap", showHeatmaps);
      setToggle("t-upgrade", autoUpgrade);
      checkHealth();
    });
  } catch (_) { }

  /* ── Tab nav ────────────────────────────────────────────────────────────── */
  shadow.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      shadow.querySelectorAll(".tab").forEach((b) => b.classList.remove("on"));
      shadow.querySelectorAll(".page").forEach((p) => p.classList.remove("on"));
      btn.classList.add("on");
      $("p-" + btn.dataset.tab).classList.add("on");
      if (btn.dataset.tab === "history") loadHistory();
    });
  });

  /* ── Pending detail from badge click ───────────────────────────────────── */
  try {
    chrome.storage.local.get(["pendingDetail"], (d) => {
      if (d.pendingDetail) {
        const { src, lastResult, timestamp } = d.pendingDetail;
        if (Date.now() - timestamp < 5000) {
          chrome.storage.local.remove("pendingDetail");
          if (lastResult) renderResult(lastResult, src); else doScan(src);
          openSidebar();
        }
      }
    });
  } catch (_) { }

  /* ── Scan ────────────────────────────────────────────────────────────────── */
  $("scan-btn").addEventListener("click", () => {
    const u = $("url-in").value.trim();
    if (u) doScan(u);
  });
  $("url-in").addEventListener("keydown", (e) => { if (e.key === "Enter") $("scan-btn").click(); });

  async function doScan(url) {
    $("url-in").value = url;
    $("result-area").innerHTML = `<div class="spin"><br>Analyzing with ensemble…</div>`;
    try {
      const fd = new FormData();
      fd.append("url", url);
      fd.append("fast_mode", "false");
      fd.append("include_heatmap", String(showHeatmaps));
      const modeSelect = $("analysis-mode");
      const mode = modeSelect ? modeSelect.value : "ai";
      fd.append("analysis_mode", mode);
      const r = await fetch(`${API_BASE}/detect/image`, { method: "POST", body: fd });
      if (!r.ok) { const e = await r.json().catch(() => ({ detail: r.statusText })); throw new Error(e.detail || r.statusText); }
      const res = await r.json();
      renderResult(res, url);
      saveHistory({ src: url, verdict: res.verdict, confidence_pct: res.confidence_pct });
    } catch (e) {
      $("result-area").innerHTML = `<div class="empty"><div class="eicon">❌</div><strong>Error</strong><br><span style="font-size:11px">${e.message}</span></div>`;
    }
  }

  /* ── Render result ──────────────────────────────────────────────────────── */
  function renderResult(res, src) {
    const { verdict, confidence_pct, model_breakdown, heatmap_base64,
      face_detected, processing_ms, tier_used, warning } = res;
    const cls = verdict.toLowerCase();
    const icon = verdict === "FAKE" ? "🔴" : verdict === "REAL" ? "🟢" : "🟠";
    const conf = verdict === "REAL" ? `${(100 - confidence_pct).toFixed(1)}% real` : `${confidence_pct.toFixed(1)}% fake`;

    let breakdown = "";
    if (model_breakdown) {
      breakdown = `<div class="bsect"><div class="btitle">Model Breakdown</div>
        ${bar("LSDA (EfficientNet-B4)", model_breakdown.lsda_efficientnet_b4)}
        ${bar("Effort (ViT-Base)", model_breakdown.effort_vit_base)}
        ${bar("GenConViT VAE", model_breakdown.genconvit_vae)}
      </div>`;
    }
    let heatmap = "";
    if (showHeatmaps) {
      heatmap = heatmap_base64
        ? `<div class="hmap"><div class="btitle">GradCAM</div><img src="data:image/png;base64,${heatmap_base64}" alt="heatmap"></div>`
        : `<div class="hmap"><div class="btitle">GradCAM Heatmap</div><button class="gbtn" id="load-hm" data-src="${src}">🔥 Load Heatmap</button></div>`;
    }
    const meta = [
      tier_used === 3 ? "🔬 Analyse Scientifique" : (face_detected ? "✅ Face" : "⚠️ No face"),
      `Tier ${tier_used}`,
      `${processing_ms.toFixed(0)}ms`
    ].join(" · ");

    $("result-area").innerHTML = `
      <div class="vcard ${cls}">
        <div class="vicon">${icon}</div>
        <div class="vtxt">${verdict}</div>
        <div class="vconf">${conf}</div>
      </div>
      ${warning ? `<div style="font-size:12px;color:var(--warn);margin-bottom:10px;padding:10px;background:rgba(245,158,11,.1);border-radius:6px;white-space:pre-wrap;line-height:1.4;">⚠️ ${warning}</div>` : ""}
      ${breakdown}${heatmap}
      <div style="font-size:10px;color:var(--dim);text-align:center;margin-top:8px">${meta}</div>
      <button class="gbtn" style="margin-top:10px" id="share-btn"
        data-res="${encodeURIComponent(JSON.stringify(res))}" data-src="${src}">📤 Copy Report</button>`;

    $("load-hm")?.addEventListener("click", (e) => doScan(e.target.dataset.src));
    $("share-btn")?.addEventListener("click", (e) => {
      const r2 = JSON.parse(decodeURIComponent(e.target.dataset.res));
      const lines = [
        "🕵️ DeepFake Detector Report", "─────────────────────────",
        `Verdict:    ${r2.verdict}`, `Confidence: ${r2.confidence_pct.toFixed(1)}%`,
        `Face found: ${r2.face_detected ? "Yes" : "No"}`, `Tier: ${r2.tier_used === 1 ? "Fast" : "Full Ensemble"}`,
        "", `Source: ${e.target.dataset.src}`, `Scanned: ${new Date().toLocaleString()}`
      ];
      navigator.clipboard.writeText(lines.join("\n")).then(() => {
        e.target.textContent = "✅ Copied!";
        setTimeout(() => { e.target.textContent = "📤 Copy Report"; }, 2000);
      });
    });
  }

  function bar(name, prob) {
    const pct = Math.round(prob * 100);
    const cls = pct >= 60 ? "high" : pct >= 40 ? "mid" : "low";
    return `<div class="mrow"><div class="mhdr"><span class="mname">${name}</span><span class="mprob">${pct}% fake</span></div>
      <div class="btrack"><div class="bfill ${cls}" style="width:${pct}%"></div></div></div>`;
  }

  /* ── History ─────────────────────────────────────────────────────────────── */
  function saveHistory(entry) {
    try {
      chrome.storage.local.get(["scanHistory"], (d) => {
        const h = [{ ...entry, timestamp: Date.now() }, ...(d.scanHistory || [])];
        chrome.storage.local.set({ scanHistory: h.slice(0, 200) });
      });
    } catch (_) { }
  }

  function loadHistory() {
    const list = $("hist-list");
    try {
      chrome.storage.local.get(["scanHistory"], (d) => {
        const h = d.scanHistory || [];
        if (!h.length) { list.innerHTML = `<div class="empty"><div class="eicon">📭</div>No scans yet.</div>`; return; }
        list.innerHTML = h.slice(0, 50).map((item) => {
          const ic = item.verdict === "FAKE" ? "🔴" : item.verdict === "REAL" ? "🟢" : "🟠";
          const t = new Date(item.timestamp).toLocaleTimeString();
          const s = item.src.length > 60 ? item.src.slice(0, 57) + "…" : item.src;
          const c = item.confidence_pct ? ` · ${item.confidence_pct.toFixed(0)}%` : "";
          return `<div class="hitem"><div class="hverdict">${ic}</div>
            <div class="hinfo"><div class="hmeta">${item.verdict}${c} · ${t}</div>
            <div class="hsrc">${s}</div></div></div>`;
        }).join("");
      });
    } catch (_) { }
  }

  /* ── Settings ─────────────────────────────────────────────────────────────── */
  function setToggle(id, on) {
    const el = $(id); if (!el) return;
    el.classList.toggle("on", !!on);
  }

  [["t-autoscan", "autoScan"], ["t-heatmap", "showHeatmaps"], ["t-upgrade", "autoUpgrade"]].forEach(([id, key]) => {
    $(id).addEventListener("click", (e) => {
      e.target.classList.toggle("on");
      const v = e.target.classList.contains("on");
      try { chrome.storage.sync.set({ [key]: v }); } catch (_) { }
      if (key === "showHeatmaps") showHeatmaps = v;
      if (key === "autoScan") autoScan = v;
      if (key === "autoUpgrade") autoUpgrade = v;
    });
  });

  $("save-api").addEventListener("click", () => {
    const v = $("api-in").value.trim();
    if (!v) return;
    API_BASE = v;
    try { chrome.storage.sync.set({ apiBase: v }); } catch (_) { }
    checkHealth();
    $("save-api").textContent = "✅";
    setTimeout(() => { $("save-api").textContent = "Save"; }, 2000);
  });

  /* ── API Health ───────────────────────────────────────────────────────────── */
  async function checkHealth() {
    const dot = $("sdot"), txt = $("stxt");
    try {
      const r = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const d = await r.json();
        dot.className = "sdot online";
        txt.textContent = `API online · ${(d.device || "?").toUpperCase()} · v${d.version || "?"}`;
      } else throw new Error();
    } catch {
      dot.className = "sdot offline";
      txt.textContent = "API offline — check settings";
    }
  }

  /* ── Restore saved state ──────────────────────────────────────────────────── */
  try {
    chrome.storage.local.get([W_KEY, OPEN_KEY], (d) => {
      if (d[W_KEY]) setWidth(d[W_KEY]);
      if (d[OPEN_KEY]) requestAnimationFrame(openSidebar);
    });
  } catch (_) { }

  /* ── Mount ────────────────────────────────────────────────────────────────── */
  document.documentElement.appendChild(offStyle);
  document.documentElement.appendChild(host);
  document.documentElement.appendChild(rh);
  document.documentElement.appendChild(tb);

  console.log("[DeepFakeDetector] Sidebar ready (Shadow DOM)");
})();
