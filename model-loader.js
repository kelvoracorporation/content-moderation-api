// model-loader.js
//
// Your model.onnx is split into chunks (see split_model_colab.py) because
// Cloudflare Pages refuses any single file over 25 MiB. This module fetches
// every chunk, concatenates them back into the original bytes, verifies
// the SHA-256 checksum, and hands the result to @huggingface/transformers
// through its documented `env.customCache` extension point — so the
// library believes it just got a normal cached file, and nothing else in
// script.js has to change.
//
// Usage (before calling pipeline(...)):
//   import { installShardedModelCache } from './model-loader.js';
//   installShardedModelCache({ onProgress: (loaded, total) => {...} });

import { env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.2.4';

const MODEL_FOLDER_MATCH = 'AdamCodd--vit-base-nsfw-detector/onnx/';
const MANIFEST_PATH = './models/AdamCodd--vit-base-nsfw-detector/onnx/manifest.json';

let reassembledPromise = null;

async function sha256Hex(buffer) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function reassembleModel(onProgress) {
    if (reassembledPromise) return reassembledPromise;

    reassembledPromise = (async () => {
        const manifest = await fetch(MANIFEST_PATH).then(r => {
            if (!r.ok) throw new Error(`Could not load manifest.json (${r.status}) — expected it at ${MANIFEST_PATH}`);
            return r.json();
        });
        const baseUrl = MANIFEST_PATH.replace('manifest.json', '');

        const fullBuffer = new Uint8Array(manifest.originalSizeBytes);
        let offset = 0;
        let loaded = 0;

        for (const partName of manifest.parts) {
            const resp = await fetch(baseUrl + partName);
            if (!resp.ok) throw new Error(`Failed to fetch model part "${partName}" (${resp.status})`);
            const buf = await resp.arrayBuffer();
            fullBuffer.set(new Uint8Array(buf), offset);
            offset += buf.byteLength;
            loaded += buf.byteLength;
            if (onProgress) onProgress(loaded, manifest.originalSizeBytes);
        }

        if (manifest.sha256) {
            const actualHash = await sha256Hex(fullBuffer.buffer);
            if (actualHash !== manifest.sha256) {
                throw new Error(
                    'Reassembled model failed its checksum check — a part is missing, truncated, ' +
                    'or corrupted. Re-upload the parts from split_model_colab.py.'
                );
            }
        }

        return fullBuffer;
    })();

    return reassembledPromise;
}

export function installShardedModelCache({ onProgress } = {}) {
    env.useCustomCache = true;
    env.customCache = {
        async match(request) {
            const url = typeof request === 'string' ? request : request.url;
            if (url.includes(MODEL_FOLDER_MATCH) && !url.endsWith('manifest.json') && !url.endsWith('.json')) {
                const bytes = await reassembleModel(onProgress);
                return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } });
            }
            return undefined; // cache miss — let config.json, preprocessor_config.json etc. load normally
        },
        async put(_request, _response) {
            // No-op: the reassembled bytes already live in memory for this
            // session; we don't need the library to re-store the huge file.
        },
    };
}
