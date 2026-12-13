import express from 'express';
import multer from 'multer';
import cors from 'cors';
import { pipeline, env } from '@huggingface/transformers';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import PQueue from 'p-queue';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================
// 🎛️ CONFIGURATION (via Environment Variables)
// ============================================================
const CONFIG = {
    PORT: parseInt(process.env.PORT || '3000'),
    MODEL_SLOTS: parseInt(process.env.MODEL_SLOTS || '1'),      // 🚀 How many model copies to load
    MAX_FILE_SIZE: parseInt(process.env.MAX_FILE_SIZE || '20'), // MB
    MAX_FILES_PER_REQUEST: parseInt(process.env.MAX_FILES || '100'),
    MODEL_NAME: 'AdamCodd/vit-base-nsfw-detector',
    NSFW_CLASSES: ['hentai', 'porn', 'sexy']
};

// ============================================================
// Transformers Config
// ============================================================
env.allowLocalModels = true;
env.useBrowserCache = false;
env.localModelPath = join(__dirname, 'models');

// ============================================================
// Express Setup
// ============================================================
const app = express();
const upload = multer({ 
    storage: multer.memoryStorage(), 
    limits: { fileSize: CONFIG.MAX_FILE_SIZE * 1024 * 1024 } 
});

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

// ============================================================
// 🏗️ MODEL POOL (Multi-Slot System)
// ============================================================
class ModelSlot {
    constructor(id) {
        this.id = id;
        this.classifier = null;
        this.status = 'loading';     // loading | ready | busy | error
        this.currentJob = null;      // filename currently being processed
        this.jobsCompleted = 0;
        this.totalProcessingTime = 0;
        this.lastUsedAt = null;
    }

    async load() {
        try {
            console.log(`  📦 [${this.id}] Loading model...`);
            this.classifier = await pipeline('image-classification', CONFIG.MODEL_NAME);
            this.status = 'ready';
            console.log(`  ✅ [${this.id}] Ready!`);
            return true;
        } catch (err) {
            this.status = 'error';
            this.error = err.message;
            console.error(`  ❌ [${this.id}] Failed:`, err.message);
            return false;
        }
    }

    async process(buffer, filename) {
        if (this.status !== 'ready') throw new Error(`Slot ${this.id} not ready`);
        
        this.status = 'busy';
        this.currentJob = filename;
        const start = Date.now();
        
        try {
            const uint8 = new Uint8Array(buffer);
            const output = await this.classifier(uint8);
            
            const allScores = {};
            let nsfwScore = 0;
            for (const res of output) {
                allScores[res.label] = res.score;
                if (CONFIG.NSFW_CLASSES.includes(res.label)) {
                    nsfwScore += res.score;
                }
            }
            
            const elapsed = (Date.now() - start) / 1000;
            this.jobsCompleted++;
            this.totalProcessingTime += elapsed;
            this.lastUsedAt = new Date().toISOString();
            
            return { allScores, nsfwScore, elapsed };
        } finally {
            this.status = 'ready';
            this.currentJob = null;
        }
    }

    getInfo() {
        return {
            id: this.id,
            status: this.status,
            currentJob: this.currentJob,
            jobsCompleted: this.jobsCompleted,
            avgProcessingTime: this.jobsCompleted > 0 
                ? (this.totalProcessingTime / this.jobsCompleted).toFixed(3) + 's'
                : 'N/A',
            lastUsedAt: this.lastUsedAt
        };
    }
}

// ============================================================
// 🎯 SMART JOB ROUTER
// ============================================================
class SlotManager {
    constructor(numSlots) {
        this.slots = new Map();
        this.queue = new PQueue({ concurrency: numSlots }); // 🚀 Parallel processing!
        
        // Initialize slots
        for (let i = 1; i <= numSlots; i++) {
            this.slots.set(`slot_${i}`, new ModelSlot(`slot_${i}`));
        }
    }

    async loadAll() {
        console.log(`\n🚀 Initializing ${this.slots.size} model slot(s)...`);
        const promises = Array.from(this.slots.values()).map(slot => slot.load());
        const results = await Promise.all(promises);
        const readyCount = results.filter(r => r).length;
        console.log(`✅ ${readyCount}/${this.slots.size} slots ready\n`);
        return readyCount;
    }

    // 🎯 Find the best slot (ready + least jobs completed = most available)
    getBestSlot() {
        let best = null;
        for (const slot of this.slots.values()) {
            if (slot.status !== 'ready') continue;
            if (!best || slot.jobsCompleted < best.jobsCompleted) {
                best = slot;
            }
        }
        return best;
    }

    // 🎯 Process image on best available slot
    async processOnBestSlot(buffer, filename) {
        return this.queue.add(async () => {
            const slot = this.getBestSlot();
            if (!slot) throw new Error('All slots busy or unavailable');
            return await slot.process(buffer, filename);
        });
    }

    getStatus() {
        return {
            totalSlots: this.slots.size,
            readySlots: Array.from(this.slots.values()).filter(s => s.status === 'ready').length,
            busySlots: Array.from(this.slots.values()).filter(s => s.status === 'busy').length,
            queueSize: this.queue.size,
            queuePending: this.queue.pending,
            slots: Array.from(this.slots.values()).map(s => s.getInfo())
        };
    }
}

// Initialize the slot manager
const slotManager = new SlotManager(CONFIG.MODEL_SLOTS);

// ============================================================
// 📡 API ROUTES
// ============================================================

// Health check (simple)
app.get('/api/health', (req, res) => {
    const status = slotManager.getStatus();
    res.json({
        status: status.readySlots > 0 ? 'ready' : 'loading',
        model: CONFIG.MODEL_NAME,
        slots: status.totalSlots,
        readySlots: status.readySlots,
        timestamp: new Date().toISOString()
    });
});

