"""Export a fine-tuned clone checkpoint to the int8 weight format read by maia3-web, into the extension.

Usage:  ~/Library/Caches/ArroccoPlus-maia/venv/bin/python clone/export_clone.py <username> [out_dir]
Writes clone.int8.bin and clone.json (metrics shown by the clone page) into out_dir (default extension/clone).
Format (same as maia3-web tools/export_weights.py): uint32 header length, JSON header, then tensors;
2-D tensors with >= 4096 entries as per-row int8 + float32 scales, everything else float16.
"""
import json, shutil, struct, sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np, torch
from maia3.model_registry import MODEL_SPECS
from maia3.models import MAIA3Model

HERE = Path(__file__).resolve().parent
user = sys.argv[1].lower()
spec = next(s for s in MODEL_SPECS if s.name == "maia3-5m")
model = MAIA3Model(SimpleNamespace(**spec.config))
missing, _ = model.load_state_dict(torch.load(HERE / "models" / f"{user}.pt", map_location="cpu", weights_only=True), strict=False)
assert not missing, missing

manifest, blob = {"format": "int8", "config": spec.config, "tensors": []}, bytearray()
for name, t in model.state_dict().items():
    if ".self_attn.gab_weight" in name:  # shared weights, rebuilt by maia3-web
        continue
    arr = t.detach().float().numpy()
    entry = {"name": name, "shape": list(arr.shape)}
    while len(blob) % 4:
        blob.append(0)
    entry["offset"] = len(blob)
    if arr.ndim == 2 and arr.size >= 4096:
        scale = np.abs(arr).max(axis=1) / 127.0
        scale[scale == 0] = 1.0
        entry["dtype"] = "int8"
        blob += scale.astype(np.float32).tobytes()
        blob += np.clip(np.round(arr / scale[:, None]), -127, 127).astype(np.int8).tobytes()
    else:
        entry["dtype"] = "fp16"
        blob += arr.reshape(-1).astype(np.float16).tobytes()
    manifest["tensors"].append(entry)

header = json.dumps(manifest, separators=(",", ":")).encode()
header += b" " * ((-len(header) - 4) % 16)
dest = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE.parent / "extension" / "clone"
dest.mkdir(parents=True, exist_ok=True)
(dest / "clone.int8.bin").write_bytes(struct.pack("<I", len(header)) + header + bytes(blob))
shutil.copy(HERE / "models" / f"{user}.json", dest / "clone.json")
print("ok:", dest / "clone.int8.bin", (dest / "clone.int8.bin").stat().st_size, "bytes")
