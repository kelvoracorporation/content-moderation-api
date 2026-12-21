# VeilScan AI

VeilScan AI is a browser-based image moderation workspace that downloads and runs the `KanariKanaru/nsfw-image-detection-384-onnx` model on the user's device.

Images are resized to 384 × 384 in the browser and are not uploaded to a Kelvora server.

## Model

- Source: <https://huggingface.co/KanariKanaru/nsfw-image-detection-384-onnx>
- ONNX file: `model.onnx`
- Runtime: ONNX Runtime Web
- Input: `[1, 3, 384, 384]`
- Input normalization: `(pixel / 255 - 0.5) / 0.5`
- Output labels:
  - Index `0`: `nsfw`
  - Index `1`: `safe`
- Backends: WASM by default, optional WebGPU where supported

The ONNX model is downloaded directly from Hugging Face and stored in browser Cache Storage. There are no repository model parts or deployment-size model chunks.

## Run locally

Serve the project directory with any static HTTP server:

```powershell
cd "c:\Users\Lenovo\Desktop\files\promri-github-upload\nsfw-classifier-api (1)\nsfw-classifier-api"
python -m http.server 8080
```

Open `http://localhost:8080/index.html`.

## Features

- Drag-and-drop or click-upload
- Multiple image selection
- Parallel batch processing across model slots
- Adjustable NSFW confidence threshold
- Real-time slot status
- Configurable RAM budget and slot count
- Optional WebGPU allocation
- Browser model-cache delete/reload
- TXT and JSON result exports
- Persistent local result history
- Mobile-safe resource limits
- Browser JavaScript API for automation

## Slot pool

The slot manager creates independent model sessions. Every slot has one of these states:

- `idle`
- `loading`
- `busy`
- `error`

The default pool is resource-aware:

- `navigator.deviceMemory` is used when available.
- Chromium `performance.memory.jsHeapSizeLimit` is used as an additional signal.
- Mobile devices default to one or two slots.
- Browsers without memory APIs use conservative desktop or mobile defaults.
- The displayed 500 MB estimate is configurable and is not a guarantee of actual backend memory usage.

Slot requests are assigned to the least-busy, least-recently-used idle slot.

## Browser API

The page exposes `window.NSFWClassifier` after `index-web.html` loads.

```javascript
await NSFWClassifier.ensureLoaded();

const result = await NSFWClassifier.classify(file, 75);

const batchResults = await NSFWClassifier.classifyBatch(
  [fileA, fileB, fileC],
  75
);

const status = NSFWClassifier.getStatus();

await NSFWClassifier.configure({
  slots: 3,
  ramPercent: 30,
  webgpuPercent: 100
});

await NSFWClassifier.clearCache();
```

### API methods

| Method | Purpose |
| --- | --- |
| `isReady()` | Reports whether at least one slot is ready |
| `ensureLoaded()` | Loads or reuses the configured slot pool |
| `classify(input, thresholdPercent)` | Classifies one `File`, `Blob`, or URL |
| `classifyBatch(inputs, thresholdPercent)` | Classifies a non-empty array in parallel |
| `getStatus()` | Returns resource signals and per-slot status |
| `configure(options)` | Changes slot count, RAM budget, or WebGPU allocation |
| `clearCache()` | Deletes the model cache and reloads the pool |

Each batch and single classification result includes `slotId` and `backend`.

## Browser automation

For Python or TypeScript:

1. Open `index-web.html` in Playwright.
2. Attach multiple files to `#file-input`.
3. Call `NSFWClassifier.classifyBatch(...)` inside the page.

```javascript
await page.evaluate(async () => {
  return await NSFWClassifier.classifyBatch(
    Array.from(document.querySelector("#file-input").files),
    75
  );
});
```

## Verification checklist

- Test fresh model download.
- Test cache reload.
- Test offline mode after cache completion.
- Test non-image and unreadable files.
- Test single and batch uploads.
- Test 1–8 slots where supported.
- Test mobile with one-slot defaults.
- Test WASM fallback.
- Test WebGPU in a browser that exposes `navigator.gpu`.
- Test threshold changes.
- Test TXT and JSON exports.
- Test cache deletion.
- Test history clearing and reload.

## Deployment

This is a static site. Deploy `nsfw-classifier-api/` to GitHub Pages or Cloudflare Pages. Do not copy model chunks or `model.onnx` into the repository.

The first load requires access to:

- Hugging Face model hosting
- jsDelivr ONNX Runtime Web assets
