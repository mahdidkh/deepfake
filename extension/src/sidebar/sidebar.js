/**
 * sidebar.js — Logic for the DeepFake Detector sidebar panel
 * ─────────────────────────────────────────────────────────────────────────────
 * Handles: tab navigation, URL scanning, rendering results,
 *          history, settings, health check.
 * Detection / API logic is preserved exactly from popup.js.
 * ─────────────────────────────────────────────────────────────────────────────
 */

let API_BASE = "http://localhost:7860";
let showHeatmaps = true;
let autoScan = true;
let autoUpgrade = true;

// ── Loading Screen Logic ───────────────────────────────────────────────────
(function initLoadingScreen() {
    const loadingScreen = document.getElementById("dfd-loading-screen");
    const progressBar = document.getElementById("dfd-loading-progress");
    const startTime = Date.now();
    const duration = 5000; // 5 seconds

    const updateProgress = () => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min((elapsed / duration) * 100, 100);
        if (progressBar) progressBar.style.width = `${progress}%`;

        if (elapsed < duration) {
            requestAnimationFrame(updateProgress);
        } else {
            if (loadingScreen) loadingScreen.classList.add("hidden");
            // Optionally remove from DOM after transition
            setTimeout(() => loadingScreen?.remove(), 800);
        }
    };

    requestAnimationFrame(updateProgress);
})();

// ── Load settings from storage ─────────────────────────────────────────────
chrome.storage.sync.get(
    ["apiBase", "showHeatmaps", "autoScan", "autoUpgrade"],
    (data) => {
        if (data.apiBase !== undefined) API_BASE = data.apiBase;
        if (data.showHeatmaps !== undefined) showHeatmaps = data.showHeatmaps;
        if (data.autoScan !== undefined) autoScan = data.autoScan;
        if (data.autoUpgrade !== undefined) autoUpgrade = data.autoUpgrade;

        document.getElementById("dfd-api-input").value = API_BASE;
        setToggle("dfd-toggle-autoscan", autoScan);
        setToggle("dfd-toggle-heatmap", showHeatmaps);
        setToggle("dfd-toggle-upgrade", autoUpgrade);

        checkApiHealth();
    }
);

// ── Tab navigation ─────────────────────────────────────────────────────────
document.querySelectorAll(".dfd-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".dfd-tab-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".dfd-page").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("dfd-tab-" + btn.dataset.tab).classList.add("active");

        if (btn.dataset.tab === "history") loadHistory();
    });
});

// ── Check for pending detail request (from content script badge click) ─────
chrome.storage.local.get(["pendingDetail"], (data) => {
    if (data.pendingDetail) {
        const { src, lastResult, timestamp } = data.pendingDetail;
        if (Date.now() - timestamp < 5000) {
            chrome.storage.local.remove("pendingDetail");
            if (lastResult) {
                renderResult(lastResult, src);
            } else {
                scanUrl(src);
            }
        }
    }
});

// ── Manual URL scan ────────────────────────────────────────────────────────
document.getElementById("dfd-scan-btn").addEventListener("click", () => {
    const url = document.getElementById("dfd-url-input").value.trim();
    if (url) scanUrl(url);
});

document.getElementById("dfd-url-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("dfd-scan-btn").click();
});

// ── Upload Logic ─────────────────────────────────────────────────────────
const fileInput = document.getElementById("dfd-file-input");
document.getElementById("dfd-up-btn").addEventListener("click", () => fileInput.click());
document.getElementById("dfd-drop-zone")?.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) scanFile(file);
});

// Drag & Drop
const dropZone = document.getElementById("dfd-drop-zone");
dropZone?.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.style.background = "rgba(99,102,241,0.05)";
    dropZone.style.borderColor = "var(--dfd-accent)";
});
dropZone?.addEventListener("dragleave", () => {
    dropZone.style.background = "";
    dropZone.style.borderColor = "transparent";
});
dropZone?.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.style.background = "";
    dropZone.style.borderColor = "transparent";
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith("image/")) scanFile(file);
});

async function scanUrl(url) {
    document.getElementById("dfd-url-input").value = url;
    showSpinner();
    try {
        const formData = new FormData();
        formData.append("url", url);
        await sendRequest(formData, url);
    } catch (e) {
        showError(e.message);
    }
}

async function scanFile(file) {
    document.getElementById("dfd-url-input").value = file.name;
    showSpinner();
    try {
        const formData = new FormData();
        formData.append("file", file);
        await sendRequest(formData, "Local Image");
    } catch (e) {
        showError(e.message);
    }
}

