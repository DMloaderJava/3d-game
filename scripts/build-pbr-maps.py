#!/usr/bin/env python3
"""Build neutral-space normal and roughness maps from generated albedo texture scans.

Albedo remains the source of color; this script estimates only subtle micro-relief
and material roughness, and intentionally does not infer metallic or AO channels.
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1] / "public/assets/textures/pbr"
MATERIALS = {
    "soil": (0.78, 0.92),
    "rock": (0.72, 0.86),
    "wood": (0.68, 0.82),
    "plaster": (0.78, 0.90),
    "metal": (0.38, 0.62),
    "grass": (0.64, 0.88),
    "bark": (0.72, 0.90),
    "roof": (0.66, 0.84),
    "marble": (0.20, 0.42),
    "snow": (0.72, 0.92),
}

def blend_periodic_edges(array: np.ndarray, band: int = 192) -> np.ndarray:
    """Cross-fade opposing edge strips so the image repeats without a hard seam."""
    result = array.astype(np.float32).copy()
    h, w = result.shape[:2]
    bx, by = min(band, w // 4), min(band, h // 4)
    for d in range(bx):
        t = 0.5 + 0.5 * d / max(1, bx - 1)
        left, right = array[:, d].astype(np.float32), array[:, w - 1 - d].astype(np.float32)
        result[:, d] = left * t + right * (1 - t)
        result[:, w - 1 - d] = right * t + left * (1 - t)
    horizontal = result.copy()
    for d in range(by):
        t = 0.5 + 0.5 * d / max(1, by - 1)
        top, bottom = horizontal[d].copy(), horizontal[h - 1 - d].copy()
        result[d] = top * t + bottom * (1 - t)
        result[h - 1 - d] = bottom * t + top * (1 - t)
    return np.clip(result, 0, 255).astype(np.uint8)

for name, (rough_min, rough_max) in MATERIALS.items():
    src_png = ROOT / f"{name}_albedo.png"
    src_webp = ROOT / f"{name}_albedo.webp"
    tile_src = ROOT / f"{name}_albedo_tile.webp"
    src = tile_src if tile_src.exists() else (src_webp if src_webp.exists() else src_png)
    if not src.exists():
        continue
    if not tile_src.exists():
        original = np.asarray(Image.open(src).convert("RGB"), dtype=np.uint8)
        Image.fromarray(blend_periodic_edges(original)).save(tile_src, format="WEBP", quality=90, method=6)
        src = tile_src
    rgb = np.asarray(Image.open(src).convert("RGB"), dtype=np.float32) / 255.0
    gray = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    # Estimate only high-frequency surface relief; suppress albedo lighting gradients.
    smooth = np.asarray(Image.fromarray(np.uint8(gray * 255)).filter(ImageFilter.GaussianBlur(radius=5)), dtype=np.float32) / 255.0
    height = np.clip(0.5 + (gray - smooth) * 1.35, 0.0, 1.0)
    dx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    dy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    strength = 4.0
    nx, ny, nz = -dx * strength, -dy * strength, np.ones_like(height)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz)
    normal = np.stack((nx / norm * .5 + .5, ny / norm * .5 + .5, nz / norm * .5 + .5), axis=-1)
    Image.fromarray(np.uint8(np.clip(normal * 255, 0, 255)), "RGB").save(
        ROOT / f"{name}_normal.webp", format="WEBP", quality=95, method=6
    )
    local = np.asarray(Image.fromarray(np.uint8(gray * 255)).filter(ImageFilter.GaussianBlur(radius=1.3)), dtype=np.float32) / 255.0
    detail = np.abs(gray - local)
    rough = np.clip((rough_min + rough_max) * .5 + detail * 1.4 - (gray - smooth) * .15, rough_min, rough_max)
    Image.fromarray(np.uint8(rough * 255), "L").save(
        ROOT / f"{name}_roughness.webp", format="WEBP", quality=95, method=6
    )
    print(f"Built {name}: {rgb.shape[1]}x{rgb.shape[0]}")
