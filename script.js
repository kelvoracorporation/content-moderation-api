import { SlotManager, detectResources } from './model-loader.js';

const MODEL_NAME = 'KanariKanaru/nsfw-image-detection-384-onnx';

// ============================================================
// DOM Elements
// ============================================================
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const thresholdSlider = document.getElementById('threshold');
const thresholdVal = document.getElementById('threshold-val');
const loader = document.getElementById('loader');
const loaderText = document.getElementById('loader-text');
const progressBar = document.getElementById('progress-bar');
const progressFill = document.getElementById('progress-fill');
const queueStatus = document.getElementById('queue-status');
const previewContainer = document.getElementById('preview-container');
const resultsHeader = document.getElementById('results-header');
const resultsList = document.getElementById('results-list');
const resultCount = document.getElementById('result-count');
const downloadTxtBtn = document.getElementById('download-txt');
const downloadJsonBtn = document.getElementById('download-json');
const clearBtn = document.getElementById('clear-results');
const errorBox = document.getElementById('error-box');
const errorMessage = document.getElementById('error-message');
const retryModelBtn = document.getElementById('retry-model');
const clearModelBtn = document.getElementById('clear-model');
const modelStatus = document.getElementById('model-status');
const modelProgress = document.getElementById('model-progress');
const modelProgressFill = document.getElementById('model-progress-fill');
const slotCountInput = document.getElementById('slot-count');
const slotCountValue = document.getElementById('slot-count-value');
const ramPercentInput = document.getElementById('ram-percent');
const ramPercentValue = document.getElementById('ram-percent-value');
const webgpuPercentInput = document.getElementById('webgpu-percent');
const webgpuPercentValue = document.getElementById('webgpu-percent-value');
const slotGrid = document.getElementById('slot-grid');
const resourceMeta = document.getElementById('resource-meta');
const resetSlotsBtn = document.getElementById('reset-slots');

// ============================================================
// State
// ============================================================
const resourceInfo = detectResources();
const slotManager = new SlotManager({
    estimateMb: 500,
    webgpuEnabled: resourceInfo.webgpuSupported,
    webgpuPercent: 0
});
let modelLoadFailed = false;
let modelLoadPromise = null;
let fileQueue = [];         // Files waiting to be processed
let processingQueue = false; // Is the queue currently being processed?
let logEntries = loadHistory();

function loadHistory() {
    try {
        const saved = JSON.parse(localStorage.getItem('kelvora-result-history-v1') || '[]');
        return Array.isArray(saved) ? saved.slice(0, 200) : [];
    } catch {
        return [];
    }
}

function saveHistory() {
    localStorage.setItem('kelvora-result-history-v1', JSON.stringify(logEntries.slice(0, 200)));
}

// ============================================================
// Event Listeners
// ============================================================
thresholdSlider.addEventListener('input', (e) => {
    thresholdVal.textContent = `${e.target.value}%`;
    const percent = ((e.target.value - e.target.min) / (e.target.max - e.target.min)) * 100;
    e.target.style.background = `linear-gradient(90deg, var(--accent) ${percent}%, var(--border-color) ${percent}%)`;
});

dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('dragover');
});

dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) {
        enqueueFiles(Array.from(e.dataTransfer.files));
    }
});

fileInput.addEventListener('change', (e) => {
    if (e.target.files.length) {
        enqueueFiles(Array.from(e.target.files));
        fileInput.value = ''; // Reset so same files can be re-selected
    }
});

downloadTxtBtn.addEventListener('click', downloadTxtLog);
downloadJsonBtn.addEventListener('click', downloadJsonLog);
clearBtn.addEventListener('click', clearAllResults);
retryModelBtn.addEventListener('click', () => {
    modelLoadFailed = false;
    updateResultsHeader();
    loadModel();
});
clearModelBtn.addEventListener('click', async () => {
    if (!confirm('Delete the downloaded classification model cache from this browser?')) return;
    clearModelBtn.disabled = true;
    clearModelBtn.textContent = 'Deleting...';
    try {
        await slotManager.clearCache();
        modelLoadFailed = false;
        modelStatus.textContent = 'Model cache deleted. Reloading...';
        retryModelBtn.hidden = true;
        await loadModel();
    } catch (err) {
        modelStatus.textContent = `Could not clear cache: ${err.message}`;
    } finally {
        clearModelBtn.disabled = false;
        clearModelBtn.textContent = 'Delete model cache';
    }
});

