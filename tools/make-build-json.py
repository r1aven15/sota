#!/usr/bin/env python3
"""Пишет build.json в ассеты APK: коммит, дата, хеши всех файлов.

build.json — отпечаток сборки: по нему оболочка (MainActivity) проверяет,
что assets никто не подменил, а по хешу файла можно доказать, из какого
коммита собран APK.
"""
import datetime, hashlib, json, os, sys

assets, commit, short = sys.argv[1], sys.argv[2], sys.argv[3]
MARK = "NK-2026-r1aven15-sota"

files = []
for root, _dirs, names in os.walk(assets):
    for n in names:
        full = os.path.join(root, n)
        rel = os.path.relpath(full, assets).replace(os.sep, "/")
        if rel == "build.json":
            continue
        files.append(rel)

data = {
    "app": "НУКЛОН",
    "author": "r1aven15",
    "mark": MARK,
    "copyright": "© 2026 НУКЛОН. Все права защищены.",
    "commit": commit,
    "commitShort": short,
    "builtAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "files": {
        f: hashlib.sha256(open(os.path.join(assets, f), "rb").read()).hexdigest()
        for f in sorted(files)
    },
}
with open(os.path.join(assets, "build.json"), "w", encoding="utf-8") as fh:
    fh.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
print("build.json:", short, len(files), "файлов")
