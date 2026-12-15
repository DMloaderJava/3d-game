import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'assets' / 'textures'
OUT.mkdir(parents=True, exist_ok=True)

entries = []
for glb in sorted((ROOT / 'public' / 'assets').glob('*.glb')):
    data = glb.read_bytes()
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    if magic != b'glTF':
        continue
    offset = 12
    doc = None
    binary = b''
    while offset < length:
        chunk_len, chunk_type = struct.unpack_from('<II', data, offset)
        offset += 8
        chunk = data[offset:offset + chunk_len]
        offset += chunk_len
        if chunk_type == 0x4E4F534A:
            doc = json.loads(chunk.rstrip(b' \t\r\n\0'))
        elif chunk_type == 0x004E4942:
            binary = chunk
    if not doc:
        continue
    model_id = glb.stem
    image_paths = {}
    for index, image in enumerate(doc.get('images', [])):
        view_index = image.get('bufferView')
        if view_index is None:
            continue
        view = doc['bufferViews'][view_index]
        start = view.get('byteOffset', 0)
        end = start + view['byteLength']
        mime = image.get('mimeType', 'image/png')
        ext = 'png' if mime == 'image/png' else 'jpg'
        uri = OUT / f'{model_id}_{index}_{("color" if index == 0 else "orm" if index == 1 else "normal")}.{ext}'
        uri.write_bytes(binary[start:end])
        image_paths[index] = f'/assets/textures/{uri.name}'
    if image_paths:
        entries.append({
            'model': f'/assets/{glb.name}',
            'material': model_id,
            'maps': {
                'color': image_paths.get(0),
                'orm': image_paths.get(1),
                'normal': image_paths.get(2),
            },
        })

(ROOT / 'public' / 'assets' / 'texture-manifest.json').write_text(
    json.dumps({'version': 1, 'source': 'embedded-glb-extracted', 'entries': entries}, ensure_ascii=False, indent=2) + '\n',
    encoding='utf-8',
)
print(f'Extracted {sum(len(e["maps"]) for e in entries)} maps from {len(entries)} GLB materials')