function renderSlotGrid() {
    const summary = slotManager.getSummary();
    slotGrid.replaceChildren();
    const loadingProgress = summary.slots
        .map(slot => slot.loadProgress || 0)
        .filter(progress => progress > 0);
    if (loadingProgress.length) {
        const pct = Math.round(
            loadingProgress.reduce((total, progress) => total + progress, 0) /
            loadingProgress.length * 100
        );
        modelProgressFill.style.width = `${Math.max(4, pct)}%`;
    }
    summary.slots.forEach(slot => {
        const card = document.createElement('article');
        card.className = `slot-card slot-${slot.status}`;
        card.innerHTML = `
            <div class="slot-top">
                <strong>${slot.id}</strong>
                <span class="slot-status">${slot.status}</span>
            </div>
            <div class="slot-detail">
                <span>${slot.backend.toUpperCase()}</span>
                <span>${slot.busyCount ? 'Processing' : 'Available'}</span>
            </div>
            ${slot.error ? `<p class="slot-error">${escapeText(slot.error)}</p>` : ''}
        `;
        slotGrid.appendChild(card);
    });
    const memory = summary.resources.availableMemoryGb
        ? `${summary.resources.availableMemoryGb.toFixed(1)} GB signal`
        : 'No exact memory API';
    resourceMeta.textContent =
        `${memory} · ~${summary.estimateMb} MB estimate / slot · ` +
        `${summary.resources.isMobile ? 'Mobile-safe' : 'Desktop'} profile · ` +
        `${summary.resources.webgpuSupported ? 'WebGPU detected' : 'WebGPU unavailable'}`;
}

async function applySlotConfiguration(renderLoading = true) {
    if (renderLoading) {
        modelStatus.textContent = 'Rebuilding model slots...';
        modelProgress.setAttribute('aria-hidden', 'false');
    }
    const configuration = slotManager.configure({
        count: slotCountInput.value,
        ramPercent: ramPercentInput.value,
        webgpuPercent: webgpuPercentInput.value
    });
    renderSlotGrid();

    void configuration.then(() => {
        renderSlotGrid();
        modelStatus.textContent =
            slotManager.slots.some(slot => slot.status === 'idle')
                ? `${slotManager.slots.length} model slot(s) ready`
                : 'Some model slots need attention';
        modelProgress.setAttribute('aria-hidden', 'true');
    });
    if (!renderLoading) return;
    modelStatus.textContent =
        slotManager.slots.some(slot => slot.status === 'idle')
            ? `${slotManager.slots.length} model slot(s) ready`
            : 'Some model slots need attention';
    modelProgress.setAttribute('aria-hidden', 'true');
}

slotCountInput.addEventListener('input', () => {
    slotCountValue.textContent = slotCountInput.value;
});
slotCountInput.addEventListener('change', () => applySlotConfiguration());

ramPercentInput.addEventListener('input', () => {
    ramPercentValue.textContent = `${ramPercentInput.value}%`;
});
ramPercentInput.addEventListener('change', () => applySlotConfiguration());

webgpuPercentInput.addEventListener('input', () => {
    webgpuPercentValue.textContent = `${webgpuPercentInput.value}%`;
});
webgpuPercentInput.addEventListener('change', () => applySlotConfiguration());

resetSlotsBtn.addEventListener('click', async () => {
    slotCountInput.value = String(resourceInfo.conservativeSlots);
    slotCountValue.textContent = slotCountInput.value;
    ramPercentInput.value = '25';
    ramPercentValue.textContent = '25%';
    webgpuPercentInput.value = '0';
    webgpuPercentValue.textContent = '0%';
    await applySlotConfiguration();
});

window.addEventListener('memorypressure', () => {
    const shrinkTo = Math.min(slotManager.slots.length, resourceInfo.isMobile ? 1 : 2);
    slotCountInput.value = String(shrinkTo);
    slotCountValue.textContent = String(shrinkTo);
    applySlotConfiguration();
});

if (!resourceInfo.webgpuSupported) {
    webgpuPercentInput.disabled = true;
    webgpuPercentInput.value = '0';
    webgpuPercentValue.textContent = 'Unavailable';
}
slotCountInput.max = resourceInfo.isMobile ? '2' : '8';
slotCountInput.value = String(resourceInfo.conservativeSlots);
slotCountValue.textContent = slotCountInput.value;
renderSlotGrid();
setInterval(() => {
    if (slotManager.slots.some(slot =>
        slot.status === 'loading' || slot.status === 'busy'
    )) {
        renderSlotGrid();
    }
}, 400);

// ============================================================
// Queue Management
// ============================================================
function enqueueFiles(files) {
    const imageFiles = files.filter(f => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
        alert('No valid image files found.');
        return;
    }
    
    fileQueue.push(...imageFiles);
    console.log(`📥 Enqueued ${imageFiles.length} image(s). Queue size: ${fileQueue.length}`);
    
    if (!processingQueue) {
        processQueue();
    }
}

