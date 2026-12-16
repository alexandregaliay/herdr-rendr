# Prints a Claude Code session (.jsonl) cut down to what the chat view draws:
# user / assistant / ai-title lines, long strings shortened, plus the few facts the view shows
# (model, effort, branch, token usage, durations, permission mode, cost).
# Images (stored inline as base64) are written once to <image dir>/<hash>.<ext> and replaced by
# {"type": "image", "path": ..., "w": ..., "h": ...}, the path relative to the Herdr app's folder.
# Prompts, answers and the files Claude writes or edits stay whole: the view shows them in full.
# Usage: python3 -I slim.py <session.jsonl> <app home>
import base64
import hashlib
import json
import os
import struct
import sys

LIMIT = 8000  # characters kept per string, in tool output and other tool inputs
WHOLE = ("Write", "Edit", "MultiEdit")  # tools whose input is kept whole
IMG_REL = "data/rendr/img"  # under the app home: image() paths are relative to it
IMG_KEEP = 400  # cached images kept (the oldest go first)
EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}

app_home = sys.argv[2] if len(sys.argv) > 2 else None
img_dir = os.path.join(app_home, IMG_REL) if app_home else None


def size_of(data):
    """(width, height) of a PNG, GIF, JPEG or WebP, or None."""
    try:
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", data[16:24])
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", data[6:10])
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            kind = data[12:16]
            if kind == b"VP8X":
                return 1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little")
            if kind == b"VP8L":
                b = int.from_bytes(data[21:25], "little")
                return 1 + (b & 0x3FFF), 1 + ((b >> 14) & 0x3FFF)
            if kind == b"VP8 ":
                w, h = struct.unpack("<HH", data[26:30])
                return w & 0x3FFF, h & 0x3FFF
        if data[:2] == b"\xff\xd8":
            i = 2
            while i + 9 < len(data):
                if data[i] != 0xFF:
                    i += 1
                    continue
                marker = data[i + 1]
                if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    h, w = struct.unpack(">HH", data[i + 5:i + 9])
                    return w, h
                i += 2 + struct.unpack(">H", data[i + 2:i + 4])[0]
    except (struct.error, IndexError):
        pass
    return None


