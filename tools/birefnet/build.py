"""
Builds the BiRefNet-lite models that Arctix Image serves for background removal.

1. Downloads BiRefNet-lite (MIT) from onnx-community at a pinned revision and checks SHA-256.
2. Applies the vendored WebGPU graph patches (vendor/, MIT), which change structure only.
3. Refuses to install unless the patched graph is bit-identical to the original on the CPU.
4. Writes the result to apps/image/public/models/birefnet-lite-1024/, which Vite serves.

    pip install -r tools/birefnet/requirements.txt
    python tools/birefnet/build.py            # or: npm run models
"""

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

REPO = "onnx-community/BiRefNet_lite-ONNX"
REVISION = "de15b22ba131738a16dff04aab8bdf8dc32e3ac1"
FILES = {
    # path in repo: SHA-256 (from the Hugging Face LFS pointers at REVISION)
    "config.json": "50acd2d700ee3d5facdcf3aab2312bb586372726dce8bdd5741bdae0ca6eb84f",
    "preprocessor_config.json": "447d9ccb2c4129ab0ca045fc293e7d79dbc45e293ac1e94818d865db77f65a54",
    "onnx/model.onnx": "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333",
    "onnx/model_fp16.onnx": "d39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402",
}

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
OUT = ROOT / "apps" / "image" / "public" / "models" / "birefnet-lite-1024"
VERIFY_IMAGES = [ROOT / "apps" / "image" / "e2e" / "photo.jpg", ROOT / "apps" / "image" / "e2e" / "subject.png"]
CACHE = Path(os.environ.get("ARCTIX_MODEL_CACHE", Path(tempfile.gettempdir()) / "arctix-model-cache"))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(rel: str, expected: str) -> Path:
    dst = CACHE / REVISION / rel
    if dst.exists() and sha256(dst) == expected:
        return dst
    dst.parent.mkdir(parents=True, exist_ok=True)
    url = f"https://huggingface.co/{REPO}/resolve/{REVISION}/{rel}"
    print(f"downloading {url}")
    tmp = dst.with_suffix(dst.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "arctix-model-build"})
    with urllib.request.urlopen(req) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    got = sha256(tmp)
    if got != expected:
        tmp.unlink()
        sys.exit(f"SHA-256 mismatch for {rel}: expected {expected}, got {got}")
    tmp.replace(dst)
    return dst


def run(script: str, *args: str) -> None:
    subprocess.run([sys.executable, "-I", str(HERE / "vendor" / script), *args], check=True)


def main() -> int:
    src = {rel: fetch(rel, h) for rel, h in FILES.items()}
    with tempfile.TemporaryDirectory() as work:
        work = Path(work)
        built = {}
        for name in ("model.onnx", "model_fp16.onnx"):
            original = src[f"onnx/{name}"]
            step1, patched = work / f"split_{name}", work / f"patched_{name}"
            run("patch_split.py", str(original), str(step1))
            run("patch_deform.py", str(step1), str(patched))
            # verify_patch.py exits non-zero unless the outputs match; check=True stops the build.
            run("verify_patch.py", str(original), str(patched), *map(str, VERIFY_IMAGES))
            built[name] = patched
        (OUT / "onnx").mkdir(parents=True, exist_ok=True)
        for rel in ("config.json", "preprocessor_config.json"):
            shutil.copyfile(src[rel], OUT / rel)
        lines = []
        for name, path in built.items():
            shutil.copyfile(path, OUT / "onnx" / name)
            lines.append(f"{sha256(OUT / 'onnx' / name)}  onnx/{name}")
        # newline="\n" keeps the file usable with `sha256sum -c` on Windows too.
        (OUT / "SHA256SUMS").write_text("\n".join(lines) + "\n", newline="\n")
    print(f"\ninstalled to {OUT}")
    print((OUT / "SHA256SUMS").read_text())
    return 0


if __name__ == "__main__":
    sys.exit(main())
