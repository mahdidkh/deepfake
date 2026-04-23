/**
 * sidebar-injector.js  — Conan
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
  --bg: #0f0a1a;
  --surface: rgba(25, 18, 38, 0.6);
  --surface2: #1e152e;
  --border: rgba(168, 85, 247, 0.2);
  --text: #f8f9fa;
  --dim: #a3a3b5;
  --accent: #a855f7;
  --grad: linear-gradient(135deg, #a855f7 0%, #ec4899 100%);
  --real: #22c55e;
  --fake: #ef4444;
  --warn: #f59e0b;
  --r: 24px;
  --shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
}
.dfd-wrap {
  display:flex; flex-direction:column; width:100%; height:100%;
  background-color: var(--bg);
  background-image: 
      radial-gradient(circle at 15% 50%, rgba(168, 85, 247, 0.08) 0%, transparent 50%),
      radial-gradient(circle at 85% 30%, rgba(236, 72, 153, 0.08) 0%, transparent 50%);
  color:var(--text);
  font-family:'Inter', -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
  font-size:13px; overflow:hidden; position:relative;
}
/* Header */
.hdr { display:flex; align-items:center; justify-content:space-between;
  padding:24px 28px; background:var(--bg);
  border-bottom:1px solid var(--border); flex-shrink:0; }
.hdr-title { display:flex; align-items:center; gap:12px; font-weight:800; font-size:17px; letter-spacing:-0.5px; }
.hdr-logo { font-size:24px; }
.ver { font-size:11px; color:var(--dim); font-weight:600; background:var(--surface); padding:2px 8px; border-radius:10px; }
.dfd-header-upgrade { font-size:11px; font-weight:800; color:white; background:linear-gradient(135deg, rgba(168, 85, 247, 0.2) 0%, rgba(236, 72, 153, 0.2) 100%); border:1px solid rgba(168, 85, 247, 0.5); padding:4px 10px; border-radius:10px; cursor:pointer; transition:all 0.2s ease; text-transform:uppercase; letter-spacing:0.5px; }
.dfd-header-upgrade:hover { background:var(--grad); border-color:transparent; transform:translateY(-1px); box-shadow:0 4px 10px rgba(168, 85, 247, 0.3); }
/* Tabs */
.tabs { display:flex; gap:12px; padding:20px 28px; background:var(--bg);
  border-bottom:none; flex-shrink:0; }
.tab { flex:1; padding:10px; background:transparent; border:2px solid var(--border);
  border-radius:14px; color:var(--text); font-size:12px; font-weight:800; cursor:pointer;
  position:relative; overflow:hidden; z-index:1;
  transition:all .3s cubic-bezier(0.4, 0, 0.2, 1); font-family:inherit; }
.tab::before { content:""; position:absolute; left:0; top:0; width:100%; height:100%; 
  background:var(--grad); transform:translateX(-105%); transition:all .3s cubic-bezier(0.4, 0, 0.2, 1); z-index:-1; }
