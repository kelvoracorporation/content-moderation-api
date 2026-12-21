import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/+esm';

const MODEL_URL = 'https://huggingface.co/KanariKanaru/nsfw-image-detection-384-onnx/resolve/main/model.onnx';
const MODEL_CACHE_NAME = 'kelvora-nsfw-model-v3';
const DEFAULT_SLOT_MEMORY_MB = 500;

ort.env.wasm.wasmPaths =
    'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';

const modelBytesPromises = new Map();

export function detectResources() {
    const nav = navigator;
    const heapLimit = performance.memory?.jsHeapSizeLimit;
    const deviceMemoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
    const isMobile = /Android|iPhone|iPad|iPod/i.test(nav.userAgent);
    let availableMemoryGb = null;

    if (heapLimit) {
        availableMemoryGb = heapLimit / (1024 ** 3);
        if (deviceMemoryGb) {
            availableMemoryGb = Math.min(availableMemoryGb, deviceMemoryGb);
        }
    } else if (deviceMemoryGb) {
        availableMemoryGb = deviceMemoryGb;
    }

    let conservativeSlots = isMobile ? 1 : 2;
    if (availableMemoryGb) {
        const budgetGb = Math.max(1, availableMemoryGb * 0.25);
        conservativeSlots = Math.max(1, Math.min(isMobile ? 2 : 8,
            Math.floor((budgetGb * 1024) / DEFAULT_SLOT_MEMORY_MB)));
    }

    return {
        deviceMemoryGb: deviceMemoryGb,
        heapLimitGb: heapLimit ? heapLimit / (1024 ** 3) : null,
        availableMemoryGb,
        isMobile,
        conservativeSlots,
        webgpuSupported: typeof nav.gpu !== 'undefined',
        estimateMb: DEFAULT_SLOT_MEMORY_MB
    };
}

export class SlotManager {
    constructor(options = {}) {
        this.modelId = options.modelId || 'KanariKanaru/nsfw-image-detection-384-onnx';
        this.modelUrl = options.modelUrl || MODEL_URL;
        this.estimateMb = Number(options.estimateMb) || DEFAULT_SLOT_MEMORY_MB;
        this.resources = detectResources();
        this.webgpuEnabled = Boolean(options.webgpuEnabled && this.resources.webgpuSupported);
        this.webgpuPercent = this.webgpuEnabled
            ? Math.max(0, Math.min(100, Number(options.webgpuPercent) || 0))
            : 0;
        this.slots = [];
        this.nextSlotIndex = 0;
    }

    async configure({ count, ramPercent, webgpuPercent, modelId, modelUrl } = {}) {
        if (modelId) this.modelId = modelId;
        if (modelUrl) this.modelUrl = modelUrl;

        const safeRamPercent = Math.max(5, Math.min(100, Number(ramPercent) || 25));
        this.webgpuPercent = this.resources.webgpuSupported
            ? Math.max(0, Math.min(100, Number(webgpuPercent) || 0))
            : 0;
        this.webgpuEnabled = this.webgpuPercent > 0;

        let calculatedCount = this.resources.conservativeSlots;
        if (this.resources.availableMemoryGb) {
            const reservedBudgetGb =
                this.resources.availableMemoryGb * (safeRamPercent / 100);
            calculatedCount = Math.max(1, Math.min(
                this.resources.isMobile ? 2 : 8,
                Math.floor((reservedBudgetGb * 1024) / this.estimateMb)
            ));
        }

        const requestedCount = Number.isFinite(Number(count))
            ? Number(count)
            : calculatedCount;
        const finalCount = Math.max(1, Math.min(
            this.resources.isMobile ? 2 : 8,
            Math.floor(requestedCount)
        ));

        await this.resize(finalCount);
        return this.getSummary();
    }