async function sendRequest(formData, source) {
    formData.append("fast_mode", "false");
    formData.append("include_heatmap", String(showHeatmaps));
    
    const modeSelect = document.getElementById("dfd-analysis-mode");
    const mode = modeSelect ? modeSelect.value : "ai";
    formData.append("analysis_mode", mode);

    const resp = await fetch(`${API_BASE}/detect/image`, {
        method: "POST",
        body: formData,
    });

    if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: resp.statusText }));
        throw new Error(err.detail || resp.statusText);
    }

    const result = await resp.json();
    renderResult(result, source);
    appendHistory({ src: source, verdict: result.verdict, confidence_pct: result.confidence_pct });
}

// ── Render full result ─────────────────────────────────────────────────────
function renderResult(result, src) {
    const area = document.getElementById("dfd-result-area");
    const {
        verdict, confidence_pct, model_breakdown, heatmap_base64,
        face_detected, processing_ms, tier_used, warning
    } = result;

    const verdictClass = verdict.toLowerCase();
    const verdictIcon = verdict === "FAKE" ? "🔴" : verdict === "REAL" ? "🟢" : "🟠";
    const conf = verdict === "REAL"
        ? `${(100 - confidence_pct).toFixed(1)}% real`
        : `${confidence_pct.toFixed(1)}% fake`;

    // ── Model breakdown ──
    let breakdownHtml = "";
    if (model_breakdown) {
        breakdownHtml = `
      <div class="dfd-breakdown-section">
        <div class="dfd-breakdown-title">Model Breakdown (Ensemble)</div>
        ${modelBar("LSDA (EfficientNet-B4)", model_breakdown.lsda_efficientnet_b4)}
        ${modelBar("Effort (ViT-Base, ICML'25)", model_breakdown.effort_vit_base)}
        ${modelBar("GenConViT VAE", model_breakdown.genconvit_vae)}
      </div>`;
    }

    // ── Heatmap ──
    let heatmapHtml = "";
    if (showHeatmaps) {
        if (heatmap_base64) {
            heatmapHtml = `
        <div class="dfd-heatmap-container">
          <div class="dfd-breakdown-title">GradCAM — Where the AI looked</div>
          <img src="data:image/png;base64,${heatmap_base64}"
               style="width:100%;border-radius:6px;" alt="Heatmap">
        </div>`;
        } else {
            heatmapHtml = `
        <div class="dfd-heatmap-container">
          <div class="dfd-breakdown-title">GradCAM Heatmap</div>
          <button class="dfd-heatmap-btn" id="dfd-load-heatmap-btn" data-src="${src}">
            🔥 Load Heatmap (re-scan with heatmap)
          </button>
        </div>`;
        }
    }

    const metaInfo = [
        tier_used === 3 ? "🔬 Analyse Scientifique" : (face_detected ? "✅ Face detected" : "⚠️ No face (full image used)"),
        `Tier ${tier_used} (${tier_used === 1 ? "fast" : tier_used === 3 ? "exif" : "ensemble"})`,
        `${processing_ms.toFixed(0)}ms`,
    ].join("  ·  ");

    // Handle warning display
    let warningHtml = "";
    if (warning) {
        if (warning.includes("QUOTA_EXHAUSTED")) {
            const timeUntilReset = getTimeUntilReset();
            // Remove the QUOTA_EXHAUSTED string from original warning to not repeat it
            const cleanWarning = warning.replace("QUOTA_EXHAUSTED", "").trim();
            warningHtml = `
            <div class="dfd-quota-alert">
                <div class="dfd-quota-title">⚠️ SynthID API Expired</div>
                <div class="dfd-quota-desc">You've hit the Gemini free-tier daily limit. Deepfake detection is continuing without Google SynthID checks.</div>
                <div class="dfd-quota-time">Back in ${timeUntilReset}</div>
                <button class="dfd-quota-upgrade-btn" id="dfd-show-pricing-btn">View Upgrade Options</button>
            </div>
            ${cleanWarning ? `<div style="font-size:12px;color:var(--dfd-uncertain, #f59e0b);margin-bottom:10px;padding:10px;background:rgba(245,158,11,0.1);border-radius:6px;white-space:pre-wrap;line-height:1.4;">⚠️ ${cleanWarning}</div>` : ""}`;
        } else {
            warningHtml = `<div style="font-size:12px;color:var(--dfd-uncertain, #f59e0b);margin-bottom:10px;padding:10px;background:rgba(245,158,11,0.1);border-radius:6px;white-space:pre-wrap;line-height:1.4;">⚠️ ${warning}</div>`;
        }
    }

    area.innerHTML = `
    <div class="dfd-verdict-card ${verdictClass}">
      <div class="dfd-verdict-icon">${verdictIcon}</div>
      <div class="dfd-verdict-text">${verdict}</div>
      <div class="dfd-verdict-conf">${conf}</div>
    </div>
    ${warningHtml}
    ${breakdownHtml}
    ${heatmapHtml}
    <div style="font-size:10px;color:var(--dfd-text-dim);text-align:center;margin-top:8px;">${metaInfo}</div>
    <button class="dfd-heatmap-btn" style="margin-top:10px;" id="dfd-share-btn"
            data-result="${encodeURIComponent(JSON.stringify(result))}" data-src="${src}">
      📤 Copy Report
    </button>
  `;

    // Re-attach event handlers
    document.getElementById("dfd-load-heatmap-btn")?.addEventListener("click", (e) => {
        scanUrl(e.target.dataset.src);
    });

    document.getElementById("dfd-share-btn")?.addEventListener("click", (e) => {
        const res = JSON.parse(decodeURIComponent(e.target.dataset.result));
        const text = formatShareReport(res, e.target.dataset.src);
        navigator.clipboard.writeText(text).then(() => {
            e.target.textContent = "✅ Copied!";
            setTimeout(() => { e.target.textContent = "📤 Copy Report"; }, 2000);
        });
    });

    document.getElementById("dfd-show-pricing-btn")?.addEventListener("click", () => {
        document.getElementById("dfd-pricing-modal").classList.add("active");
    });
}

