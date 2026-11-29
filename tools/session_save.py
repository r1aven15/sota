#!/usr/bin/env python3
"""Снимок сессии агента: расшифровка переписки + HANDOFF в ветку agent-sessions.

Режимы:
  --local                текущая (последняя) локальная сессия песочницы
  --id <conversation>    конкретная сессия; если локально её нет — скачать из облака
  --recent N --days D    все свежие сессии этого проекта (для cron)
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

BRANCH = "agent-sessions"
API = "https://app.all-hands.dev/api/v1"
WORKSPACE_TAG = "/workspace/project"
MAX_CMD = 400
MAX_OBS = 500
MAX_MSG = 12000

SECRET_RE = [
    re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"github_pat_[A-Za-z0-9_]{20,}"),
    re.compile(r"sk-[A-Za-z0-9]{20,}"),
    re.compile(r"AKIA[0-9A-Z]{16}"),
    re.compile(r"xox[baprs]-[A-Za-z0-9-]{10,}"),
    re.compile(r"Bearer\s+[A-Za-z0-9._-]{20,}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----", re.S),
    re.compile(r"(?i)\b(storePassword|keyPassword|password|passwd|api[_-]?key|secret|token)\s*=\s*\S+"),
]


def redact(text: str) -> str:
    for rx in SECRET_RE:
        text = rx.sub(lambda m: m.group(0).split("=")[0] + "=<redacted>" if "=" in m.group(0) else "<redacted>", text)
    return text


def sh(cmd, cwd=None, check=True):
    return subprocess.run(cmd, cwd=cwd, check=check, capture_output=True, text=True)


def repo_root() -> Path:
    return Path(sh(["git", "rev-parse", "--show-toplevel"]).stdout.strip())


def conv_root() -> Path:
    return Path(os.environ.get("OH_CONVERSATIONS_PATH", "/var/openhands/conversations"))


def api_key() -> str | None:
    return os.environ.get("OPENHANDS_API_KEY") or os.environ.get("OPENHANDS_CLOUD_API_KEY")


def api_get(path: str, key: str):
    req = urllib.request.Request(f"{API}{path}", headers={"Authorization": f"Bearer {key}", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


def api_list(path: str, key: str) -> list[dict]:
    d = api_get(path, key)
    return d.get("items", []) if isinstance(d, dict) else d


def newest_local() -> Path | None:
    dirs = [p for p in conv_root().iterdir() if (p / "meta.json").exists()] if conv_root().exists() else []
    return max(dirs, key=lambda p: (p / "meta.json").stat().st_mtime) if dirs else None


def local_dir(conv_id: str) -> Path | None:
    p = conv_root() / conv_id
    return p if (p / "meta.json").exists() else None


def download(conv_id: str, key: str) -> Path:
    tmp = Path(tempfile.mkdtemp(prefix=f"conv-{conv_id[:8]}-"))
    req = urllib.request.Request(f"{API}/app-conversations/{conv_id}/download", headers={"Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(req, timeout=600) as r, open(tmp / "t.zip", "wb") as f:
        shutil.copyfileobj(r, f)
    with zipfile.ZipFile(tmp / "t.zip") as z:
        z.extractall(tmp)
    (tmp / "t.zip").unlink()
    return tmp


def text_blocks(content) -> str:
    out = []
    for block in content or []:
        if isinstance(block, dict):
            out.append(block.get("text") or block.get("content") or "")
        elif isinstance(block, str):
            out.append(block)
    return "\n".join(x for x in out if x)


def clip(s: str, n: int) -> str:
    s = (s or "").strip()
    return s if len(s) <= n else s[:n].rstrip() + f"\n… (обрезано, всего {len(s)} симв.)"


def load_events(d: Path) -> list[dict]:
    base = d / "events" if (d / "events").is_dir() else d
    events = []
    for f in sorted(base.glob("event[-_]*.json")):
        try:
            events.append(json.loads(f.read_text(encoding="utf-8")))
        except json.JSONDecodeError:
            continue
    return events


def render(events: list[dict], meta: dict) -> tuple[str, int]:
    turns = sum(
        1 for e in events
        if e.get("kind") == "MessageEvent" and text_blocks((e.get("llm_message") or {}).get("content")).strip()
    )
    lines = [
        f"# {meta.get('title') or 'сессия'}",
        "",
        f"- conversation: `{meta.get('id')}`",
        f"- модель: `{meta.get('llm_model') or '—'}`",
        f"- создана: {meta.get('created_at')}, обновлена: {meta.get('updated_at')}",
        f"- событий: {len(events)}, сообщений: {turns}",
        "",
    ]
    for e in events:
        kind = e.get("kind")
        ts = (e.get("timestamp") or "")[11:16]
        if kind == "MessageEvent":
            msg = e.get("llm_message") or {}
            role = msg.get("role") or e.get("source")
            body = text_blocks(msg.get("content"))
            if not body.strip():
                continue
            lines += [f"## {ts} {role}", "", clip(redact(body), MAX_MSG), ""]
        elif kind == "ActionEvent":
            tool = e.get("tool_name") or ""
            act = e.get("action") or {}
            akind = act.get("kind", "")
            if tool == "terminal":
                body = "$ " + clip(redact(act.get("command", "")), MAX_CMD)
            elif tool == "file_editor":
                body = f"file_editor {act.get('command')} {act.get('path')}"
                detail = act.get("new_str") or act.get("file_text") or ""
                if detail:
                    body += "\n" + clip(redact(detail), MAX_CMD)
            elif tool == "task_tracker":
                body = "task_tracker " + str(act.get("command"))
            elif tool == "finish":
                body = "finish: " + clip(redact(str(act.get("message", ""))), MAX_MSG)
            elif tool == "invoke_skill":
                body = f"skill {act.get('name')}"
            else:
                body = f"{tool} {akind} " + clip(redact(json.dumps(act, ensure_ascii=False)), MAX_CMD)
            lines += [f"### {ts} → {tool}", "", "```", body, "```", ""]
        elif kind == "ObservationEvent":
            obs = e.get("observation") or {}
            text = text_blocks(obs.get("content")) or obs.get("text") or ""
            code = obs.get("exit_code")
            head = f"← {e.get('tool_name')}" + (f" (exit {code})" if code is not None else "")
            lines += [f"{head}", "", "```", clip(redact(text), MAX_OBS), "```", ""]
        elif kind == "AgentErrorEvent":
            lines += [f"### {ts} !! ошибка инструмента", "", "```", clip(redact(str(e.get("error"))), MAX_OBS), "```", ""]
        elif kind == "Condensation":
            body = e.get("summary") or text_blocks(e.get("content")) or json.dumps(e, ensure_ascii=False)[:MAX_OBS]
            lines += [f"### {ts} ~ сжатие истории", "", clip(redact(str(body)), MAX_MSG), ""]
    return "\n".join(lines), turns


def build_digest(events: list[dict], meta: dict) -> str:
    """Короткая выжимка: сообщения человека, итоги агента, последние действия."""
    lines = [
        f"# {meta.get('title') or 'сессия'} — выжимка",
        "",
        f"- conversation: `{meta.get('id')}`",
        f"- создана: {meta.get('created_at')}, обновлена: {meta.get('updated_at')}",
        f"- полная расшифровка: `{meta.get('_transcript')}`",
        "",
    ]
    for e in events:
        kind = e.get("kind")
        ts = (e.get("timestamp") or "")[11:16]
        if kind == "MessageEvent":
            msg = e.get("llm_message") or {}
            body = text_blocks(msg.get("content")).strip()
            if not body:
                continue
            role = msg.get("role") or e.get("source")
            limit = MAX_MSG if role == "user" else 1500
            lines += [f"## {ts} {role}", "", clip(redact(body), limit), ""]
        elif kind == "ActionEvent" and e.get("tool_name") == "finish":
            lines += [f"## {ts} итог агента", "", clip(redact(str((e.get("action") or {}).get("message", ""))), 6000), ""]
    actions = [e for e in events if e.get("kind") == "ActionEvent" and e.get("tool_name") != "finish"]
    if actions:
        lines += ["## Последние действия", ""]
        for e in actions[-25:]:
            act = e.get("action") or {}
            detail = act.get("command") or act.get("path") or ""
            lines.append(f"- {(e.get('timestamp') or '')[11:16]} {e.get('tool_name')}: {clip(redact(str(detail)), 120)}")
    return "\n".join(lines) + "\n"


def worktree(repo: Path) -> Path:
    wt = Path(tempfile.mkdtemp(prefix="sessions-wt-"))
    wt.rmdir()
    has_branch = sh(["git", "ls-remote", "--exit-code", "--heads", "origin", BRANCH], cwd=repo, check=False).returncode == 0
    if has_branch:
        sh(["git", "fetch", "-q", "origin", BRANCH], cwd=repo)
        sh(["git", "worktree", "add", "-q", "-B", BRANCH, str(wt), f"origin/{BRANCH}"], cwd=repo)
    else:
        sh(["git", "worktree", "add", "-q", "--detach", str(wt), "HEAD"], cwd=repo)
        sh(["git", "checkout", "-q", "--orphan", BRANCH], cwd=wt)
        for p in list(wt.iterdir()):
            if p.name != ".git":
                shutil.rmtree(p) if p.is_dir() else p.unlink()
    return wt


def update_index(wt: Path, sessions: list[dict]):
    rows = ["# Сессии проекта НУКЛОН", "", "| дата | сессия | сообщений | выжимка | полная расшифровка |", "|---|---|---|---|---|"]
    for s in sorted(sessions, key=lambda x: x["created"], reverse=True):
        dig = Path(s["file"]).stem + ".digest.md"
        rows.append(f"| {s['created'][:10]} | {s['title'][:70]} | {s['turns']} | [{dig}]({dig}) | [{s['file']}]({s['file']}) |")
    (wt / "sessions").mkdir(exist_ok=True)
    (wt / "sessions" / "index.md").write_text("\n".join(rows) + "\n", encoding="utf-8")


def load_state(wt: Path) -> dict:
    p = wt / "sessions" / ".state.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def save_state(wt: Path, state: dict):
    (wt / "sessions").mkdir(exist_ok=True)
    (wt / "sessions" / ".state.json").write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")


def index_entries(wt: Path) -> list[dict]:
    out = []
    for f in sorted((wt / "sessions").glob("*.md")):
        if f.name == "index.md" or f.name.endswith(".digest.md"):
            continue
        head = f.read_text(encoding="utf-8").splitlines()
        title = head[0].lstrip("# ").strip() if head else f.stem
        turns = 0
        for line in head[:12]:
            if line.startswith("- событий:"):
                turns = int(re.search(r"сообщений: (\d+)", line).group(1)) if "сообщений:" in line else 0
        out.append({"created": f.stem[:10], "title": title, "turns": turns, "file": f.name})
    return out


MARKERS = ("r1aven15/sota", "нуклон", "nuklon", "super3dtank")


def write_session(wt: Path, conv_id: str, meta: dict, events: list[dict], repo: Path, require_marker: bool = False) -> str | None:
    text, turns = render(events, meta)
    if require_marker and not any(m in text.lower() for m in MARKERS):
        return None
    created = (meta.get("created_at") or dt.datetime.now().isoformat())[:10]
    name = f"{created}_{conv_id[:8]}.md"
    (wt / "sessions").mkdir(exist_ok=True)
    (wt / "sessions" / name).write_text(text, encoding="utf-8")
    meta["_transcript"] = name
    (wt / "sessions" / (Path(name).stem + ".digest.md")).write_text(build_digest(events, meta), encoding="utf-8")
    handoff = repo / "HANDOFF.md"
    if handoff.exists():
        shutil.copyfile(handoff, wt / "HANDOFF.md")
    state = load_state(wt)
    state[conv_id] = meta.get("updated_at")
    save_state(wt, state)
    update_index(wt, index_entries(wt))
    return name


def commit(wt: Path, msg: str) -> bool:
    sh(["git", "add", "-A"], cwd=wt)
    if sh(["git", "status", "--porcelain"], cwd=wt).stdout.strip() == "":
        return False
    sh(["git", "-c", "user.name=openhands", "-c", "user.email=openhands@all-hands.dev", "commit", "-q", "-m", msg], cwd=wt)
    sh(["git", "push", "-q", "origin", f"HEAD:{BRANCH}"], cwd=wt)
    return True


def meta_for(conv_id: str, d: Path, cloud: dict | None) -> dict:
    meta = json.loads((d / "meta.json").read_text(encoding="utf-8")) if (d / "meta.json").exists() else {}
    meta["id"] = conv_id
    if cloud:
        meta.setdefault("title", cloud.get("title"))
        meta["updated_at"] = cloud.get("updated_at") or meta.get("updated_at")
        meta.setdefault("created_at", cloud.get("created_at"))
        meta.setdefault("llm_model", cloud.get("llm_model"))
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--local", action="store_true")
    ap.add_argument("--id")
    ap.add_argument("--recent", type=int)
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--list", nargs="?", type=int, const=25, help="показать последние сессии аккаунта")
    ap.add_argument("--no-push", action="store_true")
    args = ap.parse_args()

    repo = repo_root()
    key = api_key()

    if args.list:
        if not key:
            print("нужен OPENHANDS_API_KEY")
            return 1
        for it in api_list(f"/app-conversations/search?limit={args.list}", key):
            ws = (it.get("tags") or {}).get("archiveworkspacepath") or "-"
            print(f"{it['id']}  {(it.get('updated_at') or '')[:16]}  {ws:18}  {(it.get('title') or '')[:60]}")
        return 0
    wt = worktree(repo)
    saved = []
    try:
        targets: list[tuple[str, Path | None, dict | None]] = []
        if args.recent:
            if not key:
                print("нет OPENHANDS_API_KEY — облачный бэкап пропущен")
                return 0
            since = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=args.days)
            for it in api_list(f"/app-conversations/search?limit={args.recent}", key):
                if (it.get("tags") or {}).get("archiveworkspacepath") != WORKSPACE_TAG:
                    continue
                upd = it.get("updated_at") or ""
                if upd and dt.datetime.fromisoformat(upd.replace("Z", "+00:00")) < since:
                    continue
                targets.append((it["id"], local_dir(it["id"]), it))
        else:
            cid = args.id
            d = None
            if cid:
                d = local_dir(cid)
            else:
                d = newest_local()
                cid = json.loads((d / "meta.json").read_text(encoding="utf-8"))["id"] if d else None
            if not cid:
                print("сессия не найдена")
                return 1
            targets.append((cid, d, None))

        state = load_state(wt)
        for cid, d, cloud in targets:
            if cloud and state.get(cid) == cloud.get("updated_at"):
                print(f"= {cid} без изменений")
                continue
            tmp = None
            if d is None:
                if not key:
                    print(f"! {cid}: нет локальной копии и нет API-ключа")
                    continue
                tmp = download(cid, key)
                d = tmp
            meta = meta_for(cid, d, cloud)
            events = load_events(d)
            if not events:
                print(f"! {cid}: пустая история")
                continue
            name = write_session(wt, cid, meta, events, repo, require_marker=bool(args.recent))
            if name is None:
                state[cid] = meta.get("updated_at")
                save_state(wt, state)
                print(f"- {cid} не про этот проект, пропуск")
                continue
            saved.append((cid, name))
            print(f"+ {cid} → sessions/{name}")
            if tmp:
                shutil.rmtree(tmp, ignore_errors=True)

        if saved and not args.no_push:
            msg = "Сессии: " + ", ".join(n for _, n in saved) if len(saved) <= 3 else f"Сессии: +{len(saved)}"
            if commit(wt, msg):
                print(f"запушено в ветку {BRANCH}")
            else:
                print("изменений нет")
    finally:
        sh(["git", "worktree", "remove", "--force", str(wt)], cwd=repo, check=False)
        shutil.rmtree(wt, ignore_errors=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
