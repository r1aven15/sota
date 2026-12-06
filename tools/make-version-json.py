#!/usr/bin/env python3
"""Пишет version.json: последняя версия для проверки обновлений без GitHub API."""
import datetime, json, sys

path, ver, tag = sys.argv[1], sys.argv[2], sys.argv[3]
data = {
    "app": "НУКЛОН",
    "version": ver,
    "tag": tag,
    "apk": "https://github.com/r1aven15/sota/releases/download/%s/nuklon-debug.apk" % tag,
    "page": "https://r1aven15.github.io/sota/",
    "updatedAt": datetime.date.today().isoformat(),
}
with open(path, "w", encoding="utf-8") as fh:
    fh.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
print("version.json:", ver, tag)
