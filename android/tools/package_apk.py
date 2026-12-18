#!/usr/bin/env python3
"""Assemble / inspect the APK using only the Python standard library.

The offline build uses this helper instead of Gradle / zip / apksigner's
packaging because:

  * aapt2 link emits the compiled manifest, resources.arsc and res/ assets;
  * d8 emits classes.dex separately;
  * resources.arsc MUST stay uncompressed (ZIP_STORED) and 4-byte aligned for
    Android 11+ (targetSdk 30+), so we copy aapt2's entries preserving their
    compression method instead of re-zipping everything.

Usage:
  python package_apk.py build <base.apk> <dex_dir> <out.apk>
  python package_apk.py list <apk>

Deterministic output: entry timestamps are normalised to 2026-01-01 00:00:00
so repeated builds of unchanged sources produce byte-identical APKs.
"""
from __future__ import annotations

import os
import sys
import zipfile

FIXED_TIME = (2026, 1, 1, 0, 0, 0)
FORCE_STORED = {"resources.arsc"}
DEX_RE = ("classes.dex", "classes2.dex", "classes3.dex", "classes4.dex", "classes5.dex")


def fail(message: str) -> None:
    print(f"[package_apk] 错误：{message}", file=sys.stderr)
    sys.exit(1)


def read_entries(apk: str) -> list[tuple[str, bytes, int]]:
    if not os.path.isfile(apk):
        fail(f"找不到输入 APK：{apk}")
    entries: list[tuple[str, bytes, int]] = []
    with zipfile.ZipFile(apk, "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            data = zf.read(info.filename)
            compress = info.compress_type
            if info.filename in FORCE_STORED:
                compress = zipfile.ZIP_STORED
            entries.append((info.filename, data, compress))
    return entries


def cmd_build(base_apk: str, dex_dir: str, out_apk: str) -> None:
    if not os.path.isdir(dex_dir):
        fail(f"找不到 dex 目录：{dex_dir}")
    entries = read_entries(base_apk)
    names = [name for name, _, _ in entries]
    for required in ("AndroidManifest.xml", "resources.arsc"):
        if required not in names:
            fail(f"aapt2 产物缺少 {required}，无法打包")

    dex_names = [d for d in DEX_RE if os.path.isfile(os.path.join(dex_dir, d))]
    if not dex_names:
        fail(f"dex 目录中没有 classes.dex：{dex_dir}")
    for name in dex_names:
        with open(os.path.join(dex_dir, name), "rb") as fh:
            data = fh.read()
        entries.append((name, data, zipfile.ZIP_DEFLATED))

    os.makedirs(os.path.dirname(os.path.abspath(out_apk)), exist_ok=True)
    with zipfile.ZipFile(out_apk, "w", allowZip64=True) as zf:
        for name, data, compress in entries:
            info = zipfile.ZipInfo(name, FIXED_TIME)
            info.compress_type = compress
            info.create_system = 0
            info.external_attr = 0o600 << 16
            zf.writestr(info, data)

    print(f"[package_apk] 已生成 {out_apk}")
    for name, data, compress in entries:
        method = "stored" if compress == zipfile.ZIP_STORED else "deflated"
        print(f"  {method:8s} {len(data):8d}  {name}")


def cmd_list(apk: str) -> None:
    if not os.path.isfile(apk):
        fail(f"找不到 APK：{apk}")
    print(f"[package_apk] 检查 {apk}（{os.path.getsize(apk)} bytes）")
    with zipfile.ZipFile(apk, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            fail(f"ZIP 校验失败：{bad}")
        names = set()
        stored_arsc = False
        for info in zf.infolist():
            if info.is_dir():
                continue
            names.add(info.filename)
            method = "stored" if info.compress_type == zipfile.ZIP_STORED else "deflated"
            if info.filename == "resources.arsc":
                stored_arsc = info.compress_type == zipfile.ZIP_STORED
            print(f"  {method:8s} {info.file_size:8d} -> {info.compress_size:8d}  {info.filename}")
    required = ["AndroidManifest.xml", "resources.arsc", "classes.dex"]
    missing = [r for r in required if r not in names]
    if missing:
        fail("APK 缺少必需条目：" + ", ".join(missing))
    if not stored_arsc:
        fail("resources.arsc 必须为 stored（未压缩），否则 Android 11+ 无法安装")
    if not any(n.startswith("res/") for n in names):
        fail("APK 中没有任何 res/ 资源")
    if not any(n.startswith("META-INF/") for n in names):
        fail("APK 中没有 META-INF/ 签名文件（v1 签名缺失？）")
    print("[package_apk] 条目检查通过：classes.dex / AndroidManifest.xml / resources.arsc(stored) / res/ / META-INF/ 均存在")


def main(argv: list[str]) -> None:
    if len(argv) == 5 and argv[1] == "build":
        cmd_build(argv[2], argv[3], argv[4])
        return
    if len(argv) == 3 and argv[1] == "list":
        cmd_list(argv[2])
        return
    print(__doc__)
    sys.exit(2)


if __name__ == "__main__":
    main(sys.argv)