function getTimeUntilReset() {
    const now = new Date();
    // Google APIs reset at midnight Pacific Time (PT). We compute PT easily by using en-US and America/Los_Angeles timezone
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        hour12: false
    });
    // Formatter outputs "HH:MM:SS"
    const parts = formatter.format(now).split(':');
    const ptHour = parseInt(parts[0], 10);
    const ptMinute = parseInt(parts[1], 10);
    
    // PT midnight is when ptHour reaches 24 (or 00)
    let hoursLeft = 23 - (ptHour === 24 ? 0 : ptHour);
    let minutesLeft = 59 - ptMinute;
    
    return `${hoursLeft}h ${minutesLeft}m`;
}

function modelBar(name, prob) {
    const pct = Math.round(prob * 100);
    const cls = pct >= 60 ? "high" : pct >= 40 ? "mid" : "low";
    return `
    <div class="dfd-model-row">
      <div class="dfd-model-row-header">
        <span class="dfd-model-name">${name}</span>
        <span class="dfd-model-prob">${pct}% fake</span>
      </div>
      <div class="dfd-bar-track">
        <div class="dfd-bar-fill ${cls}" style="width:${pct}%"></div>
      </div>
    </div>`;
}

function formatShareReport(result, src) {
    const lines = [
        "🕵️ DeepFake Detector Report",
        "─────────────────────────",
        `Verdict:    ${result.verdict}`,
        `Confidence: ${result.confidence_pct.toFixed(1)}%`,
        `Face found: ${result.face_detected ? "Yes" : "No"}`,
        `Model tier: ${result.tier_used === 1 ? "Fast (LSDA)" : "Full Ensemble"}`,
    ];
    if (result.model_breakdown) {
        lines.push("",
            "Model Breakdown:",
            `  LSDA (EfficientNet-B4): ${(result.model_breakdown.lsda_efficientnet_b4 * 100).toFixed(1)}%`,
            `  Effort (ViT-Base):      ${(result.model_breakdown.effort_vit_base * 100).toFixed(1)}%`,
            `  GenConViT VAE:          ${(result.model_breakdown.genconvit_vae * 100).toFixed(1)}%`,
        );
    }
    lines.push("", `Source: ${src}`, `Scanned: ${new Date().toLocaleString()}`);
    return lines.join("\n");
}

// ── History ────────────────────────────────────────────────────────────────
function appendHistory(entry) {
    chrome.storage.local.get(["scanHistory"], (data) => {
        const h = data.scanHistory || [];
        h.unshift({ ...entry, timestamp: Date.now() });
        chrome.storage.local.set({ scanHistory: h.slice(0, 200) });
    });
}