async function processQueue() {
    if (fileQueue.length === 0) {
        processingQueue = false;
        showLoader(false);
        return;
    }
    
    processingQueue = true;
    
    // Ensure model is loaded
    await loadModel();
    if (modelLoadFailed) {
        fileQueue = [];
        processingQueue = false;
        return;
    }
    
    const totalInBatch = fileQueue.length;
    let processed = 0;
    
    showLoader(true, 'Processing images...');
    progressBar.style.display = 'block';
    
    while (fileQueue.length > 0) {
        const batchSize = Math.max(1, slotManager.slots.filter(slot =>
            slot.status === 'idle' && slot.session
        ).length);
        const batch = fileQueue.splice(0, batchSize);

        await Promise.all(batch.map((file, batchIndex) => {
            processed++;
            const currentNum = processed;
            const total = processed + fileQueue.length;
            loaderText.textContent = `Analyzing ${batch.length} image${batch.length === 1 ? '' : 's'}...`;
            queueStatus.textContent = `Batch ${currentNum}–${currentNum + batch.length - 1} of ${total}`;
            progressFill.style.width = `${(currentNum / total) * 100}%`;
            return processSingleFile(file, currentNum, total);
        }));
        renderSlotGrid();
    }
    
    // Queue finished
    setTimeout(() => {
        showLoader(false);
        queueStatus.textContent = '';
    }, 500);
}

async function processSingleFile(file, currentNum, total) {
    const startTime = Date.now();
    const thumbnailURL = URL.createObjectURL(file);
    
    // Add placeholder to results list
    const placeholderId = `result-${Date.now()}-${Math.random()}`;
    addResultPlaceholder(file.name, thumbnailURL, placeholderId);
    
    try {
        const result = await slotManager.classify(thumbnailURL);
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
        const classScores = result.allScores;
        const nsfwScore = result.nsfwProbability;
        
        const threshold = parseInt(thresholdSlider.value) / 100;
        const isNsfw = nsfwScore >= threshold;
        
        // Build log entry
        const entry = {
            filename: file.name,
            filesize: file.size,
            timestamp: new Date().toISOString(),
            processingTimeSec: parseFloat(elapsed),
            threshold: thresholdSlider.value + '%',
            verdict: isNsfw ? 'NSFW' : 'SAFE',
            nsfwScore: nsfwScore,
            nsfwScorePercent: (nsfwScore * 100).toFixed(2) + '%',
            allScores: classScores
        };
        
        logEntries.push(entry);
        saveHistory();
        
        // Update the placeholder with real results
        updateResultItem(placeholderId, {
            filename: file.name,
            thumbnailURL,
            verdict: entry.verdict,
            scorePercent: entry.nsfwScorePercent,
            details: `Threshold: ${entry.threshold} • ${elapsed}s`,
            status: 'success'
        });
        
    } catch (err) {
        console.error(`Failed to process ${file.name}:`, err);
        
        const entry = {
            filename: file.name,
            filesize: file.size,
            timestamp: new Date().toISOString(),
            processingTimeSec: null,
            threshold: thresholdSlider.value + '%',
            verdict: 'ERROR',
            nsfwScore: null,
            nsfwScorePercent: null,
            allScores: {},
            error: err.message
        };
        
        logEntries.push(entry);
        saveHistory();
        
        updateResultItem(placeholderId, {
            filename: file.name,
            thumbnailURL,
            verdict: 'ERROR',
            scorePercent: '—',
            details: `Error: ${err.message}`,
            status: 'error'
        });
    }
    
    updateResultsHeader();
}

// ============================================================
// Model Loading
// ============================================================
async function loadModel() {
    if (slotManager.slots.some(slot => slot.status === 'idle' && slot.session) || modelLoadFailed) return;
    if (modelLoadPromise) return modelLoadPromise;

    modelStatus.textContent = 'Downloading model files...';
    modelProgress.setAttribute('aria-hidden', 'false');
    modelProgressFill.style.width = '4%';
    errorBox.style.display = 'none';
    retryModelBtn.hidden = true;

    modelLoadPromise = (async () => {
        try {
        await applySlotConfiguration(false);
        modelStatus.textContent = 'Loading model slots in background...';
        modelProgress.setAttribute('aria-hidden', 'false');
        retryModelBtn.hidden = true;
        } catch (err) {
            console.error('Model load failed:', err);
            modelLoadFailed = true;
            modelStatus.textContent = 'Model download failed';
            modelProgress.setAttribute('aria-hidden', 'true');
            retryModelBtn.hidden = false;
            errorBox.style.display = 'block';
            errorMessage.innerHTML = `
                Failed to download or initialize the Hugging Face model.<br>
                <strong>Model:</strong> <code>${MODEL_NAME}</code><br>
                <br>Error: ${err.message}
            `;
        }
    })();

    await modelLoadPromise;
    modelLoadPromise = null;
}