.tab:hover { border-color:var(--accent); color:#fff; }
.tab:hover::before, .tab.on::before { transform:translateX(0); }
.tab.on { color:#fff; border-color:transparent; box-shadow:0 10px 15px -3px rgba(168, 85, 247, 0.3); }
/* Content area */
.content { flex:1; min-height:0; overflow-y:auto; overflow-x:hidden; padding:8px 12px;
  overscroll-behavior: contain; scrollbar-width:thin; scrollbar-color:var(--border) transparent; }
.content::-webkit-scrollbar { width:6px; }
.content::-webkit-scrollbar-thumb { background:var(--border); border-radius:10px; }
/* Pages */
.page { display:none; padding:12px 16px; animation: dfd-fade-in 0.4s ease-out; }
.page.on { display:block; }
@keyframes dfd-fade-in { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }
/* Tactical HUD Verdict Card */
.dfd-tactical-card { position: relative; background: #111; border: 2px solid var(--border); border-radius: 4px; padding: 24px; margin-bottom: 20px; text-align: center; overflow: hidden; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6); z-index: 1; }
.dfd-tactical-card::before { content: ''; position: absolute; top: 0; left: 0; right: 0; bottom: 0; border: 1px solid rgba(255, 255, 255, 0.1); z-index: -1; pointer-events: none; }
.dfd-tactical-card.fake { border-color: #ef4444; box-shadow: 0 0 20px rgba(239, 68, 68, 0.3), inset 0 0 15px rgba(239, 68, 68, 0.2); }
.dfd-tactical-card.fake .dfd-tactical-verdict { color: #ef4444; text-shadow: 0 0 10px rgba(239, 68, 68, 0.8), 0 0 20px #ef4444; animation: glitch-flicker 3s infinite; }
.dfd-tactical-card.fake .dfd-tactical-header { color: #fca5a5; }
.dfd-tactical-card.real { border-color: #22c55e; box-shadow: 0 0 20px rgba(34, 197, 94, 0.2), inset 0 0 15px rgba(34, 197, 94, 0.1); }
.dfd-tactical-card.real .dfd-tactical-verdict { color: #22c55e; text-shadow: 0 0 10px rgba(34, 197, 94, 0.8); }
.dfd-tactical-card.real .dfd-tactical-header { color: #86efac; }
.dfd-tactical-card.uncertain { border-color: #f59e0b; }
.dfd-tactical-card.uncertain .dfd-tactical-verdict { color: #f59e0b; }
.dfd-hazard-stripes { position: absolute; top: 0; left: 0; right: 0; bottom: 0; background: repeating-linear-gradient(45deg, rgba(239, 68, 68, 0.08), rgba(239, 68, 68, 0.08) 15px, transparent 15px, transparent 30px); z-index: -1; animation: pan-stripes 20s linear infinite; }
@keyframes pan-stripes { from { background-position: 0 0; } to { background-position: 1000px 0; } }
.dfd-tactical-header { font-family: monospace; font-size: 11px; font-weight: bold; letter-spacing: 2px; margin-bottom: 12px; display: flex; justify-content: center; align-items: center; gap: 8px; }
.dfd-tactical-icon { font-size: 14px; }
.dfd-tactical-body { background: rgba(0,0,0,0.4); padding: 16px; border-top: 1px solid rgba(255,255,255,0.1); border-bottom: 1px solid rgba(255,255,255,0.1); }
.dfd-tactical-verdict { font-size: 32px; font-weight: 900; font-family: 'Inter', sans-serif; letter-spacing: 4px; text-transform: uppercase; margin-bottom: 4px; }
.dfd-tactical-conf { font-size: 13px; font-family: monospace; color: #fff; opacity: 0.8; }
@keyframes glitch-flicker { 0%, 19%, 21%, 23%, 25%, 54%, 56%, 100% { opacity: 1; } 20%, 24%, 55% { opacity: 0.4; } }
/* Breakdown */
.bsect { background:var(--surface); box-shadow:var(--shadow); border:1px solid var(--border);
  border-radius:var(--r); padding:20px; margin-bottom:20px; }
.btitle { font-size:11px; font-weight:800; color:var(--dim);
  text-transform:uppercase; letter-spacing:1.5px; margin-bottom:20px; }
.mrow { margin-bottom:18px; }
.mhdr { display:flex; justify-content:space-between; margin-bottom:8px; font-size:12px; font-weight:700; }
.mname { color:#fff; } .mprob { color:var(--dim); }
.btrack { height:10px; background:var(--bg); border-radius:20px; overflow:hidden; padding:2px; }
.bfill  { height:100%; border-radius:20px; transition:width .8s cubic-bezier(0.34, 1.56, 0.64, 1); }
.bfill.high { background:var(--grad); }
.bfill.mid  { background:var(--warn); }
.bfill.low  { background:var(--real); }

/* Holographic Drop Zone */
.holo-dz {
  position: relative; overflow: hidden; padding: 40px 20px; text-align: center;
  background: var(--surface); border: 2px dashed rgba(168, 85, 247, 0.4) !important;
  border-radius: 16px !important; cursor: pointer; transition: all 0.3s ease !important;
  box-shadow: inset 0 0 20px rgba(0,0,0,0.5);
}
.holo-dz:hover { border: 2px solid var(--accent) !important; background: rgba(168, 85, 247, 0.1) !important; box-shadow: 0 0 30px rgba(168, 85, 247, 0.2), inset 0 0 30px rgba(168, 85, 247, 0.1); }
.holo-laser { position: absolute; top: 0; left: 0; width: 100%; height: 2px; background: var(--accent); box-shadow: 0 0 15px 4px rgba(168, 85, 247, 0.6); animation: slaser 2.5s infinite linear; pointer-events: none; }
@keyframes slaser { 0% { top: 0; opacity: 0; } 15% { opacity: 1; } 85% { opacity: 1; } 100% { top: 100%; opacity: 0; } }
.holo-svg { width: 50px; height: 50px; margin-bottom: 16px; filter: drop-shadow(0 0 10px rgba(168, 85, 247, 0.5)); animation: picon 2s infinite ease-in-out; }
@keyframes picon { 0%, 100% { transform: scale(1); opacity: 0.8; } 50% { transform: scale(1.05); opacity: 1; } }
.holo-t1 { color: var(--accent); font-family: monospace; font-size: 14px; font-weight: 800; letter-spacing: 2px; margin-bottom: 8px; text-shadow: 0 0 10px rgba(168, 85, 247, 0.4); }
.holo-t2 { color: var(--text); font-size: 13px; font-weight: 600; margin-bottom: 6px; }
.holo-t3 { color: var(--dim); font-size: 11px; }

/* Heatmap */
.hmap { background:var(--surface); box-shadow:var(--shadow); border:1px solid var(--border);
  border-radius:var(--r); padding:20px; margin-bottom:20px; }
.hmap img { width:100%; border-radius:16px; border:1px solid var(--border); }
/* URL row */
.urow { display:flex; gap:10px; margin-bottom:20px; }
.urlinput { flex:1; min-width:0; padding:12px 18px;
  background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.1);
  border-radius:14px; color:#fff; font-size:13px;
  outline:none; font-family:inherit; transition:all .3s ease;
  backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); }
.urlinput:hover { background:rgba(255,255,255,0.06); border-color:rgba(168,85,247,0.4); }
.urlinput:focus { border-color:var(--accent); background:rgba(255,255,255,0.08); box-shadow:0 0 15px rgba(168,85,247,0.2); }
.urlinput option { background:#1a1926; color:#fff; }
.sbtn { padding:12px 24px; background:var(--grad); border:none;
  border-radius:14px; color:#fff; font-size:13px; font-weight:800;
  cursor:pointer; white-space:nowrap; transition:all .3s ease; font-family:inherit;
  box-shadow:0 4px 14px rgba(168, 85, 247, 0.4); }

/* Custom Upload Button Style */
.up-btn-style {
  color: var(--text);
  padding: 8px 12px;
  display: flex;
  justify-content: center;
  align-items: center;
  background: rgba(168, 85, 247, 0.1);
  border-radius: 12px;
  transition: 0.2s cubic-bezier(0.4, 0, 0.2, 1);
  border: 1px solid var(--border);
  cursor: pointer;
}
.up-btn-style:hover {
  border-color: var(--accent);
  background: var(--surface2);
  box-shadow: 0 6px var(--accent);
  transform: translateY(-6px);
}
.up-btn-style:active {
  transform: translateY(2px);
  box-shadow: none;
}
.up-btn-style svg { transition: transform 0.3s; }
.up-btn-style:hover svg { transform: scale(1.1); fill: #fff; }

.sbtn:hover { transform:translateY(-2px); box-shadow:0 6px 20px rgba(168, 85, 247, 0.6); } .sbtn:active { transform:translateY(0); } .sbtn:disabled { opacity:.5; cursor:not-allowed; transform:none; }
/* Ghost button */
.gbtn { width:100%; padding:12px; background:var(--surface2);
  border:1px solid var(--border); border-radius:14px; color:#fff; font-weight:700;
  font-size:13px; cursor:pointer; transition:all .3s ease; font-family:inherit; }
.gbtn:hover { background:var(--border); transform:translateY(-1px); }
/* History */
.hitem { display:flex; align-items:center; gap:16px; padding:18px; margin-bottom:12px;
  background:var(--surface); border:1px solid var(--border); border-radius:18px; transition:all 0.3s ease; }
.hitem:hover { transform: scale(1.02); background: var(--surface2); }
.hverdict { font-size:24px; flex-shrink:0; }
.hinfo { flex:1; overflow:hidden; }
.hmeta { font-size:13px; color:#fff; font-weight:700; margin-bottom:4px; }
.hsrc  { font-size:11px; color:var(--dim); white-space:nowrap;
  overflow:hidden; text-overflow:ellipsis; }
/* Settings */
.srow { display:flex; justify-content:space-between; align-items:center;
  padding:20px; margin-bottom:12px; border:1px solid var(--border); background:var(--surface); border-radius:18px; }
.slabel { font-size:14px; font-weight:700; color:#fff; } .sdesc { font-size:11px; color:var(--dim); margin-top:4px; }
.toggle { width:48px; height:26px; background:var(--surface2); border-radius:20px;
  border:1px solid var(--border); cursor:pointer; position:relative; transition:all .3s;
  flex-shrink:0; }
.toggle.on { background:var(--grad); border-color:transparent; }
.toggle::after { content:''; position:absolute; top:3px; left:4px;
  width:18px; height:18px; background:#fff; border-radius:50%; transition:transform .3s cubic-bezier(0.68, -0.55, 0.27, 1.55); box-shadow:0 2px 4px rgba(0,0,0,0.2); }
.toggle.on::after { transform:translateX(22px); }
/* Status bar */
.status { display:flex; align-items:center; gap:10px; font-size:11px; color:var(--dim); font-weight:700;
  padding:14px 28px; background:var(--bg); border-top:1px solid var(--border); flex-shrink:0; }
.sdot { width:10px; height:10px; border-radius:50%; background:var(--dim); flex-shrink:0; }
.sdot.online { background:var(--real); box-shadow:0 0 12px var(--real); } .sdot.offline { background:var(--fake); box-shadow:0 0 12px var(--fake); }

/* ── Loading Screen (Injected Version) ────────────────────────────────── */
.lscr {
  position: absolute; top: 0; left: 0; width: 100%; height: 100%;
  background: radial-gradient(circle at center, #1a1a22 0%, #0f0f13 100%);
  display: flex; align-items: center; justify-content: center;
  z-index: 9999; transition: opacity 0.8s cubic-bezier(0.4, 0, 0.2, 1), visibility 0.8s;
}
.lscr.hid { opacity: 0; visibility: hidden; }
.lcnt { text-align: center; animation: fin 1s ease-out; }
.llogo { font-size: 64px; margin-bottom: 20px; filter: drop-shadow(0 0 20px rgba(99,102,241, 0.4)); animation: flt 3s ease-in-out infinite; }
.ltit { font-size: 24px; font-weight: 800; margin-bottom: 30px; background: linear-gradient(135deg, #fff 0%, #7a7a9a 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; letter-spacing: -0.5px; }
.lstat { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 15px; color: #7a7a9a; font-size: 13px; margin-bottom: 20px; }

/* Custom CSS Loader */
.loader {
  width: 50px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--accent);
  -webkit-mask: radial-gradient(circle closest-side at 50% 40%,#0000 94%, #000);
  transform-origin: 50% 40%;
  animation: l25 1s infinite linear;
  margin: 20px auto;
  filter: drop-shadow(0 0 10px rgba(168, 85, 247, 0.4));
}
@keyframes l25 { 100% {transform: rotate(1turn)} }

.lprog-c { width: 200px; height: 4px; background: #22222d; border-radius: 10px; margin: 0 auto; overflow: hidden; border: 1px solid #2e2e3e; }
.lprog-b { height: 100%; width: 0%; background: linear-gradient(90deg, #6366f1, #818cf8); border-radius: 10px; box-shadow: 0 0 10px #6366f1; transition: width 0.1s linear; }
@keyframes fin { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
@keyframes flt { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
/* Quota Alert */
.quota-alert { background: linear-gradient(135deg, rgba(239, 68, 68, 0.15) 0%, rgba(245, 158, 11, 0.15) 100%); border: 1px solid rgba(239, 68, 68, 0.4); border-radius: 12px; padding: 16px; margin-bottom: 20px; text-align: center; box-shadow: 0 4px 20px rgba(239, 68, 68, 0.2); animation: fin 0.5s ease-out; }
.quota-title { color: #ef4444; font-weight: 800; font-size: 14px; margin-bottom: 6px; display: flex; align-items: center; justify-content: center; gap: 8px; }
.quota-desc { color: var(--dim); font-size: 12px; line-height: 1.4; margin-bottom: 12px; }
.quota-time { display: inline-block; background: rgba(0,0,0,0.3); padding: 4px 10px; border-radius: 6px; color: #fca5a5; font-family: monospace; font-weight: bold; margin-bottom: 12px; }
.quota-upgrade-btn { width: 100%; padding: 10px; background: #ef4444; color: #fff; border: none; border-radius: 8px; font-weight: 700; cursor: pointer; transition: all 0.3s; }
.quota-upgrade-btn:hover { background: #dc2626; box-shadow: 0 0 15px rgba(239,68,68,0.4); }
/* Pricing Modal */
.modal-overlay { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(15, 15, 19, 0.85); backdrop-filter: blur(8px); z-index: 10000; display: flex; align-items: center; justify-content: center; opacity: 0; visibility: hidden; transition: opacity 0.3s, visibility 0.3s; }
.modal-overlay.active { opacity: 1; visibility: visible; }
.modal-container { background: var(--surface); border: 1px solid var(--border); box-shadow: 0 20px 40px rgba(0,0,0,0.5); border-radius: 20px; width: 90%; max-width: 400px; padding: 24px; position: relative; transform: translateY(20px); transition: transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275); }
.modal-overlay.active .modal-container { transform: translateY(0); }
.modal-close { position: absolute; top: 14px; right: 14px; background: transparent; border: none; color: var(--dim); font-size: 24px; line-height: 1; cursor: pointer; transition: color 0.2s; }
.modal-close:hover { color: white; }
.modal-header { text-align: center; margin-bottom: 24px; }
.modal-header h2 { font-size: 20px; font-weight: 800; margin-bottom: 6px; color: #fff; }
.modal-header p { font-size: 12px; color: var(--dim); }
.pricing-cards { display: flex; flex-direction: column; gap: 16px; }
.pricing-card { background: var(--surface2); border: 1px solid var(--border); border-radius: 16px; padding: 16px; position: relative; transition: border-color 0.3s, transform 0.2s; }
.pricing-card:hover { border-color: rgba(255,255,255,0.2); }
.pro-card { border-color: var(--accent); background: linear-gradient(135deg, var(--surface2) 0%, rgba(168,85,247,0.1) 100%); }
.pro-card:hover { transform: scale(1.02); border-color: #ec4899; }
.pro-badge { position: absolute; top: -10px; right: 16px; background: var(--grad); padding: 4px 10px; border-radius: 12px; font-size: 10px; font-weight: 800; text-transform: uppercase; color: white; }
.pricing-card h3 { font-size: 15px; font-weight: 700; margin-bottom: 4px; }
.price { font-size: 24px; font-weight: 900; margin-bottom: 12px; color: #fff; }
.price span { font-size: 12px; font-weight: 500; color: var(--dim); }
.pricing-features { list-style: none; font-size: 12px; color: var(--dim); margin-bottom: 16px; }
.pricing-features li { margin-bottom: 6px; }
.pricing-status { text-align: center; font-size: 12px; font-weight: 700; padding: 8px; border-radius: 8px; background: rgba(255,255,255,0.05); color: var(--dim); }
.upgrade-btn { width: 100%; padding: 12px; border: none; border-radius: 10px; background: var(--grad); color: white; font-weight: 800; font-size: 13px; cursor: pointer; transition: all 0.3s; }
.upgrade-btn:hover { box-shadow: 0 4px 15px rgba(168, 85, 247, 0.4); }

/* Biometric Scanner */
.dfd-biometric-scanner { display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 40px 20px; background: rgba(168, 85, 247, 0.05); border: 1px solid rgba(168, 85, 247, 0.2); border-radius: 16px; margin-bottom: 20px; box-shadow: inset 0 0 20px rgba(0,0,0,0.5); }
.dfd-scanner-target { position: relative; width: 80px; height: 80px; border: 2px solid rgba(168, 85, 247, 0.3); margin-bottom: 20px; background: linear-gradient(rgba(168, 85, 247, 0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(168, 85, 247, 0.1) 1px, transparent 1px); background-size: 10px 10px; overflow: hidden; }
.dfd-scanner-laser-line { position: absolute; top: 0; left: 0; width: 100%; height: 2px; background: #a855f7; box-shadow: 0 0 10px 3px rgba(168, 85, 247, 0.8); animation: laser-scan 1.5s infinite alternate ease-in-out; }
@keyframes laser-scan { 0% { top: 0%; opacity: 0.5; } 50% { opacity: 1; } 100% { top: calc(100% - 2px); opacity: 0.5; } }
.dfd-scanner-text { font-family: monospace; color: #fff; font-size: 13px; font-weight: bold; letter-spacing: 1px; margin-bottom: 8px; text-shadow: 0 0 8px rgba(168, 85, 247, 0.8); }
.dfd-typing-text { border-right: 2px solid #a855f7; white-space: nowrap; overflow: hidden; display: inline-block; animation: type-text 2s steps(30, end) infinite, blink-cursor 0.75s step-end infinite; }
@keyframes type-text { 0%, 20% { max-width: 0; } 80%, 100% { max-width: 100%; } }
@keyframes blink-cursor { 0%, 100% { border-color: transparent; } 50% { border-color: #a855f7; } }
.dfd-scanner-logs { font-family: monospace; color: var(--dim); font-size: 10px; text-align: center; line-height: 1.4; opacity: 0.8; animation: log-flicker 3s infinite; }
@keyframes log-flicker { 0%, 19%, 21%, 23%, 25%, 54%, 56%, 100% { opacity: 0.8; } 20%, 24%, 55% { opacity: 0.2; } }

/* Dashboard Stats Row */
.dash-stats { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-bottom:16px; }
.stat-card { background:var(--surface2); border:1px solid var(--border); border-radius:12px; padding:14px 16px; text-align:center; }
.stat-val { font-size:22px; font-weight:900; color:var(--accent); font-family:monospace; }
.stat-val.fake { color:var(--fake); }
.stat-val.real { color:var(--real); }
.stat-lbl { font-size:10px; color:var(--dim); margin-top:4px; text-transform:uppercase; letter-spacing:1px; }

/* Charts Row */
.charts-row { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:16px; }
.chart-card { background:var(--surface2); border:1px solid var(--border); border-radius:12px; padding:14px; }
.chart-title { font-size:11px; font-weight:800; color:var(--dim); text-transform:uppercase; letter-spacing:1.5px; margin-bottom:12px; display:flex; align-items:center; gap:6px; }
canvas.radar-canvas { width:100%; height:180px; display:block; }
canvas.bar-canvas { width:100%; height:180px; display:block; }

/* Detector Grid */
.det-grid-title { font-size:13px; font-weight:800; color:#fff; margin-bottom:12px; display:flex; align-items:center; gap:8px; }
.det-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:16px; }
.det-card { background:var(--surface2); border:1px solid var(--border); border-radius:10px; padding:12px; transition:border-color 0.2s; }
.det-card:hover { border-color:rgba(168,85,247,0.4); }
.det-card.fake-card { border-color:rgba(239,68,68,0.3); }
.det-card.real-card { border-color:rgba(34,197,94,0.2); }
.det-card.na-card { opacity:0.5; }
.det-header { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }
.det-name { font-size:11px; font-weight:700; color:#fff; }
.det-badge { font-size:10px; font-weight:800; padding:2px 8px; border-radius:20px; }
.det-badge.fake { background:rgba(239,68,68,0.2); color:#ef4444; border:1px solid rgba(239,68,68,0.4); }
.det-badge.real { background:rgba(34,197,94,0.2); color:#22c55e; border:1px solid rgba(34,197,94,0.4); }
.det-badge.na { background:rgba(163,163,181,0.1); color:var(--dim); border:1px solid var(--border); }
.det-bar-track { height:4px; background:rgba(255,255,255,0.08); border-radius:4px; margin-bottom:6px; overflow:hidden; }
.det-bar-fill { height:100%; border-radius:4px; transition:width 0.8s cubic-bezier(0.34,1.56,0.64,1); }
.det-bar-fill.fake { background:linear-gradient(90deg,#ef4444,#dc2626); }
.det-bar-fill.real { background:linear-gradient(90deg,#22c55e,#16a34a); }
.det-bar-fill.na { background:var(--border); }
.det-detail { font-size:10px; color:var(--dim); line-height:1.3; }
`;

  /* ── HTML template ──────────────────────────────────────────────────────── */
  const HTML = `
<div class="dfd-wrap">
  <!-- ── Loading Screen Overlay ── -->
  <div class="lscr" id="dfd-lscr">
    <div class="lcnt">
      <div class="llogo" id="dfd-limg-wrap"></div>
      <div class="ltit">Conan</div>
      <div class="lstat">
        <div class="loader"></div>
        <span>Initializing security protocols...</span>
      </div>
      <div class="lprog-c"><div class="lprog-b" id="dfd-lprog"></div></div>
    </div>
  </div>

  <div class="hdr">
    <div class="hdr-title"><img id="dyn-hdr-logo" style="width:28px; height:28px; border-radius:6px; object-fit:cover;" alt="logo"> Conan</div>
    <div style="display: flex; gap: 8px; align-items: center;">
      <button class="dfd-header-upgrade" id="nav-pricing-btn">💎 Upgrade</button>
      <span class="ver">v1.0</span>
    </div>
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
        <input type="file" id="file-in" accept="image/*,video/*" style="display:none">
        <button class="up-btn-style" id="up-btn" title="Upload local image or video">
          <svg viewBox="0 0 256 256" height="20" width="24" xmlns="http://www.w3.org/2000/svg">
            <path d="M74.34 85.66a8 8 0 0 1 11.32-11.32L120 108.69V24a8 8 0 0 1 16 0v84.69l34.34-34.35a8 8 0 0 1 11.32 11.32l-48 48a8 8 0 0 1-11.32 0ZM240 136v64a16 16 0 0 1-16 16H32a16 16 0 0 1-16-16v-64a16 16 0 0 1 16-16h52.4a4 4 0 0 1 2.83 1.17L111 145a24 24 0 0 0 34 0l23.8-23.8a4 4 0 0 1 2.8-1.2H224a16 16 0 0 1 16 16m-40 32a12 12 0 1 0-12 12a12 12 0 0 0 12-12" fill="currentColor"></path>
          </svg>
        </button>
        <button class="sbtn" id="scan-btn">Scan</button>
      </div>
      <div id="result-area">
        <div class="empty holo-dz" id="drop-zone">
          <div class="holo-laser"></div>
          <svg class="holo-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M5 3v4M3 5h4M21 5h-4M19 3v4M5 21v-4M3 19h4M21 19h-4M19 21v-4" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="12" cy="12" r="3" stroke="currentColor"/>
            <path d="M12 5v2M12 17v2M5 12H7M17 12h2" stroke="currentColor"/>
          </svg>
          <div class="holo-t1">FORENSIC UPLOAD BAY</div>
          <div class="holo-t2">Drag & Drop image or video here to initiate analysis</div>
          <div class="holo-t3">or click to browse local files</div>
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
      <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border); text-align: center;">
        <button id="visit-website-btn" style="background: transparent; border: 1px solid var(--border); padding: 8px 16px; border-radius: 8px; cursor: pointer; color: var(--dim); font-size: 13px; font-weight: 700; transition: all 0.2s;" onmouseover="this.style.color='#fff'; this.style.borderColor='#a855f7';" onmouseout="this.style.color='var(--dim)'; this.style.borderColor='var(--border)';">
          🌐 Visit Official Website
        </button>
      </div>
    </div>
  </div>
  <div class="status">
    <div class="sdot" id="sdot"></div>
    <span id="stxt">Checking API…</span>
  </div>

  <!-- ── Pricing Modal Overlay ── -->
  <div id="pricing-modal" class="modal-overlay">
    <div class="modal-container">
      <button class="modal-close" id="modal-close-btn">&times;</button>
      <div class="modal-header">
        <h2>Upgrade Gemini API</h2>
        <p>Unlock uninterrupted SynthID deepfake detection.</p>
      </div>
      <div class="pricing-cards">
        <!-- Free Tier -->
        <div class="pricing-card">
          <h3>Free Tier</h3>
          <div class="price">$0 <span>/ month</span></div>
          <ul class="pricing-features">
            <li>✔️ Up to 1,500 requests per day</li>
            <li>✔️ Basic rate limits (15 RPM)</li>
            <li>❌ API may pause on high load</li>
            <li>❌ No priority support</li>
          </ul>
          <div class="pricing-status status-active">Current Plan</div>
        </div>
        <!-- Pro Tier Option -->
        <div class="pricing-card pro-card">
          <div class="pro-badge">Recommended</div>
          <h3>Pay-As-You-Go</h3>
          <div class="price">Tokens <span>/ usage</span></div>
          <ul class="pricing-features">
            <li>✔️ <strong>Unlimited</strong> requests per day</li>
            <li>✔️ High rate limits (1000 RPM)</li>
            <li>✔️ Consistent SynthID detection</li>
            <li>✔️ Priority execution</li>
          </ul>
          <button class="upgrade-btn" id="external-upgrade-btn">Upgrade Now</button>
        </div>
      </div>
    </div>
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

  /* ── Inject Logo Image ─────────────────────────────────────────────── */
  const logoWrap = shadow.getElementById("dfd-limg-wrap");
  if (logoWrap) {
    const img = document.createElement("img");
    img.src = chrome.runtime.getURL("icons/logo.png");
    img.style.width = "100px";
    img.style.height = "100px";
    img.style.objectFit = "cover";
    img.style.borderRadius = "20px";
    img.style.boxShadow = "0 10px 30px rgba(168, 85, 247, 0.5)";
    img.style.display = "block";
    img.style.margin = "0 auto";
    logoWrap.appendChild(img);
  }
  
  const hdrLogo = shadow.getElementById("dyn-hdr-logo");
  if(hdrLogo) {
      hdrLogo.src = chrome.runtime.getURL("icons/logo.png");
  }

  /* ── Loading Logic (runs once on first open) ────────────────────────── */
  let hasLoaded = false;
  function startLoading() {
    if (hasLoaded) return;
    hasLoaded = true;
    const lscr = shadow.getElementById("dfd-lscr");
    const lbar = shadow.getElementById("dfd-lprog");
    const dur = 5000, start = Date.now();
    const up = () => {
      const el = Date.now() - start;
      const pct = Math.min((el / dur) * 100, 100);
      if (lbar) lbar.style.width = pct + "%";
      if (el < dur) requestAnimationFrame(up);
      else {
        lscr?.classList.add("hid");
        setTimeout(() => lscr?.remove(), 800);
      }
    };
    requestAnimationFrame(up);
  }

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
  tb.setAttribute("aria-label", "Toggle Conan");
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
    startLoading(); // Trigger loading screen when first opened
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

  /* ── Scan Logic ─────────────────────────────────────────────────────────── */
  $("scan-btn").addEventListener("click", () => {
    const u = $("url-in").value.trim();
    if (u) doScan(u);
  });
  $("url-in").addEventListener("keydown", (e) => { if (e.key === "Enter") $("scan-btn").click(); });

  /* ── Upload Logic ───────────────────────────────────────────────────────── */
  const fileIn = $("file-in");
  $("up-btn").addEventListener("click", () => fileIn.click());
  $("drop-zone")?.addEventListener("click", () => fileIn.click());

  fileIn.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) doScanFile(file);
  });

  // Drag & Drop
  const dz = $("drop-zone");
  dz?.addEventListener("dragover", (e) => { e.preventDefault(); dz.style.background = "rgba(99,102,241,0.05)"; dz.style.borderColor = "var(--accent)"; });
  dz?.addEventListener("dragleave", () => { dz.style.background = ""; dz.style.borderColor = "transparent"; });
  dz?.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.style.background = ""; dz.style.borderColor = "transparent";
    const file = e.dataTransfer.files[0];
    if (file && (file.type.startsWith("image/") || file.type.startsWith("video/"))) doScanFile(file);
  });

  async function doScan(url) {
    $("url-in").value = url;
    
    // Patterns for direct video file URLs (downloadable)
    const directVideoPatterns = [/\.mp4(\?|$)/i, /\.webm(\?|$)/i, /\.mov(\?|$)/i, /\.mkv(\?|$)/i, /\.avi(\?|$)/i];
    // Patterns for streaming platforms (will be downloaded by backend using yt-dlp)
    const streamingPatterns = [/youtube\.com/i, /youtu\.be/i, /vimeo\.com/i, /fb\.watch/i, /tiktok\.com/i, /instagram\.com/i, /twitter\.com/i, /x\.com/i];

    const isDirectVideo = directVideoPatterns.some(p => p.test(url));
    const isStreamingUrl = streamingPatterns.some(p => p.test(url));
    const isVideo = isDirectVideo || isStreamingUrl; // Both types are now supported

    const scanBtn = $("scan-btn");
    if (isVideo) scanBtn.textContent = "🎥 Scan";
    else scanBtn.textContent = "Scan";

    showSpin(url);
    try {
      const fd = new FormData();
      fd.append("url", url);
      await sendToApi(fd, url, isVideo);
    } catch (e) { showError(e.message); }
  }

  async function doScanFile(file) {
    $("url-in").value = file.name;
    const isVideo = file.type.startsWith("video/");
    let previewUrl = "";
    if (isVideo) {
      previewUrl = chrome.runtime.getURL("icons/video-icon.png");
    } else {
      previewUrl = URL.createObjectURL(file);
    }
    showSpin(previewUrl);
    try {
      const fd = new FormData();
      fd.append("file", file);
      await sendToApi(fd, isVideo ? "Local Video" : "Local Image", isVideo);
    } catch (e) { showError(e.message); }
  }

  async function sendToApi(fd, src, isVideo = false) {
    fd.append("fast_mode", "false");
    fd.append("include_heatmap", String(showHeatmaps));
    const modeSelect = $("analysis-mode");
    fd.append("analysis_mode", modeSelect ? modeSelect.value : "ai");

    const endpoint = isVideo ? "/detect/video" : "/detect/image";
    const r = await fetch(`${API_BASE}${endpoint}`, { method: "POST", body: fd });
    if (!r.ok) { 
      const e = await r.json().catch(() => ({ detail: r.statusText })); 
      throw new Error(e.detail || r.statusText); 
    }
    const res = await r.json();
    renderResult(res, src, isVideo);
    saveHistory({ src, verdict: res.verdict, confidence_pct: res.confidence_pct });
  }

  function showSpin(imgSrc = null) {
    let bgStyle = '';
    if (imgSrc) {
        bgStyle = `background: url('${imgSrc}') center/cover no-repeat, linear-gradient(rgba(168, 85, 247, 0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(168, 85, 247, 0.1) 1px, transparent 1px); background-blend-mode: color-dodge, normal, normal;`;
    }
    $("result-area").innerHTML = `
      <div class="dfd-biometric-scanner">
        <div class="dfd-scanner-target" style="${bgStyle}">
          <div class="dfd-scanner-laser-line"></div>
        </div>
        <div class="dfd-scanner-text">
          <span class="dfd-typing-text">EXTRACTING FORENSIC ARTIFACTS...</span>
        </div>
        <div class="dfd-scanner-logs">
          [CHECKSUM: VALIDATING]<br>
          [RUNNING ENSEMBLE NETWORKS]
        </div>
      </div>`;
  }

  function showError(msg) {
    $("result-area").innerHTML = `<div class="empty"><div class="eicon">❌</div><strong>Error</strong><br><span style="font-size:11px">${msg}</span></div>`;
  }

  /* ── Render result ──────────────────────────────────────────────────────── */
  function renderResult(res, src, isVideo = false) {
    const {
      verdict, confidence_pct, model_breakdown, heatmap_base64,
      face_detected, processing_ms, tier_used, warning,
      blink_analysis, landmark_analysis, texture_analysis, optical_flow_analysis,
      rppg_analysis, synthid_detected, frequency_analysis, noise_floor_analysis,
      lsda_score, exif_analysis, frames_analyzed, face_detected_ratio
    } = res;

    const isFake = verdict === "FAKE";
    const isUncertain = verdict === "UNCERTAIN";
    const verdictColor = isFake ? "fake" : (isUncertain ? "warn" : "real");
    const verdictIcon = isFake ? "🔴" : (isUncertain ? "🟠" : "🟢");

    // ── Build detector list ──────────────────────────────────────────────
    const detectors = [];

    if (isVideo) {
      if (lsda_score != null) {
        detectors.push({ name: "LSDA EfficientNet-B4", score: lsda_score, detail: `Fake prob: ${lsda_score.toFixed(3)}` });
      }
      if (blink_analysis) {
        const s = blink_analysis.verdict === "FAKE" ? 0.9 : 0.1;
        detectors.push({ name: "Eye Blink Pattern", score: s, detail: blink_analysis.details || "" });
      }
      if (landmark_analysis) {
        const s = 1.0 - (landmark_analysis.stability_score || 0.5);
        detectors.push({ name: "Landmark Stability", score: s, detail: `Stability: ${(landmark_analysis.stability_score * 100).toFixed(0)}%` });
      }
      if (texture_analysis) {
        const s = texture_analysis.verdict === "FAKE" ? 0.85 : 0.2;
        detectors.push({ name: "Skin Texture", score: s, detail: texture_analysis.details || "" });
      }
      if (optical_flow_analysis) {
        const s = optical_flow_analysis.verdict === "FAKE" ? 0.95 : 0.1;
        detectors.push({ name: "Motion Coherence", score: s, detail: optical_flow_analysis.details || "" });
      }
      if (rppg_analysis) {
        if (rppg_analysis.available) {
          detectors.push({ name: "rPPG Biological Signal", score: rppg_analysis.score, detail: rppg_analysis.details || "" });
        } else {
          detectors.push({ name: "rPPG Biological Signal", score: null, detail: "N/A for short videos" });
        }
      }
    } else {
      if (model_breakdown) {
        detectors.push({ name: "LSDA EfficientNet-B4", score: model_breakdown.lsda_efficientnet_b4, detail: `Fake prob: ${model_breakdown.lsda_efficientnet_b4.toFixed(3)}` });
        if (model_breakdown.effort_vit_base > 0)
          detectors.push({ name: "Vision Transformer (ViT)", score: model_breakdown.effort_vit_base, detail: `Fake prob: ${model_breakdown.effort_vit_base.toFixed(3)}` });
        if (model_breakdown.genconvit_vae > 0)
          detectors.push({ name: "GenConViT-VAE", score: model_breakdown.genconvit_vae, detail: `Fake prob: ${model_breakdown.genconvit_vae.toFixed(3)}` });
      } else if (lsda_score != null) {
        detectors.push({ name: "LSDA EfficientNet-B4", score: lsda_score, detail: `Fake prob: ${lsda_score.toFixed(3)}` });
      }
      detectors.push({ name: "Eye Blink Analysis", score: null, detail: "N/A for images" });
    }

    // Common detectors
    if (frequency_analysis) {
      if (frequency_analysis.available) {
        detectors.push({ name: "Frequency Analysis (FFT)", score: frequency_analysis.score, detail: frequency_analysis.details || "" });
      } else {
        detectors.push({ name: "Frequency Analysis (FFT)", score: null, detail: "Unavailable" });
      }
    }
    if (noise_floor_analysis) {
      if (noise_floor_analysis.available) {
        detectors.push({ name: "Noise Floor Analysis", score: noise_floor_analysis.score, detail: noise_floor_analysis.details || "" });
      } else {
        detectors.push({ name: "Noise Floor Analysis", score: null, detail: "Unavailable" });
      }
    }
    const synthScore = synthid_detected === true ? 0.97 : synthid_detected === false ? 0.03 : null;
    detectors.push({
      name: "SynthID Watermark",
      score: synthScore,
      detail: synthid_detected === true ? "Google AI watermark detected" : synthid_detected === false ? "No SynthID watermark" : "Not checked"
    });

    // EXIF / Metadata
    if (exif_analysis && exif_analysis.available) {
      detectors.push({
        name: "Metadata / EXIF",
        score: exif_analysis.score,
        detail: exif_analysis.flags || "Click to view metadata",
        exifData: exif_analysis.metadata,
        clickable: true,
      });
    } else {
      detectors.push({ name: "Metadata / EXIF", score: null, detail: "Not available" });
    }

    const activeDetectors = detectors.filter(d => d.score != null).length;
    const totalDetectors = detectors.length;

    // ── Warning HTML ─────────────────────────────────────────────────────
    let warningHtml = "";
    if (warning) {
      if (warning.includes("QUOTA_EXHAUSTED")) {
        const timeUntilReset = getTimeUntilReset();
        const cleanWarning = warning.replace("QUOTA_EXHAUSTED", "").trim();
        warningHtml = `<div class="quota-alert">
          <div class="quota-title">⚠️ SynthID API Expired</div>
          <div class="quota-desc">Daily Gemini limit reached. Detection continues without SynthID.</div>
          <div class="quota-time">Resets in ${timeUntilReset}</div>
          <button class="quota-upgrade-btn" id="show-pricing-btn">View Upgrade Options</button>
        </div>`;
      } else {
        warningHtml = `<div style="font-size:11px;color:var(--warn);margin-bottom:10px;padding:8px 12px;background:rgba(245,158,11,.1);border-radius:8px;">⚠️ ${warning}</div>`;
      }
    }

    // ── Stats row ────────────────────────────────────────────────────────
    const fakePct = confidence_pct.toFixed(1);
    const realPct = (100 - confidence_pct).toFixed(1);
    const displayPct = isFake ? fakePct : realPct;
    const confLabel = isFake ? "Fake Probability" : "Real Probability";
    const timeS = (processing_ms / 1000).toFixed(2) + "s";

    const statsHtml = `
    <div class="dash-stats">
      <div class="stat-card">
        <div class="stat-val ${verdictColor}">${displayPct}%</div>
        <div class="stat-lbl">${confLabel}</div>
      </div>
      <div class="stat-card">
        <div class="stat-val">${verdictIcon} ${verdict}</div>
        <div class="stat-lbl">Verdict</div>
      </div>
      <div class="stat-card">
        <div class="stat-val">${activeDetectors}/${totalDetectors}</div>
        <div class="stat-lbl">Detectors Run</div>
      </div>
      <div class="stat-card">
        <div class="stat-val">${timeS}</div>
        <div class="stat-lbl">Analysis Time</div>
      </div>
    </div>`;

    // ── Detector cards ───────────────────────────────────────────────────
    const detCardsHtml = detectors.map(d => {
      if (d.score === null) {
        return `<div class="det-card na-card">
          <div class="det-header">
            <span class="det-name">${d.name}</span>
            <span class="det-badge na">N/A</span>
          </div>
          <div class="det-bar-track"><div class="det-bar-fill na" style="width:0%"></div></div>
          <div class="det-detail">${d.detail}</div>
        </div>`;
      }
      const pct = Math.round(d.score * 100);
      const cls = pct >= 60 ? "fake" : "real";
      const label = pct >= 60 ? `FAKE ${pct}%` : `REAL ${100 - pct}%`;
      const clickAttr = d.clickable ? `data-exif="${encodeURIComponent(JSON.stringify(d.exifData || {}))}" style="cursor:pointer;"` : "";
      const clickHint = d.clickable ? `<span style="font-size:9px;color:var(--accent);margin-left:4px;">🔍 Click for details</span>` : "";
      return `<div class="det-card ${cls}-card${d.clickable ? " exif-card" : ""}" ${clickAttr}>
        <div class="det-header">
          <span class="det-name">${d.name}${clickHint}</span>
          <span class="det-badge ${cls}">${label}</span>
        </div>
        <div class="det-bar-track"><div class="det-bar-fill ${cls}" style="width:${pct}%"></div></div>
        <div class="det-detail">${d.detail}</div>
      </div>`;
    }).join("");

    // ── Heatmap ──────────────────────────────────────────────────────────
    let heatmapHtml = "";
    if (!isVideo && showHeatmaps) {
      heatmapHtml = heatmap_base64
        ? `<div class="chart-card" style="margin-bottom:16px;"><div class="chart-title">🔥 GradCAM — Where the AI looked</div><img src="data:image/png;base64,${heatmap_base64}" style="width:100%;border-radius:8px;" alt="heatmap"></div>`
        : `<div class="chart-card" style="margin-bottom:16px;"><div class="chart-title">🔥 GradCAM Heatmap</div><button class="gbtn" id="load-hm" data-src="${src}">Load Heatmap (re-scan)</button></div>`;
    }

    // ── Meta info ─────────────────────────────────────────────────────────
    const metaStr = isVideo
      ? `🎥 ${frames_analyzed || 0} frames · 👤 ${Math.round((face_detected_ratio || 0) * 100)}% face coverage · ${processing_ms.toFixed(0)}ms`
      : `${face_detected ? "✅ Face detected" : "⚠️ No face"} · Tier ${tier_used} · ${processing_ms.toFixed(0)}ms`;

    // ── Assemble full HTML ────────────────────────────────────────────────
    $("result-area").innerHTML = `
      ${warningHtml}
      ${statsHtml}
      <div class="charts-row">
        <div class="chart-card">
          <div class="chart-title">📡 Forensic Radar</div>
          <canvas class="radar-canvas" id="radar-chart" width="220" height="180"></canvas>
        </div>
        <div class="chart-card">
          <div class="chart-title">📊 Score Breakdown</div>
          <canvas class="bar-canvas" id="bar-chart" width="220" height="180"></canvas>
        </div>
      </div>
      <div class="det-grid-title">🔬 Detector Breakdown</div>
      <div class="det-grid">${detCardsHtml}</div>
      ${heatmapHtml}
      <div style="font-size:10px;color:var(--dim);text-align:center;margin-bottom:8px">${metaStr}</div>
      <button class="gbtn" id="share-btn" data-res="${encodeURIComponent(JSON.stringify(res))}" data-src="${src}">📤 Copy Report</button>
    `;

    // ── Draw charts ───────────────────────────────────────────────────────
    const activeD = detectors.filter(d => d.score != null);
    if (activeD.length >= 3) {
      requestAnimationFrame(() => drawRadar("radar-chart", activeD));
    }
    requestAnimationFrame(() => drawBarChart("bar-chart", activeD));

    // ── Re-attach events ──────────────────────────────────────────────────
    $("load-hm")?.addEventListener("click", (e) => doScan(e.target.dataset.src));
    $("show-pricing-btn")?.addEventListener("click", () => {
      $("pricing-modal")?.classList.add("active");
    });
    $("share-btn")?.addEventListener("click", (e) => {
      const r2 = JSON.parse(decodeURIComponent(e.target.dataset.res));
      const lines = [
        "🕵️ Conan Forensic Report", "═══════════════════════════",
        `Verdict:    ${r2.verdict}`,
        `Confidence: ${r2.confidence_pct.toFixed(1)}%`,
        `Detectors:  ${activeDetectors}/${totalDetectors} ran`,
        `Time:       ${timeS}`,
        "", `Source: ${e.target.dataset.src}`,
        `Scanned: ${new Date().toLocaleString()}`
      ];
      navigator.clipboard.writeText(lines.join("\n")).then(() => {
        e.target.textContent = "✅ Copied!";
        setTimeout(() => { e.target.textContent = "📤 Copy Report"; }, 2000);
      });
    });

    // ── EXIF card click → show metadata modal ─────────────────────────────
    shadow.querySelectorAll(".exif-card").forEach(card => {
      card.addEventListener("click", () => {
        try {
          const data = JSON.parse(decodeURIComponent(card.dataset.exif || "{}"));
          showExifModal(data);
        } catch (_) {}
      });
    });
  }

  function drawRadar(canvasId, detectors) {
    const canvas = shadow.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.offsetWidth || 220;
    const H = canvas.offsetHeight || 180;
    canvas.width = W;
    canvas.height = H;

    const cx = W / 2, cy = H / 2;
    const R = Math.min(cx, cy) - 28;
    const N = detectors.length;
    const angles = detectors.map((_, i) => (i / N) * Math.PI * 2 - Math.PI / 2);

    ctx.clearRect(0, 0, W, H);

    // Grid rings
    [0.25, 0.5, 0.75, 1.0].forEach(r => {
      ctx.beginPath();
      angles.forEach((a, i) => {
        const x = cx + Math.cos(a) * R * r;
        const y = cy + Math.sin(a) * R * r;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.strokeStyle = "rgba(168,85,247,0.15)";
      ctx.lineWidth = 1;
      ctx.stroke();
    });

    // Axes
    angles.forEach(a => {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.strokeStyle = "rgba(168,85,247,0.2)";
      ctx.lineWidth = 1;
      ctx.stroke();
    });

    // Data polygon
    ctx.beginPath();
    detectors.forEach((d, i) => {
      const r = d.score * R;
      const x = cx + Math.cos(angles[i]) * r;
      const y = cy + Math.sin(angles[i]) * r;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = "rgba(239,68,68,0.15)";
    ctx.fill();
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Data points
    detectors.forEach((d, i) => {
      const r = d.score * R;
      const x = cx + Math.cos(angles[i]) * r;
      const y = cy + Math.sin(angles[i]) * r;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = d.score >= 0.6 ? "#ef4444" : "#22c55e";
      ctx.fill();
    });

    // Labels
    ctx.font = "9px Inter, sans-serif";
    ctx.fillStyle = "rgba(163,163,181,0.9)";
    ctx.textAlign = "center";
    detectors.forEach((d, i) => {
      const labelR = R + 16;
      const x = cx + Math.cos(angles[i]) * labelR;
      const y = cy + Math.sin(angles[i]) * labelR + 3;
      const short = d.name.split(" ").slice(0, 2).join(" ");
      ctx.fillText(short, x, y);
    });
  }

  function drawBarChart(canvasId, detectors) {
    const canvas = shadow.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.offsetWidth || 220;
    const H = canvas.offsetHeight || 180;
    canvas.width = W;
    canvas.height = H;

    ctx.clearRect(0, 0, W, H);

    const barH = 14;
    const gap = 4;
    const labelW = 90;
    const maxBarW = W - labelW - 40;
    const startY = 8;

    detectors.forEach((d, i) => {
      const y = startY + i * (barH + gap);
      const pct = Math.round(d.score * 100);
      const barW = d.score * maxBarW;
      const color = d.score >= 0.6 ? "#ef4444" : "#22c55e";

      ctx.font = "9px Inter, sans-serif";
      ctx.fillStyle = "rgba(200,200,220,0.85)";
      ctx.textAlign = "right";
      const short = d.name.length > 16 ? d.name.slice(0, 14) + "…" : d.name;
      ctx.fillText(short, labelW - 4, y + barH - 3);

      ctx.fillStyle = "rgba(255,255,255,0.05)";
      ctx.beginPath();
      ctx.roundRect(labelW, y, maxBarW, barH, 3);
      ctx.fill();

      ctx.fillStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.roundRect(labelW, y, barW, barH, 3);
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.font = "bold 9px Inter, sans-serif";
      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      ctx.fillText(`${pct}`, labelW + barW + 4, y + barH - 3);
    });
  }

  function bar(name, prob) {
    const pct = Math.round(prob * 100);
    const cls = pct >= 60 ? "high" : pct >= 40 ? "mid" : "low";
    return `<div class="mrow"><div class="mhdr"><span class="mname">${name}</span><span class="mprob">${pct}% fake</span></div>
      <div class="btrack"><div class="bfill ${cls}" style="width:${pct}%"></div></div></div>`;
  }

  function showExifModal(data) {
    // Remove existing modal if any
    shadow.getElementById("exif-modal")?.remove();

    const rows = Object.entries(data).map(([k, v]) =>
      `<tr><td style="color:var(--dim);padding:5px 8px;font-size:11px;white-space:nowrap;border-bottom:1px solid rgba(168,85,247,0.1);">${k}</td>
       <td style="color:#fff;padding:5px 8px;font-size:11px;word-break:break-all;border-bottom:1px solid rgba(168,85,247,0.1);">${String(v)}</td></tr>`
    ).join("");

    const modal = document.createElement("div");
    modal.id = "exif-modal";
    modal.style.cssText = `position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.75);backdrop-filter:blur(6px);z-index:99999;display:flex;align-items:center;justify-content:center;`;
    modal.innerHTML = `
      <div style="background:#1e152e;border:1px solid rgba(168,85,247,0.3);border-radius:16px;width:90%;max-width:420px;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 40px rgba(0,0,0,0.6);">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid rgba(168,85,247,0.2);">
          <span style="font-weight:800;font-size:14px;color:#fff;">🗂️ Metadata / EXIF Details</span>
          <button id="exif-close" style="background:transparent;border:none;color:#a3a3b5;font-size:20px;cursor:pointer;line-height:1;">&times;</button>
        </div>
        <div style="overflow-y:auto;padding:8px 4px;flex:1;">
          ${rows.length > 0
            ? `<table style="width:100%;border-collapse:collapse;">${rows}</table>`
            : `<div style="text-align:center;padding:24px;color:var(--dim);font-size:12px;">No metadata fields found</div>`
          }
        </div>
      </div>`;

    shadow.appendChild(modal);
    shadow.getElementById("exif-close").addEventListener("click", () => modal.remove());
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.remove(); });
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

  console.log("[Conan] Sidebar ready (Shadow DOM)");

  /* ── Extra Logic (Pricing Modal & Reset Time) ────────────────────────────── */
  function getTimeUntilReset() {
      const now = new Date();
      const formatter = new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Los_Angeles',
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric',
          hour12: false
      });
      const parts = formatter.format(now).split(':');
      const ptHour = parseInt(parts[0], 10);
      const ptMinute = parseInt(parts[1], 10);
      let hoursLeft = 23 - (ptHour === 24 ? 0 : ptHour);
      let minutesLeft = 59 - ptMinute;
      return `${hoursLeft}h ${minutesLeft}m`;
  }
  
  $("nav-pricing-btn")?.addEventListener("click", () => {
      $("pricing-modal")?.classList.add("active");
  });
  $("modal-close-btn")?.addEventListener("click", () => {
      $("pricing-modal")?.classList.remove("active");
  });
  $("external-upgrade-btn")?.addEventListener("click", () => {
      window.open("https://aistudio.google.com/app/billing", "_blank");
  });
  
  $("visit-website-btn")?.addEventListener("click", () => {
      const url = "file:///D:/deepfake/landing_page/index.html";
      try {
          chrome.runtime.sendMessage({ action: "OPEN_URL", url: url });
      } catch (e) {
          window.open(url, "_blank");
      }
  });
  
  // show-pricing-btn is handled inside renderResult directly

})();
