# Prints the session file (.jsonl) of the Claude Code process running in a Herdr terminal,
# or nothing if none is found. The file may not exist yet: a session has none before its first message.
# Claude Code writes ~/.claude/sessions/<pid>.json ({pid, sessionId, cwd, ...}) for each running
# process, and Herdr starts terminals with HC_TERMINAL_ID=<address> in their environment.
# A second line gives how many other live Claude processes run the same conversation (several tabs
# started with `claude --continue` in one folder): they all write to one file, mixed together.
# Usage: python3 -I find_session.py <terminal address, e.g. t17>
import glob
import json
import os
import re
import subprocess
import sys



def environment(pid):
    """The process's environment as a list of NAME=value, or None when it is gone.
    Linux: /proc/<pid>/environ. macOS (no /proc): `ps eww` prints it after the command."""
    proc = f"/proc/{pid}/environ"
    if os.path.isdir("/proc/self"):
        try:
            with open(proc, "rb") as f:
                return f.read().decode("utf-8", "replace").split("\0")
        except FileNotFoundError:
            return None
    out = subprocess.run(["ps", "eww", "-o", "command=", "-p", str(pid)], capture_output=True, text=True, timeout=5).stdout
    return out.split() if out.strip() else None


terminal = sys.argv[1]
home = os.path.expanduser("~")
best = None
sessions = {}  # sessionId -> live pids
for path in glob.glob(os.path.join(home, ".claude", "sessions", "*.json")):
    try:
        with open(path, encoding="utf-8") as f:
            info = json.load(f)
        pid = int(info["pid"])
        env = environment(pid)
    except Exception:
        continue
    if env is None:
        continue  # a stale file: the process is gone
    sessions.setdefault(info.get("sessionId"), set()).add(pid)
    if f"HC_TERMINAL_ID={terminal}" not in env:
        continue
    project = re.sub(r"[^a-zA-Z0-9]", "-", info.get("cwd", ""))
    file = os.path.join(home, ".claude", "projects", project, f"{info.get('sessionId')}.jsonl")
    # Several processes in one terminal (a Claude started from another): keep the newest.
    if best is None or info.get("startedAt", 0) > best[0]:
        best = (info.get("startedAt", 0), file, info.get("sessionId"), pid)

if best:
    print(best[1])
    print(len(sessions.get(best[2], set()) - {best[3]}))
