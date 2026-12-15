#!/usr/bin/env python3
"""Download selected ambientCG CC0 texture maps and package them for Eldoria."""
from io import BytesIO
from pathlib import Path
import json
import requests
import zipfile
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/assets/textures/ambientcg"
OUT.mkdir(parents=True, exist_ok=True)
ASSETS = {
    "Bricks105": ("brick", "2K-JPG", "Crypt weathered brickwork"),
    "PavingStones153": ("paving", "2K-JPG", "Medieval city paving"),
    "RoofingTiles013A": ("roof", "2K-JPG", "Terracotta roof tiles"),
    "Marble012": ("marble", "2K-JPG", "Polished veined marble"),
    "Snow015": ("snow", "1K-JPG", "Snow and wet winter ground"),
    "Ground054": ("sand", "2K-JPG", "Natural sandy shoreline and dry terrain"),
}
API = "https://ambientcg.com/api/v2/full_json"
manifest = {"source": "ambientCG", "license": "CC0 1.0", "assets": []}

for asset_id, (name, resolution, use) in ASSETS.items():
    data = requests.get(API, params={"id": asset_id, "include": "downloadData"}, timeout=30).json()
    assets = data.get("foundAssets", [])
    if not assets:
        raise RuntimeError(f"ambientCG asset not found: {asset_id}")
    downloads = assets[0]["downloadFolders"]["default"]["downloadFiletypeCategories"]["zip"]["downloads"]
    item = next(x for x in downloads if x.get("attribute") == resolution)
    response = requests.get(item["downloadLink"], timeout=180)
    response.raise_for_status()
    archive = zipfile.ZipFile(BytesIO(response.content))
    file_lookup = {Path(info.filename).name: info for info in archive.infolist()}
    needed = {"Color": "color", "NormalGL": "normal", "Roughness": "roughness", "AmbientOcclusion": "ao", "Metalness": "metalness"}
    written = []
    for map_label, suffix in needed.items():
        matches = [info for basename, info in file_lookup.items() if basename.lower().endswith(f"_{map_label.lower()}.jpg".lower())]
        if not matches:
            continue
        image = Image.open(BytesIO(archive.read(matches[0]))).convert("RGB")
        image.save(OUT / f"{name}_{suffix}.webp", format="WEBP", quality=96 if suffix in ("normal", "roughness", "ao", "metalness") else 92, method=6)
        written.append(suffix)
    if not {"color", "normal", "roughness"}.issubset(written):
        raise RuntimeError(f"Incomplete PBR set for {asset_id}: {written}")
    manifest["assets"].append({"id": asset_id, "name": name, "use": use, "resolution": resolution, "maps": written, "url": f"https://ambientcg.com/view?id={asset_id}"})
    print(f"Imported {asset_id} ({resolution}): {', '.join(written)}")

(OUT / "sources.json").write_text(json.dumps(manifest, indent=2) + "\n")