def save_image(block):
    """The image block, written to the cache, as {"type": "image", "path", "w", "h"}."""
    src = block.get("source") or {}
    if not img_dir or src.get("type") != "base64" or not src.get("data"):
        return {"type": "image"}
    try:
        data = base64.b64decode(src["data"])
    except ValueError:
        return {"type": "image"}
    wh = size_of(data)
    name = hashlib.sha1(data).hexdigest()[:20] + "." + EXT.get(src.get("media_type"), "png")
    path = os.path.join(img_dir, name)
    if os.path.exists(path):
        os.utime(path)  # still shown: keep it among the newest for the cache cleanup
    else:
        os.makedirs(img_dir, exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    out = {"type": "image", "path": f"{IMG_REL}/{name}"}
    if wh:
        out["w"], out["h"] = wh
    return out


def cut(v, whole=False):
    if isinstance(v, str):
        return v if whole or len(v) <= LIMIT else v[:LIMIT] + "\n… (truncated)"
    if isinstance(v, list):
        return [cut(x, whole) for x in v]
    if isinstance(v, dict):
        if v.get("type") == "image":
            return save_image(v)
        return {k: cut(x, whole) for k, x in v.items()}
    return v


def slim(content):
    if isinstance(content, str):
        return content  # a prompt
    if not isinstance(content, list):
        return cut(content)
    out = []
    for b in content:
        if not isinstance(b, dict) or b.get("type") == "text":
            out.append(b)  # prompts and answers, whole
        elif b.get("type") == "tool_use" and b.get("name") in WHOLE:
            out.append({**b, "input": cut(b.get("input"), whole=True)})
        elif b.get("type") == "thinking":
            out.append({"type": "thinking"})  # the view shows that it thought, not what
        else:
            out.append(cut(b))
    return out


def usage(u):
    """The tokens in the context window at that answer, and the answer's own."""
    if not isinstance(u, dict):
        return None
    ctx = sum(u.get(k) or 0 for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
    return {"context": ctx, "output": u.get("output_tokens") or 0}


def result_facts(r):
    """What a Bash result says beyond its text: interrupted, and Claude Code's reading of the exit code."""
    if not isinstance(r, dict):
        return None
    keep = {k: r[k] for k in ("interrupted", "returnCodeInterpretation") if r.get(k)}
    return keep or None


out = sys.stdout
with open(sys.argv[1], encoding="utf-8", errors="replace") as f:
    for line in f:
        if not line.strip():
            continue
        try:
            d = json.loads(line)
        except ValueError:
            continue
        t = d.get("type")
        if t == "ai-title":
            rec = {"type": t, "aiTitle": d.get("aiTitle")}
        elif t in ("user", "assistant"):
            rec = {k: d.get(k) for k in ("type", "isSidechain", "isMeta", "uuid", "timestamp", "gitBranch") if d.get(k) is not None}
            msg = d.get("message") or {}
            rec["message"] = {"content": slim(msg.get("content"))}
            if t == "assistant":
                for k in ("effort", "thinkingDurationMs"):
                    if d.get(k) is not None:
                        rec[k] = d[k]
                if msg.get("model"):
                    rec["model"] = msg["model"]
                u = usage(msg.get("usage"))
                if u:
                    rec["usage"] = u
            else:
                if d.get("permissionMode"):
                    rec["permissionMode"] = d["permissionMode"]
                facts = result_facts(d.get("toolUseResult"))
                if facts:
                    rec["result"] = facts
        elif t == "permission-mode" and d.get("permissionMode"):
            rec = {"type": t, "permissionMode": d["permissionMode"]}
        elif t == "system" and d.get("subtype") == "turn_duration" and d.get("durationMs"):
            rec = {"type": "turn", "durationMs": d["durationMs"]}
        elif t == "cost-state" and d.get("totalCostUSD") is not None:
            rec = {"type": "cost", "totalCostUSD": d["totalCostUSD"]}
        else:
            continue
        out.write(json.dumps(rec, ensure_ascii=False) + "\n")

# The session's sub-agents (Agent / Task calls), from <session>/subagents/agent-<id>.meta.json:
# which call started each, its type and description, and whether it finished. Not for a
# sub-agent's own transcript (it lives in that folder already).
session = sys.argv[1]
if os.path.basename(os.path.dirname(session)) == "subagents":
    try:  # a sub-agent's own transcript: say whether it finished, from its .meta.json
        with open(os.path.splitext(session)[0] + ".meta.json", encoding="utf-8") as m:
            out.write(json.dumps({"type": "self", "finished": bool(json.load(m).get("finished"))}) + "\n")
    except (OSError, ValueError):
        pass
else:
    sub_dir = os.path.join(os.path.splitext(session)[0], "subagents")
    subs = []
    if os.path.isdir(sub_dir):
        for n in sorted(os.listdir(sub_dir)):
            if not (n.startswith("agent-") and n.endswith(".meta.json")):
                continue
            try:
                with open(os.path.join(sub_dir, n), encoding="utf-8") as m:
                    meta = json.load(m)
            except (OSError, ValueError):
                continue
            transcript = os.path.join(sub_dir, n[: -len(".meta.json")] + ".jsonl")
            if meta.get("toolUseId") and os.path.exists(transcript):
                subs.append({"toolUseId": meta["toolUseId"], "file": transcript, "agentType": meta.get("agentType"),
                             "description": meta.get("description"), "finished": bool(meta.get("finished"))})
    if subs:
        out.write(json.dumps({"type": "subagents", "list": subs}, ensure_ascii=False) + "\n")

# Keep the image cache small: the oldest files go once there are more than IMG_KEEP.
if img_dir and os.path.isdir(img_dir):
    try:
        files = sorted((os.path.join(img_dir, n) for n in os.listdir(img_dir) if not n.endswith(".tmp")), key=os.path.getmtime)
        for p in files[:-IMG_KEEP]:
            os.remove(p)
    except OSError:
        pass