// ============================================================
// Results List UI
// ============================================================
function addResultPlaceholder(filename, thumbnailURL, id) {
    const item = document.createElement('div');
    item.className = 'result-item';
    item.id = id;
    item.innerHTML = `
        <img class="result-thumb" src="${thumbnailURL}" alt="${filename}">
        <div class="result-info">
            <div class="result-filename">${filename}</div>
            <div class="result-verdict">⏳ Processing...</div>
            <div class="result-details">Waiting for analysis</div>
        </div>
        <div class="result-score">—</div>
    `;
    resultsList.prepend(item); // Newest on top
}

function updateResultItem(id, data) {
    const item = document.getElementById(id);
    if (!item) return;
    
    const statusClass = data.status === 'error' ? 'error' : 
                       (data.verdict === 'NSFW' ? 'nsfw' : 'safe');
    
    item.className = `result-item ${statusClass}`;
    item.innerHTML = `
        <img class="result-thumb" src="${data.thumbnailURL}" alt="${data.filename}">
        <div class="result-info">
            <div class="result-filename">${data.filename}</div>
            <div class="result-verdict ${statusClass}">
                ${data.status === 'error' ? '❌ ERROR' : (data.verdict === 'NSFW' ? '⚠️ NSFW' : '✅ SAFE')}
            </div>
            <div class="result-details">${data.details}</div>
        </div>
        <div class="result-score ${statusClass}">${data.scorePercent}</div>
    `;
}

function updateResultsHeader() {
    if (logEntries.length > 0) {
        resultsHeader.style.display = 'flex';
        resultCount.textContent = `(${logEntries.length})`;
    } else {
        resultsHeader.style.display = 'none';
    }
}

function clearAllResults() {
    if (logEntries.length === 0) return;
    if (!confirm(`Clear all ${logEntries.length} results?`)) return;
    
    logEntries = [];
    saveHistory();
    resultsList.innerHTML = '';
    updateResultsHeader();
}

// ============================================================
// Log Export: Text Format
// ============================================================
function downloadTxtLog() {
    if (logEntries.length === 0) return;
    
    const lines = [];
    lines.push('=============================================================');
    lines.push('         NSFW IMAGE CLASSIFICATION LOG');
    lines.push('=============================================================');
    lines.push(`Generated: ${new Date().toLocaleString()}`);
    lines.push(`Model: ${MODEL_NAME}`);
    lines.push(`Total Images: ${logEntries.length}`);
    lines.push(`Safe: ${logEntries.filter(e => e.verdict === 'SAFE').length}`);
    lines.push(`NSFW: ${logEntries.filter(e => e.verdict === 'NSFW').length}`);
    lines.push(`Errors: ${logEntries.filter(e => e.verdict === 'ERROR').length}`);
    lines.push('=============================================================');
    lines.push('');
    
    logEntries.forEach((entry, i) => {
        lines.push(`[${i + 1}] ${entry.filename}`);
        lines.push('-'.repeat(50));
        lines.push(`  Timestamp:      ${entry.timestamp}`);
        lines.push(`  File Size:      ${formatBytes(entry.filesize)}`);
        lines.push(`  Processing:     ${entry.processingTimeSec !== null ? entry.processingTimeSec + 's' : 'N/A'}`);
        lines.push(`  Threshold:      ${entry.threshold}`);
        lines.push(`  VERDICT:        ${entry.verdict}`);
        
        if (entry.nsfwScorePercent) {
            lines.push(`  NSFW Score:     ${entry.nsfwScorePercent}`);
        }
        
        if (entry.error) {
            lines.push(`  Error:          ${entry.error}`);
        }
        
        if (Object.keys(entry.allScores).length > 0) {
            lines.push(`  Class Scores:`);
            for (const [label, score] of Object.entries(entry.allScores)) {
                lines.push(`    - ${label.padEnd(12)} ${(score * 100).toFixed(2)}%`);
            }
        }
        
        lines.push('');
    });
    
    lines.push('=============================================================');
    lines.push('                    END OF LOG');
    lines.push('=============================================================');
    
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    triggerDownload(blob, `nsfw-log-${getTimestamp()}.txt`);
}