    async resize(count) {
        count = Math.max(1, Math.floor(count));
        this.slots.forEach((slot, index) => {
            const useWebGpu = this.webgpuPercent > 0 &&
                (Math.floor(index * 100 / Math.max(1, count)) < this.webgpuPercent);
            const desiredBackend = useWebGpu ? 'webgpu' : 'wasm';
            if (slot.backend !== desiredBackend || slot.modelUrl !== this.modelUrl) {
                slot.backend = desiredBackend;
                slot.modelId = this.modelId;
                slot.modelUrl = this.modelUrl;
                slot.session = null;
                if (slot.status !== 'busy') slot.status = 'idle';
            }
        });
        if (count < this.slots.length) {
            const removable = this.slots
                .filter(slot => slot.status !== 'busy')
                .slice(0, this.slots.length - count);
            for (const slot of removable) {
                this.disposeSlot(slot);
            }
        }

        while (this.slots.length < count) {
            const index = this.slots.length;
            const useWebGpu = this.webgpuPercent > 0 &&
                (Math.floor(index * 100 / Math.max(1, count)) < this.webgpuPercent);
            this.slots.push({
                id: `slot-${index + 1}`,
                index,
                modelId: this.modelId,
                modelUrl: this.modelUrl,
                status: 'idle',
                backend: useWebGpu ? 'webgpu' : 'wasm',
                session: null,
                lastUsed: 0,
                busyCount: 0,
                error: null
            });
        }
        await this.loadAll();
    }

    async loadAll() {
        await Promise.all(this.slots.map(slot => this.loadSlot(slot)));
    }

    async loadSlot(slot) {
        if (slot.status === 'loading' || slot.status === 'busy') return slot.session;
        slot.status = 'loading';
        slot.error = null;

        try {
            const bytes = await getModelBytes(slot.modelUrl, (loaded, total) =>
                slot.loadProgress = total ? loaded / total : 0
            );
            const providers = slot.backend === 'webgpu'
                ? ['webgpu', 'wasm']
                : ['wasm'];
            const session = await ort.InferenceSession.create(bytes, {
                executionProviders: providers,
                graphOptimizationLevel: 'all'
            });
            slot.session = session;
            slot.status = 'idle';
            slot.error = null;
            return session;
        } catch (error) {
            slot.status = 'error';
            slot.error = error?.message || String(error);
            slot.session = null;
            console.warn(`Slot ${slot.id} failed:`, error);
            return null;
        }
    }

    disposeSlot(slot) {
        slot.session = null;
        slot.status = 'idle';
        slot.error = null;
        this.slots = this.slots.filter(item => item !== slot);
        this.slots.forEach((item, index) => item.index = index);
    }

    async unloadAll() {
        for (const slot of this.slots) {
            slot.session = null;
            slot.status = 'idle';
            slot.error = null;
            slot.busyCount = 0;
        }
    }

    pickSlot() {
        const available = this.slots.filter(slot =>
            slot.status === 'idle' && slot.session
        );
        if (!available.length) return null;
        return available.sort((a, b) =>
            a.busyCount - b.busyCount ||
            a.lastUsed - b.lastUsed
        )[0];
    }

    async classify(fileOrUrl) {
        let slot = this.pickSlot();
        if (!slot) {
            slot = this.slots.find(item => item.status === 'idle');
            if (slot && !slot.session) await this.loadSlot(slot);
            slot = this.pickSlot();
        }
        if (!slot) throw new Error('No model slot is available. Retry or reduce the slot count.');

        slot.status = 'busy';
        slot.busyCount++;
        try {
            const result = await classifyImage(slot.session, fileOrUrl);
            slot.lastUsed = Date.now();
            return { ...result, slotId: slot.id, backend: slot.backend };
        } catch (error) {
            if (/memory|oom|allocation|failed/i.test(error?.message || '')) {
                slot.status = 'error';
                slot.error = 'Memory allocation failed';
                slot.session = null;
            }
            throw error;
        } finally {
            slot.busyCount = Math.max(0, slot.busyCount - 1);
            if (slot.status !== 'error') slot.status = 'idle';
        }
    }

    async clearCache() {
        await clearModelCache();
        await this.unloadAll();
        await this.loadAll();
    }

