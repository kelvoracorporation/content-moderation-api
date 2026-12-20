import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.2.4';
import { installShardedModelCache } from './model-loader.js';

// ============================================================
// Configure for local model
// ============================================================
env.allowLocalModels = true;
env.useBrowserCache = false;
env.localModelPath = './models';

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

// ============================================================
// State
// ============================================================
let classifier = null;
let modelLoadFailed = false;
let fileQueue = [];         // Files waiting to be processed
let processingQueue = false; // Is the queue currently being processed?
let logEntries = [];        // All completed results (for export)

// ============================================================
// Event Listeners
// ============================================================
thresholdSlider.addEventListener('input', (e) => {
    thresholdVal.textContent = `${e.target.value}%`;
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
        const file = fileQueue.shift();
        processed++;
        
        const currentNum = processed;
        const total = currentNum + fileQueue.length;
        
        loaderText.textContent = `Analyzing...`;
        queueStatus.textContent = `Image ${currentNum} of ${total}: ${file.name}`;
        progressFill.style.width = `${(currentNum / total) * 100}%`;
        
        await processSingleFile(file, currentNum, total);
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
        const output = await classifier(thumbnailURL);
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
        
        // Extract all class scores
        const classScores = {};
        let nsfwScore = 0;
        const nsfwClasses = ['hentai', 'porn', 'sexy'];
        
        for (const res of output) {
            classScores[res.label] = res.score;
            if (nsfwClasses.includes(res.label)) {
                nsfwScore += res.score;
            }
        }
        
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
    if (classifier || modelLoadFailed) return;
    
    showLoader(true, 'Loading AI Model...');
    progressBar.style.display = 'block';
    queueStatus.textContent = 'Downloading model parts...';
    errorBox.style.display = 'none';
    
    try {
        installShardedModelCache({
            onProgress: (loaded, total) => {
                const pct = Math.round((loaded / total) * 100);
                progressFill.style.width = `${pct}%`;
                queueStatus.textContent = `Downloading model: ${(loaded / 1e6).toFixed(1)} MB / ${(total / 1e6).toFixed(1)} MB`;
            }
        });
        classifier = await pipeline('image-classification', 'AdamCodd/vit-base-nsfw-detector');
        console.log('✅ Model loaded successfully');
    } catch (err) {
        console.error('Model load failed:', err);
        modelLoadFailed = true;
        showLoader(false);
        errorBox.style.display = 'block';
        errorMessage.innerHTML = `
            Failed to load local model.<br>
            <strong>Check:</strong><br>
            1. Folder: <code>./models/AdamCodd--vit-base-nsfw-detector/</code><br>
            2. Files: <code>config.json</code>, <code>preprocessor_config.json</code><br>
            3. Subfolder: <code>onnx/model.onnx</code><br>
            <br>Error: ${err.message}
        `;
    }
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
    lines.push(`Model: AdamCodd/vit-base-nsfw-detector`);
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
            model: 'AdamCodd/vit-base-nsfw-detector',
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
        return classifier !== null;
    },

    /** Loads the model into this tab if it isn't already. Safe to call repeatedly. */
    async ensureLoaded() {
        await loadModel();
        return !modelLoadFailed;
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

        const input = fileOrUrl instanceof Blob ? URL.createObjectURL(fileOrUrl) : fileOrUrl;
        const output = await classifier(input);

        const classScores = {};
        let nsfwScore = 0;
        const nsfwClasses = ['hentai', 'porn', 'sexy'];
        for (const res of output) {
            classScores[res.label] = res.score;
            if (nsfwClasses.includes(res.label)) nsfwScore += res.score;
        }

        const threshold = thresholdPercent / 100;
        return {
            verdict: nsfwScore >= threshold ? 'NSFW' : 'SAFE',
            nsfwScore,
            nsfwScorePercent: (nsfwScore * 100).toFixed(2) + '%',
            allScores: classScores
        };
    }
};
