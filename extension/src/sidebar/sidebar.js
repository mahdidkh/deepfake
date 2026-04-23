/**
 * sidebar.js — Logic for the Conan sidebar panel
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
    if (file && (file.type.startsWith("image/") || file.type.startsWith("video/"))) scanFile(file);
});

async function scanUrl(url) {
    document.getElementById("dfd-url-input").value = url;
    
    // Patterns for direct video file URLs (downloadable)
    const directVideoPatterns = [/\.mp4(\?|$)/i, /\.webm(\?|$)/i, /\.mov(\?|$)/i, /\.mkv(\?|$)/i, /\.avi(\?|$)/i];
    // Patterns for streaming platforms (will be downloaded by backend using yt-dlp)
    const streamingPatterns = [/youtube\.com/i, /youtu\.be/i, /vimeo\.com/i, /fb\.watch/i, /tiktok\.com/i, /instagram\.com/i, /twitter\.com/i, /x\.com/i];

    const isDirectVideo = directVideoPatterns.some(p => p.test(url));
    const isStreamingUrl = streamingPatterns.some(p => p.test(url));
    const isVideo = isDirectVideo || isStreamingUrl; // Both types are now supported

    const scanBtn = document.getElementById("dfd-scan-btn");
    if (isVideo) scanBtn.textContent = "🎥 Scan";
    else scanBtn.textContent = "Scan";
    
    showSpinner(url);
    try {
        const formData = new FormData();
        formData.append("url", url);
        await sendRequest(formData, url, isVideo);
    } catch (e) {
        showError(e.message);
    }
}

async function scanFile(file) {
    document.getElementById("dfd-url-input").value = file.name;
    const isVideo = file.type.startsWith("video/");
    let previewUrl = "";
    if (isVideo) {
        // For video, we don't easily get a thumbnail without extra logic, 
        // but we can use a generic video icon or just the filename background.
        previewUrl = "../../icons/video-icon.png"; // Placeholder if exists
    } else {
        previewUrl = URL.createObjectURL(file);
    }
    
    showSpinner(previewUrl);
    try {
        const formData = new FormData();
        formData.append("file", file);
        await sendRequest(formData, isVideo ? "Local Video" : "Local Image", isVideo);
    } catch (e) {
        showError(e.message);
    }
}

async function sendRequest(formData, source, isVideo = false) {
    formData.append("fast_mode", "false");
    formData.append("include_heatmap", String(showHeatmaps));
    
    const modeSelect = document.getElementById("dfd-analysis-mode");
    const mode = modeSelect ? modeSelect.value : "ai";
    formData.append("analysis_mode", mode);

    const endpoint = isVideo ? "/detect/video" : "/detect/image";
    const resp = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        body: formData,
    });

    if (!resp.ok) {
        const err = await resp.json().catch(() => ({ detail: resp.statusText }));
        throw new Error(err.detail || resp.statusText);
    }

    const result = await resp.json();
    renderResult(result, source, isVideo);
    appendHistory({ src: source, verdict: result.verdict, confidence_pct: result.confidence_pct });
}

// ── Render full result ─────────────────────────────────────────────────────
function renderResult(result, src, isVideo = false) {
    const area = document.getElementById("dfd-result-area");
    const {
        verdict, confidence_pct, model_breakdown, heatmap_base64,
        face_detected, processing_ms, tier_used, warning,
        blink_analysis, landmark_analysis, texture_analysis, optical_flow_analysis,
        rppg_analysis, synthid_detected, frequency_analysis, noise_floor_analysis,
        lsda_score, exif_analysis, frames_analyzed, face_detected_ratio
    } = result;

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
            warningHtml = `<div class="dfd-quota-alert">
                <div class="dfd-quota-title">⚠️ SynthID API Expired</div>
                <div class="dfd-quota-desc">Daily Gemini limit reached. Detection continues without SynthID.</div>
                <div class="dfd-quota-time">Resets in ${timeUntilReset}</div>
                <button class="dfd-quota-upgrade-btn" id="dfd-show-pricing-btn">View Upgrade Options</button>
            </div>`;
        } else {
            warningHtml = `<div style="font-size:11px;color:var(--dfd-uncertain,#f59e0b);margin-bottom:10px;padding:8px 12px;background:rgba(245,158,11,.1);border-radius:8px;">⚠️ ${warning}</div>`;
        }
    }

    // ── Stats row ────────────────────────────────────────────────────────
    const fakePct = confidence_pct.toFixed(1);
    const realPct = (100 - confidence_pct).toFixed(1);
    const displayPct = isFake ? fakePct : realPct;
    const confLabel = isFake ? "Fake Probability" : "Real Probability";
    const timeS = (processing_ms / 1000).toFixed(2) + "s";

    const statsHtml = `
    <div class="dfd-dash-stats">
        <div class="dfd-stat-card">
            <div class="dfd-stat-val ${verdictColor}">${displayPct}%</div>
            <div class="dfd-stat-lbl">${confLabel}</div>
        </div>
        <div class="dfd-stat-card">
            <div class="dfd-stat-val">${verdictIcon} ${verdict}</div>
            <div class="dfd-stat-lbl">Verdict</div>
        </div>
        <div class="dfd-stat-card">
            <div class="dfd-stat-val">${activeDetectors}/${totalDetectors}</div>
            <div class="dfd-stat-lbl">Detectors Run</div>
        </div>
        <div class="dfd-stat-card">
            <div class="dfd-stat-val">${timeS}</div>
            <div class="dfd-stat-lbl">Analysis Time</div>
        </div>
    </div>`;

    // ── Detector cards ───────────────────────────────────────────────────
    const detCardsHtml = detectors.map(d => {
        if (d.score === null) {
            return `<div class="dfd-det-card dfd-na-card">
                <div class="dfd-det-header">
                    <span class="dfd-det-name">${d.name}</span>
                    <span class="dfd-det-badge dfd-na">N/A</span>
                </div>
                <div class="dfd-det-bar-track"><div class="dfd-det-bar-fill dfd-na" style="width:0%"></div></div>
                <div class="dfd-det-detail">${d.detail}</div>
            </div>`;
        }
        const pct = Math.round(d.score * 100);
        const cls = pct >= 60 ? "fake" : "real";
        const label = pct >= 60 ? `FAKE ${pct}%` : `REAL ${100 - pct}%`;
        const clickAttr = d.clickable ? `data-exif="${encodeURIComponent(JSON.stringify(d.exifData || {}))}" style="cursor:pointer;"` : "";
        const clickHint = d.clickable ? `<span style="font-size:9px;color:var(--dfd-accent);margin-left:4px;">🔍 Click for details</span>` : "";
        return `<div class="dfd-det-card dfd-${cls}-card${d.clickable ? " dfd-exif-card" : ""}" ${clickAttr}>
            <div class="dfd-det-header">
                <span class="dfd-det-name">${d.name}${clickHint}</span>
                <span class="dfd-det-badge dfd-${cls}">${label}</span>
            </div>
            <div class="dfd-det-bar-track"><div class="dfd-det-bar-fill dfd-${cls}" style="width:${pct}%"></div></div>
            <div class="dfd-det-detail">${d.detail}</div>
        </div>`;
    }).join("");

    // ── Heatmap ──────────────────────────────────────────────────────────
    let heatmapHtml = "";
    if (!isVideo && showHeatmaps) {
        heatmapHtml = heatmap_base64
            ? `<div class="dfd-chart-card" style="margin-bottom:16px;"><div class="dfd-chart-title">🔥 GradCAM — Where the AI looked</div><img src="data:image/png;base64,${heatmap_base64}" style="width:100%;border-radius:8px;" alt="heatmap"></div>`
            : `<div class="dfd-chart-card" style="margin-bottom:16px;"><div class="dfd-chart-title">🔥 GradCAM Heatmap</div><button class="dfd-heatmap-btn" id="dfd-load-heatmap-btn" data-src="${src}">Load Heatmap (re-scan)</button></div>`;
    }

    // ── Meta info ─────────────────────────────────────────────────────────
    const metaStr = isVideo
        ? `🎥 ${frames_analyzed || 0} frames · 👤 ${Math.round((face_detected_ratio || 0) * 100)}% face coverage · ${processing_ms.toFixed(0)}ms`
        : `${face_detected ? "✅ Face detected" : "⚠️ No face"} · Tier ${tier_used} · ${processing_ms.toFixed(0)}ms`;

    area.innerHTML = `
        ${warningHtml}
        ${statsHtml}
        <div class="dfd-charts-row">
            <div class="dfd-chart-card">
                <div class="dfd-chart-title">📡 Forensic Radar</div>
                <canvas id="dfd-radar-chart" width="220" height="180" style="width:100%;height:180px;display:block;"></canvas>
            </div>
            <div class="dfd-chart-card">
                <div class="dfd-chart-title">📊 Score Breakdown</div>
                <canvas id="dfd-bar-chart" width="220" height="180" style="width:100%;height:180px;display:block;"></canvas>
            </div>
        </div>
        <div class="dfd-det-grid-title">🔬 Detector Breakdown</div>
        <div class="dfd-det-grid">${detCardsHtml}</div>
        ${heatmapHtml}
        <div style="font-size:10px;color:var(--dfd-text-dim);text-align:center;margin-bottom:8px">${metaStr}</div>
        <button class="dfd-heatmap-btn" style="margin-top:10px;" id="dfd-share-btn"
                data-result="${encodeURIComponent(JSON.stringify(result))}" data-src="${src}">
            📤 Copy Report
        </button>
    `;

    // ── Draw charts ───────────────────────────────────────────────────────
    const activeD = detectors.filter(d => d.score != null);
    if (activeD.length >= 3) {
        requestAnimationFrame(() => drawRadarSidebar("dfd-radar-chart", activeD));
    }
    requestAnimationFrame(() => drawBarChartSidebar("dfd-bar-chart", activeD));

    // ── Re-attach events ──────────────────────────────────────────────────
    document.getElementById("dfd-load-heatmap-btn")?.addEventListener("click", (e) => {
        scanUrl(e.target.dataset.src);
    });

    document.getElementById("dfd-show-pricing-btn")?.addEventListener("click", () => {
        document.getElementById("dfd-pricing-modal").classList.add("active");
    });

    document.getElementById("dfd-share-btn")?.addEventListener("click", (e) => {
        const res = JSON.parse(decodeURIComponent(e.target.dataset.result));
        const lines = [
            "🕵️ Conan Forensic Report", "═══════════════════════════",
            `Verdict:    ${res.verdict}`,
            `Confidence: ${res.confidence_pct.toFixed(1)}%`,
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
    document.querySelectorAll(".dfd-exif-card").forEach(card => {
        card.addEventListener("click", () => {
            try {
                const data = JSON.parse(decodeURIComponent(card.dataset.exif || "{}"));
                showExifModalSidebar(data);
            } catch (_) {}
        });
    });
}

function showExifModalSidebar(data) {
    document.getElementById("dfd-exif-modal")?.remove();

    const rows = Object.entries(data).map(([k, v]) =>
        `<tr><td style="color:var(--dfd-text-dim);padding:5px 8px;font-size:11px;white-space:nowrap;border-bottom:1px solid rgba(168,85,247,0.1);">${k}</td>
         <td style="color:#fff;padding:5px 8px;font-size:11px;word-break:break-all;border-bottom:1px solid rgba(168,85,247,0.1);">${String(v)}</td></tr>`
    ).join("");

    const modal = document.createElement("div");
    modal.id = "dfd-exif-modal";
    modal.style.cssText = `position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.75);backdrop-filter:blur(6px);z-index:99999;display:flex;align-items:center;justify-content:center;`;
    modal.innerHTML = `
        <div style="background:#1e152e;border:1px solid rgba(168,85,247,0.3);border-radius:16px;width:90%;max-width:420px;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 40px rgba(0,0,0,0.6);">
            <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid rgba(168,85,247,0.2);">
                <span style="font-weight:800;font-size:14px;color:#fff;">🗂️ Metadata / EXIF Details</span>
                <button id="dfd-exif-close" style="background:transparent;border:none;color:#a3a3b5;font-size:20px;cursor:pointer;line-height:1;">&times;</button>
            </div>
            <div style="overflow-y:auto;padding:8px 4px;flex:1;">
                ${rows.length > 0
                    ? `<table style="width:100%;border-collapse:collapse;">${rows}</table>`
                    : `<div style="text-align:center;padding:24px;color:var(--dfd-text-dim);font-size:12px;">No metadata fields found</div>`
                }
            </div>
        </div>`;

    document.body.appendChild(modal);
    document.getElementById("dfd-exif-close").addEventListener("click", () => modal.remove());
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.remove(); });
}

function drawRadarSidebar(canvasId, detectors) {
    const canvas = document.getElementById(canvasId);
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

    angles.forEach(a => {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.strokeStyle = "rgba(168,85,247,0.2)";
        ctx.lineWidth = 1;
        ctx.stroke();
    });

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

    detectors.forEach((d, i) => {
        const r = d.score * R;
        const x = cx + Math.cos(angles[i]) * r;
        const y = cy + Math.sin(angles[i]) * r;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fillStyle = d.score >= 0.6 ? "#ef4444" : "#22c55e";
        ctx.fill();
    });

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

function drawBarChartSidebar(canvasId, detectors) {
    const canvas = document.getElementById(canvasId);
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
        "🕵️ Conan Report",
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
function showSpinner(imgSrc = null) {
    let bgStyle = '';
    if (imgSrc) {
        bgStyle = `background: url('${imgSrc}') center/cover no-repeat, linear-gradient(rgba(168, 85, 247, 0.1) 1px, transparent 1px), linear-gradient(90deg, rgba(168, 85, 247, 0.1) 1px, transparent 1px); background-blend-mode: color-dodge, normal, normal;`;
    }
    document.getElementById("dfd-result-area").innerHTML = `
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
