#!/usr/bin/env python3
"""Извлекает ZPK из ZAB (после `zeus build --target band7`), ставит mode=preview
и добавляет deviceSource для Xiaomi Smart Band 7 (260..266) и Amazfit Band 7 (252..254)."""
import glob
import io
import json
import os
import sys
import zipfile

PLATFORMS = [
    {"name": "band7", "deviceSource": 252},
    {"name": "band7w", "deviceSource": 253},
    {"name": "band7_1", "deviceSource": 254},
    {"name": "l66", "deviceSource": 260},
    {"name": "l66w", "deviceSource": 261},
    {"name": "l66_1", "deviceSource": 262},
    {"name": "l66w_2", "deviceSource": 263},
    {"name": "l66_3", "deviceSource": 264},
    {"name": "l66_4", "deviceSource": 265},
    {"name": "l66_5", "deviceSource": 266},
]


def patch_inner_zip(zip_bytes: bytes) -> bytes:
    out_buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zin, zipfile.ZipFile(
        out_buf, "w", zipfile.ZIP_DEFLATED
    ) as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            if info.filename == "app.json":
                manifest = json.loads(data.decode("utf-8"))
                manifest["platforms"] = PLATFORMS
                if "packageInfo" in manifest:
                    manifest["packageInfo"]["mode"] = "preview"
                data = json.dumps(manifest, ensure_ascii=False).encode("utf-8")
            zout.writestr(info.filename, data)
    return out_buf.getvalue()


def main():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    if len(sys.argv) >= 2:
        zab_path = sys.argv[1]
    else:
        found = sorted(glob.glob(os.path.join(script_dir, "dist", "*.zab")))
        if not found:
            print("Не найден .zab в watch/dist/. Сначала выполните: zeus build --target band7", file=sys.stderr)
            sys.exit(1)
        zab_path = found[-1]

    out_zpk = (
        sys.argv[2]
        if len(sys.argv) >= 3
        else os.path.join(script_dir, "dist", "ExamElfPlus-watch.zpk")
    )

    with zipfile.ZipFile(zab_path, "r") as zab:
        zpk_name = [n for n in zab.namelist() if n.endswith(".zpk")][0]
        raw_zpk = zab.read(zpk_name)

    with zipfile.ZipFile(io.BytesIO(raw_zpk), "r") as zpk_in, zipfile.ZipFile(
        out_zpk, "w", zipfile.ZIP_DEFLATED
    ) as zpk_out:
        for info in zpk_in.infolist():
            if info.filename.endswith(".zip"):
                zpk_out.writestr(info.filename, patch_inner_zip(zpk_in.read(info.filename)))
            else:
                zpk_out.writestr(info.filename, zpk_in.read(info.filename))

    print(f"Готово: {out_zpk} ({os.path.getsize(out_zpk)} байт)")


if __name__ == "__main__":
    main()