// ============================================================
// Log Export: JSON Format
// ============================================================
function downloadJsonLog() {
    if (logEntries.length === 0) return;
    
    const exportData = {
        metadata: {
            generatedAt: new Date().toISOString(),
            model: MODEL_NAME,
            totalImages: logEntries.length,
            summary: {
                safe: logEntries.filter(e => e.verdict === 'SAFE').length,
                nsfw: logEntries.filter(e => e.verdict === 'NSFW').length,
                errors: logEntries.filter(e => e.verdict === 'ERROR').length
            }
        },
        results: logEntries
    };
    
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    triggerDownload(blob, `nsfw-log-${getTimestamp()}.json`);
}

// ============================================================
// Helpers
// ============================================================
function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function getTimestamp() {
    const d = new Date();
    return d.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function showLoader(show, text = '') {
    loader.style.display = show ? 'block' : 'none';
    if (text) loaderText.textContent = text;
}

// Start downloading/caching the model like the browser-based Nyras
// application does, rather than waiting for the first image to be added.
loadModel();

// ============================================================
// Public, callable API — this is the thing that makes "API access"
// possible WITHOUT a server. Nothing here sends a network request;
// it's a plain JS object other code in THIS page's context can call.
// A Python (or TypeScript) script interacts with it by driving this
// page in a real browser (e.g. Playwright) and calling these functions
// directly — see docs for the pattern. No endpoint, no host, no cost.
// ============================================================
window.NSFWClassifier = {
    /** True once the model has finished loading in this tab. */
    isReady() {
        return slotManager.slots.some(slot => slot.status === 'idle' && slot.session);
    },

    /** Loads the model into this tab if it isn't already. Safe to call repeatedly. */
    async ensureLoaded() {
        await loadModel();
        return !modelLoadFailed;
    },

    /** Returns detected browser resources and the status of every model slot. */
    getStatus() {
        return {
            model: MODEL_NAME,
            ready: this.isReady(),
            ...slotManager.getSummary()
        };
    },

    /**
     * Configure the slot pool at runtime.
     * options: { slots, ramPercent, webgpuPercent }
     */
    async configure(options = {}) {
        if (typeof options.slots === 'number') {
            slotCountInput.value = String(options.slots);
            slotCountValue.textContent = slotCountInput.value;
        }
        if (typeof options.ramPercent === 'number') {
            ramPercentInput.value = String(options.ramPercent);
            ramPercentValue.textContent = `${ramPercentInput.value}%`;
        }
        if (typeof options.webgpuPercent === 'number') {
            webgpuPercentInput.value = String(options.webgpuPercent);
            webgpuPercentValue.textContent = `${webgpuPercentInput.value}%`;
        }
        await applySlotConfiguration();
        return this.getStatus();
    },

    /** Deletes the browser model cache and reloads the current slot pool. */
    async clearCache() {
        await slotManager.clearCache();
        return this.getStatus();
    },

    /** Classify multiple File, Blob, or URL inputs in parallel. */
    async classifyBatch(files, thresholdPercent = 75) {
        await this.ensureLoaded();
        if (!Array.isArray(files) || !files.length) {
            throw new TypeError('classifyBatch expects a non-empty array of files or URLs.');
        }
        if (modelLoadFailed) throw new Error('Model failed to load in this tab.');

        const threshold = thresholdPercent / 100;
        return Promise.all(files.map(async (fileOrUrl) => {
            const result = await slotManager.classify(fileOrUrl);
            const nsfwScore = result.nsfwProbability;
            return {
                verdict: nsfwScore >= threshold ? 'NSFW' : 'SAFE',
                nsfwScore,
                nsfwScorePercent: (nsfwScore * 100).toFixed(2) + '%',
                allScores: result.allScores,
                slotId: result.slotId,
                backend: result.backend
            };
        }));
    },

    /**
     * Classify a single image already available in this page's context —
     * a File, a Blob, or an http(s)/blob/data URL string.
     * thresholdPercent: 1-100 (default 75), matching the UI's slider.
     * Returns { verdict, nsfwScore, nsfwScorePercent, allScores }.
     */
    async classify(fileOrUrl, thresholdPercent = 75) {
        await this.ensureLoaded();
        if (modelLoadFailed) throw new Error('Model failed to load in this tab.');

        const result = await slotManager.classify(fileOrUrl);
        const classScores = result.allScores;
        const nsfwScore = result.nsfwProbability;

        const threshold = thresholdPercent / 100;
        return {
            verdict: nsfwScore >= threshold ? 'NSFW' : 'SAFE',
            nsfwScore,
            nsfwScorePercent: (nsfwScore * 100).toFixed(2) + '%',
            allScores: classScores,
            slotId: result.slotId,
            backend: result.backend
        };
    }
};