    getSummary() {
        return {
            resources: this.resources,
            estimateMb: this.estimateMb,
            ramPercent: this.resources.availableMemoryGb
                ? 25
                : null,
            webgpuPercent: this.webgpuPercent,
            slots: this.slots.map(slot => ({
                id: slot.id,
                status: slot.status,
                backend: slot.backend,
                busyCount: slot.busyCount,
                error: slot.error,
                loadProgress: slot.loadProgress || 0
            }))
        };
    }
}

export async function clearModelCache() {
    modelBytesPromises.clear();
    if ('caches' in window) {
        await caches.delete(MODEL_CACHE_NAME);
    }
}

async function getModelBytes(modelUrl = MODEL_URL, onProgress) {
    if (modelBytesPromises.has(modelUrl)) {
        return modelBytesPromises.get(modelUrl);
    }

    const cacheUrl = `https://cache.kelvora.local/models/${encodeURIComponent(modelUrl)}`;
    const promise = (async () => {
        if ('caches' in window) {
            try {
                const cache = await caches.open(MODEL_CACHE_NAME);
                const cached = await cache.match(cacheUrl);
                if (cached) {
                    const bytes = await cached.arrayBuffer();
                    if (onProgress) onProgress(bytes.byteLength, bytes.byteLength);
                    return new Uint8Array(bytes);
                }
            } catch (error) {
                console.warn('Could not read model cache:', error);
            }
        }

        const response = await fetch(modelUrl);
        if (!response.ok) {
            throw new Error(`Model download failed (${response.status})`);
        }

        const contentLength = Number(response.headers.get('content-length') || 0);
        const reader = response.body?.getReader();
        if (!reader) {
            const bytes = await response.arrayBuffer();
            if (onProgress) onProgress(bytes.byteLength, contentLength || bytes.byteLength);
            return new Uint8Array(bytes);
        }

        const chunks = [];
        let loaded = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            loaded += value.byteLength;
            if (onProgress) onProgress(loaded, contentLength);
        }

        const bytes = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
        }

        if ('caches' in window) {
            try {
                const cache = await caches.open(MODEL_CACHE_NAME);
                await cache.put(cacheUrl, new Response(bytes.slice(), {
                    headers: { 'Content-Type': 'application/octet-stream' }
                }));
            } catch (error) {
                console.warn('Could not save model cache:', error);
            }
        }
        return bytes;
    })();

    modelBytesPromises.set(modelUrl, promise);
    return promise;
}

export async function classifyImage(session, fileOrUrl) {
    const source = typeof fileOrUrl === 'string'
        ? fileOrUrl
        : URL.createObjectURL(fileOrUrl);

    try {
        const image = await loadImage(source);
        const canvas = document.createElement('canvas');
        canvas.width = 384;
        canvas.height = 384;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, 384, 384);

        const pixels = context.getImageData(0, 0, 384, 384).data;
        const floatData = new Float32Array(3 * 384 * 384);
        const planeSize = 384 * 384;
        for (let index = 0; index < planeSize; index++) {
            floatData[index] = (pixels[index * 4] / 255 - 0.5) / 0.5;
            floatData[planeSize + index] =
                (pixels[index * 4 + 1] / 255 - 0.5) / 0.5;
            floatData[planeSize * 2 + index] =
                (pixels[index * 4 + 2] / 255 - 0.5) / 0.5;
        }

        const input = new ort.Tensor('float32', floatData, [1, 3, 384, 384]);
        const results = await session.run({ input });
        const logits = results.logits?.data || results[Object.keys(results)[0]].data;
        const nsfw = Number(logits[0]);
        const safe = Number(logits[1]);
        const max = Math.max(nsfw, safe);
        const nsfwProbability = Math.exp(nsfw - max) /
            (Math.exp(nsfw - max) + Math.exp(safe - max));

        return {
            nsfwProbability,
            safeProbability: 1 - nsfwProbability,
            allScores: { nsfw: nsfwProbability, safe: 1 - nsfwProbability }
        };
    } finally {
        if (typeof fileOrUrl !== 'string' && source.startsWith('blob:')) {
            URL.revokeObjectURL(source);
        }
    }
}

function loadImage(source) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Could not decode the selected image.'));
        image.src = source;
    });
}
