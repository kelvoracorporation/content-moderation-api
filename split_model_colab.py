# ============================================================
# Run this in Google Colab to split model.onnx into chunks that
# fit Cloudflare Pages' 25 MiB per-file limit.
#
# Steps in Colab:
#   1. Run this cell.
#   2. When prompted, upload your model.onnx (the 350MB file).
#   3. It writes numbered parts + a manifest.json, zips them,
#      and downloads the zip automatically.
# ============================================================
import os, json, hashlib, shutil
from google.colab import files

CHUNK_SIZE_MB = 20  # comfortably under Cloudflare's 25 MiB/file limit
OUTPUT_DIR = "/content/model_parts"

print("Upload model.onnx (the big file):")
uploaded = files.upload()
input_filename = next(iter(uploaded))
input_path = f"/content/{input_filename}"

os.makedirs(OUTPUT_DIR, exist_ok=True)
chunk_size = CHUNK_SIZE_MB * 1024 * 1024


def sha256_of_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


print("\nHashing original file for integrity verification...")
original_hash = sha256_of_file(input_path)
original_size = os.path.getsize(input_path)

print(f"Splitting into {CHUNK_SIZE_MB} MB parts...")
part_names = []
with open(input_path, "rb") as f:
    i = 0
    while True:
        chunk = f.read(chunk_size)
        if not chunk:
            break
        part_name = f"model-part-{i:03d}.bin"  # real extension avoids "unknown file type" on upload
        with open(os.path.join(OUTPUT_DIR, part_name), "wb") as out:
            out.write(chunk)
        part_names.append(part_name)
        print(f"  wrote {part_name} ({len(chunk) / 1e6:.1f} MB)")
        i += 1

manifest = {
    "originalFilename": input_filename,
    "originalSizeBytes": original_size,
    "sha256": original_hash,
    "chunkSizeBytes": chunk_size,
    "parts": part_names,
}
with open(os.path.join(OUTPUT_DIR, "manifest.json"), "w") as f:
    json.dump(manifest, f, indent=2)

print(f"\nDone: {len(part_names)} parts + manifest.json")
print(f"Original size: {original_size / 1e6:.1f} MB, SHA-256: {original_hash}")

shutil.make_archive("/content/model_parts", "zip", OUTPUT_DIR)
files.download("/content/model_parts.zip")

print(
    "\nUpload the contents of this zip into:\n"
    "  models/AdamCodd--vit-base-nsfw-detector/onnx/\n"
    "replacing the original single model.onnx file."
)
