"""Reproduce the pinned Classic Shell XP-style toolbar assets (Python + Pillow)."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

from PIL import Image, __version__ as pillow_version

SOURCE = "https://www.classicshell.net/forum/download/file.php?id=4644"
POST = "https://www.classicshell.net/forum/viewtopic.php?f=8&t=5070"
EXPECTED = "54e03eb9d10f2cf82a59e828503c4a3c902b07c72a3c329bb793c3045380432c"
DESTINATION = Path(__file__).resolve().parents[3] / "content/themes/memory/winxp/toolbar"


def main():
    with urlopen(SOURCE, timeout=30) as response:
        archive = response.read(2 * 1024 * 1024)
    if sha256(archive).hexdigest() != EXPECTED:
        raise ValueError("Upstream archive changed; inspect it before updating the pinned checksum")
    manifest = {"source": SOURCE, "post": POST, "author": "AllNight", "posted": "2017-05-23", "description": "Fan recreation of XP Explorer toolbar icons; not certified original Microsoft extractions", "archive_sha256": EXPECTED, "conversion": "Pillow: largest ICO frame to RGBA PNG, no resizing", "pillow_version": pillow_version, "files": {}}
    with ZipFile(BytesIO(archive)) as source:
        icons = [name for name in source.namelist() if name.startswith("Windows XP Explorer Toolbar Icons/") and name.endswith(".ico")]
        if len(icons) != 46 or len({Path(name).name for name in icons}) != 46:
            raise ValueError("Unexpected upstream icon set")
        for name in sorted(icons):
            data = source.read(name)
            target = DESTINATION / "ico" / Path(name).name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            with Image.open(BytesIO(data)) as image:
                rgba = image.convert("RGBA")
                png = DESTINATION / "png" / (target.stem + ".png")
                png.parent.mkdir(parents=True, exist_ok=True)
                rgba.save(png, optimize=False, compress_level=9)
                manifest["files"][target.name] = {"sha256": sha256(data).hexdigest(), "size": list(rgba.size), "png_sha256": sha256(png.read_bytes()).hexdigest()}
        (DESTINATION / "UPSTREAM-README.txt").write_bytes(source.read("ReadMe!.txt"))
    (DESTINATION / "provenance.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Imported {len(icons)} ICOs and native-size PNGs to {DESTINATION}")


if __name__ == "__main__":
    main()
