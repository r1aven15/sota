#!/usr/bin/env python3
"""Пишет build.json в ассеты APK: коммит, дата, хеши файлов."""
import datetime, hashlib, json, os, sys

assets, commit, short = sys.argv[1], sys.argv[2], sys.argv[3]
files = sorted(f for f in os.listdir(assets) if os.path.isfile(os.path.join(assets, f)))
data = {
    "app": "НУКЛОН",
    "author": "r1aven15",
    "copyright": "© 2026 НУКЛОН. Все права защищены.",
    "commit": commit,
    "commitShort": short,
    "builtAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "files": {f: hashlib.sha256(open(os.path.join(assets, f), "rb").read()).hexdigest() for f in files},
}
with open(os.path.join(assets, "build.json"), "w", encoding="utf-8") as fh:
    fh.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
print("build.json:", short, len(files), "файлов")