function loadHistory() {
    const list = document.getElementById("dfd-history-list");
    chrome.storage.local.get(["scanHistory"], (data) => {
        const history = data.scanHistory || [];
        if (history.length === 0) {
            list.innerHTML = `<div class="dfd-empty-state"><div class="dfd-empty-icon">📭</div>No scans yet.</div>`;
            return;
        }
        list.innerHTML = history.slice(0, 50).map((item) => {
            const icon = item.verdict === "FAKE" ? "🔴" : item.verdict === "REAL" ? "🟢" : "🟠";
            const time = new Date(item.timestamp).toLocaleTimeString();
            const shortSrc = item.src.length > 60 ? item.src.slice(0, 57) + "…" : item.src;
            const conf = item.confidence_pct ? ` · ${item.confidence_pct.toFixed(0)}%` : "";
            return `
        <div class="dfd-history-item">
          <div class="dfd-history-verdict">${icon}</div>
          <div class="dfd-history-info">
            <div class="dfd-history-meta">${item.verdict}${conf} · ${time}</div>
            <div class="dfd-history-src">${shortSrc}</div>
          </div>
        </div>`;
        }).join("");
    });
}

// ── Settings ───────────────────────────────────────────────────────────────
function setToggle(id, state) {
    const el = document.getElementById(id);
    if (!el) return;
    if (state) el.classList.add("on");
    else el.classList.remove("on");
}

["dfd-toggle-autoscan", "dfd-toggle-heatmap", "dfd-toggle-upgrade"].forEach((id) => {
    document.getElementById(id).addEventListener("click", (e) => {
        e.target.classList.toggle("on");
        const val = e.target.classList.contains("on");
        const keyMap = {
            "dfd-toggle-autoscan": "autoScan",
            "dfd-toggle-heatmap": "showHeatmaps",
            "dfd-toggle-upgrade": "autoUpgrade",
        };
        chrome.storage.sync.set({ [keyMap[id]]: val });
        if (id === "dfd-toggle-heatmap") showHeatmaps = val;
        if (id === "dfd-toggle-autoscan") autoScan = val;
        if (id === "dfd-toggle-upgrade") autoUpgrade = val;
    });
});

document.getElementById("dfd-save-api-btn").addEventListener("click", () => {
    const val = document.getElementById("dfd-api-input").value.trim();
    if (val) {
        API_BASE = val;
        chrome.storage.sync.set({ apiBase: val });
        checkApiHealth();
        const btn = document.getElementById("dfd-save-api-btn");
        btn.textContent = "✅";
        setTimeout(() => { btn.textContent = "Save"; }, 2000);
    }
});

// ── API Health Check ───────────────────────────────────────────────────────
async function checkApiHealth() {
    const dot = document.getElementById("dfd-status-dot");
    const txt = document.getElementById("dfd-status-text");
    try {
        const resp = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(5000) });
        if (resp.ok) {
            const data = await resp.json();
            dot.className = "dfd-status-dot online";
            txt.textContent = `API online · ${data.device?.toUpperCase() || "?"} · v${data.version || "?"}`;
        } else {
            throw new Error();
        }
    } catch {
        dot.className = "dfd-status-dot offline";
        txt.textContent = "API offline — check settings";
    }
}

// ── Helpers ────────────────────────────────────────────────────────────────
function showSpinner() {
    document.getElementById("dfd-result-area").innerHTML =
        `<div class="dfd-spinner"><br>Analyzing with ensemble…</div>`;
}

function showError(msg) {
    document.getElementById("dfd-result-area").innerHTML = `
    <div class="dfd-empty-state">
      <div class="dfd-empty-icon">❌</div>
      <strong>Error</strong><br><span style="font-size:11px">${msg}</span>
    </div>`;
}

// ── Resize handle (communicated from parent via postMessage) ───────────────
// The resize logic lives in the host page (injected by content.js).
// This script just listens for width updates coming from the host.
window.addEventListener("message", (e) => {
    // safety: accept only messages from parent frame
    if (e.source !== window.parent) return;
    if (e.data?.type === "DFD_RESIZE") {
        document.body.style.width = e.data.width + "px";
    }
});

// ── Modal logic ────────────────────────────────────────────────────────────
document.getElementById("dfd-nav-pricing-btn")?.addEventListener("click", () => {
    document.getElementById("dfd-pricing-modal").classList.add("active");
});
document.getElementById("dfd-modal-close-btn")?.addEventListener("click", () => {
    document.getElementById("dfd-pricing-modal")?.classList.remove("active");
});
document.getElementById("dfd-external-upgrade-btn")?.addEventListener("click", () => {
    window.open("https://aistudio.google.com/app/billing", "_blank");
});

document.getElementById("dfd-visit-website-btn")?.addEventListener("click", () => {
    const url = "file:///D:/deepfake/landing_page/index.html";
    try {
        if (chrome.runtime) {
            chrome.runtime.sendMessage({ action: "OPEN_URL", url: url });
        } else {
            window.open(url, "_blank");
        }
    } catch (e) {
        window.open(url, "_blank");
    }
});