// 🆕 Detailed status (shows all slots)
app.get('/api/status', (req, res) => {
    res.json(slotManager.getStatus());
});

// Main classification endpoint
app.post('/api/classify', upload.array('images', CONFIG.MAX_FILES_PER_REQUEST), async (req, res) => {
    const status = slotManager.getStatus();
    
    if (status.readySlots === 0) {
        return res.status(503).json({ 
            error: 'No model slots ready',
            slots: status.slots 
        });
    }
    
    if (!req.files || req.files.length === 0) {
        return res.status(400).json({ error: 'No images provided' });
    }
    
    const format = (req.query.format || 'json').toLowerCase();
    const threshold = parseFloat(req.query.threshold || 75) / 100;
    const startTime = Date.now();
    
    // 🚀 Process all files in parallel across available slots
    const promises = req.files.map(async (file) => {
        try {
            const { allScores, nsfwScore, elapsed } = 
                await slotManager.processOnBestSlot(file.buffer, file.originalname);
            
            return {
                filename: file.originalname,
                filesize: file.size,
                mimeType: file.mimetype,
                processingTimeSec: +elapsed.toFixed(3),
                timestamp: new Date().toISOString(),
                threshold: (threshold * 100).toFixed(0) + '%',
                verdict: (nsfwScore >= threshold) ? 'NSFW' : 'SAFE',
                nsfwScore: +nsfwScore.toFixed(4),
                nsfwScorePercent: (nsfwScore * 100).toFixed(2) + '%',
                allScores
            };
        } catch (err) {
            return {
                filename: file.originalname,
                filesize: file.size,
                mimeType: file.mimetype,
                verdict: 'ERROR',
                error: err.message,
                timestamp: new Date().toISOString()
            };
        }
    });

    const results = await Promise.all(promises);
    const totalTime = ((Date.now() - startTime) / 1000).toFixed(3);

    // TXT format
    if (format === 'txt') {
        const lines = buildTxtLog(results, totalTime, threshold, status);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        return res.send(lines.join('\n'));
    }

    // JSON format (default)
    res.json({
        metadata: {
            generatedAt: new Date().toISOString(),
            model: CONFIG.MODEL_NAME,
            slotsUsed: status.totalSlots,
            totalImages: results.length,
            totalTimeSec: parseFloat(totalTime),
            threshold: (threshold * 100).toFixed(0) + '%',
            summary: {
                safe: results.filter(r => r.verdict === 'SAFE').length,
                nsfw: results.filter(r => r.verdict === 'NSFW').length,
                errors: results.filter(r => r.verdict === 'ERROR').length
            }
        },
        results
    });
});

// ============================================================
// Helpers
// ============================================================
function buildTxtLog(results, totalTime, threshold, status) {
    const lines = [];
    lines.push('=============================================================');
    lines.push('         NSFW IMAGE CLASSIFICATION LOG');
    lines.push('=============================================================');
    lines.push(`Generated:    ${new Date().toLocaleString()}`);
    lines.push(`Model:        ${CONFIG.MODEL_NAME}`);
    lines.push(`Slots Active: ${status.readySlots}/${status.totalSlots}`);
    lines.push(`Threshold:    ${(threshold * 100).toFixed(0)}%`);
    lines.push(`Total Time:   ${totalTime}s`);
    lines.push(`Total Images: ${results.length}`);
    lines.push(`Safe:         ${results.filter(r => r.verdict === 'SAFE').length}`);
    lines.push(`NSFW:         ${results.filter(r => r.verdict === 'NSFW').length}`);
    lines.push(`Errors:       ${results.filter(r => r.verdict === 'ERROR').length}`);
    lines.push('=============================================================');
    lines.push('');
    
    results.forEach((r, i) => {
        lines.push(`[${i + 1}] ${r.filename}`);
        lines.push('-'.repeat(50));
        lines.push(`  Timestamp:      ${r.timestamp}`);
        lines.push(`  File Size:      ${formatBytes(r.filesize)}`);
        lines.push(`  Processing:     ${r.processingTimeSec || 'N/A'}s`);
        lines.push(`  VERDICT:        ${r.verdict}`);
        if (r.nsfwScorePercent) lines.push(`  NSFW Score:     ${r.nsfwScorePercent}`);
        if (r.error) lines.push(`  Error:          ${r.error}`);
        
        if (r.allScores && Object.keys(r.allScores).length > 0) {
            lines.push(`  Class Scores:`);
            for (const [label, score] of Object.entries(r.allScores)) {
                lines.push(`    - ${label.padEnd(12)} ${(score * 100).toFixed(2)}%`);
            }
        }
        lines.push('');
    });
    
    return lines;
}

function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

// ============================================================
// 🚀 START SERVER
// ============================================================
app.listen(CONFIG.PORT, async () => {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`🌐 NSFW Classifier API`);
    console.log(`${'='.repeat(60)}`);
    console.log(`📍 URL:        http://localhost:${CONFIG.PORT}`);
    console.log(`🧠 Slots:      ${CONFIG.MODEL_SLOTS}`);
    console.log(`📦 Model:      ${CONFIG.MODEL_NAME}`);
    console.log(`📏 Max File:   ${CONFIG.MAX_FILE_SIZE} MB`);
    console.log(`${'='.repeat(60)}\n`);
    
    await slotManager.loadAll();
    
    console.log(`\n🎉 Server fully ready!`);
    console.log(`   📄 Web UI:  http://localhost:${CONFIG.PORT}/index.html`);
    console.log(`   📡 API UI:  http://localhost:${CONFIG.PORT}/api.html`);
    console.log(`   📊 Status:  http://localhost:${CONFIG.PORT}/api/status\n`);
});