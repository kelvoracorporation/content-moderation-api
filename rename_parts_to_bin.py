# Run this once, locally or in Colab, inside the folder containing your
# already-split model.onnx.part000, part001, ... and manifest.json.
# Renames every part to end in .bin and updates manifest.json to match —
# no need to re-split the original 350MB file.
import json
import os

FOLDER = "."  # change if your parts aren't in the current directory

with open(os.path.join(FOLDER, "manifest.json")) as f:
    manifest = json.load(f)

new_parts = []
for old_name in manifest["parts"]:
    new_name = old_name + ".bin"
    os.rename(os.path.join(FOLDER, old_name), os.path.join(FOLDER, new_name))
    new_parts.append(new_name)
    print(f"{old_name} -> {new_name}")

manifest["parts"] = new_parts
with open(os.path.join(FOLDER, "manifest.json"), "w") as f:
    json.dump(manifest, f, indent=2)

print("\nDone. manifest.json updated — no change needed in model-loader.js, it reads filenames from the manifest.")
