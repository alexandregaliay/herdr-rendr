// Rendr: shows a Claude Code session as chat blocks (prompts, Markdown answers,
// tool calls with diffs and output), read from the session file Claude Code writes under
// ~/.claude/projects/<cwd>/<session>.jsonl. Read-only: you still type in the Claude terminal.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView } from "gpui-base";
import { exec, hc, appHome, watchFolder, home, panes, focused, window, theme, settings, props, checking, run, notify, closeOverlay, nextCommand, shared, setShared, layout } from "herdr";
import { shinyLogo } from "./logo.js";
import { selectedMarkdown } from "./selection.js";

const MAX_ITEMS = 300;        // only the last N blocks are drawn
const MAX_LINES = 40;         // lines shown in an expanded tool block
const OPEN_BY_DEFAULT = new Set(["Edit", "MultiEdit", "Write"]);
const NAME = "Rendr";
const FADE = 150; // ms: hover fade of the answer frame and its copy button
// Changes with every saved version of this file. A hot reload stops a copy's timers and tasks but
// can keep the copy, so render restarts them when it sees a new version.
const BUILD = `${Date.now()}-${Math.random()}`;
// Set just before a split: the new pane takes this share of the Claude pane's place (Herdr's split
// halves, so the new copy moves its divider once it knows its width).
const RESIZE = "rendr.resize", SHARE = 0.6;
// Panes already given their name, so each is renamed once only (a cheap guard against rename loops).
const RENAMED = "rendr.renamed";
// Cmd+C inside Rendr copies a selection as the Markdown it was rendered from (headings,
// lists, **bold**, `code`, links), not as the plain text the TextView would copy. The binding sits
// on TextView's own depth, added after it, so it wins. The key context is only there while a
// Markdown selection is: without one, the usual copy runs. Never propagate the action instead: it
// would reach Herdr's root, which runs it as a command and reports "unknown command".
const COPY_MD = "rendr::CopyMarkdown", COPY_CONTEXT = "RendrSelection";
let keysBound = false; // the keymap is the whole app's: one binding serves every open copy
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

// Write / Edit calls on Markdown files: shown as a collapsed card with a Markdown icon, not raw.
const isMarkdownFile = (item) => ["Write", "Edit", "MultiEdit"].includes(item.name) && /\.(md|markdown|mdx)$/i.test(item.input?.file_path ?? "");
// Write / Edit calls on these code files: also collapsed, with a code icon and the language's name.
// `fence` is the code block's language tag when the file is shown whole.
const CODE_LANGS = {
  py: { name: "Python", fence: "python" },
  pyw: { name: "Python", fence: "python" },
};
const codeLang = (item) => {
  if (!["Write", "Edit", "MultiEdit"].includes(item.name)) return null;
  const ext = (item.input?.file_path ?? "").match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return ext ? CODE_LANGS[ext] ?? null : null;
};
// A fenced block longer than any backtick run inside the text, so the text shows whole and raw.
const fenced = (lang, raw) => {
  const fence = "`".repeat(Math.max(3, ...[...raw.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}${lang}\n${raw}\n${fence}`;
};
const isClaude = (p) => p && p.terminal && (p.app === "claude-code" || p.program?.key === "claude");
// Claude still running: Herdr keeps `app` on the terminal after Claude exits (the shell is back),
// only its reported status goes back to null.
const isRunning = (p) => isClaude(p) && p.status != null;
const tilde = (s) => (typeof s === "string" ? s.replace(home(), "~") : s);
const alpha = (c, a) => (typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c + a : c);

function tagged(text, tag) {
  const m = text.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1].trim() : null;
}

// A user string becomes a prompt, a slash command, a shell command or a note (or nothing).
function userItem(raw) {
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!text) return null;
  const cmd = tagged(text, "command-name");
  if (cmd) return { kind: "command", text: [cmd, tagged(text, "command-args")].filter(Boolean).join(" ") };
  const out = tagged(text, "local-command-stdout") ?? tagged(text, "bash-stdout");
  if (out !== null) return out ? { kind: "note", text: out } : null;
  const bash = tagged(text, "bash-input");
  if (bash) return { kind: "command", text: `! ${bash}` };
  if (/^<(local-command-|bash-std|command-message)/.test(text)) return null;
  if (/^\[Request interrupted/.test(text)) return { kind: "note", text: "Interrupted" };
  return { kind: "user", text };
}

function resultText(c) {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => (b.type === "text" ? b.text : "")).filter(Boolean).join("\n");
  return "";
}

// Images slim.py saved to the cache ({path, w, h}); one it couldn't save has no path.
const imagesIn = (c) => (Array.isArray(c) ? c.filter((b) => b?.type === "image" && b.path) : []);

// 0.4s, 12s, 1m 56s, 1h 2m
function fmtDur(ms) {
  if (!(ms >= 0)) return "";
  const s = ms / 1000;
  if (s < 10) return `${s.toFixed(1)}s`;
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${Math.round(s - m * 60)}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// 940, 8.4k, 84k, 1.2M
const fmtTok = (n) => (n < 1000 ? `${n}` : n < 10000 ? `${(n / 1000).toFixed(1)}k` : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);

// claude-opus-5-5 → Opus 5.5, claude-sonnet-5-5-20261001 → Sonnet 5.5; anything else as it is.
function modelName(id) {
  const m = String(id ?? "").match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i);
  if (!m) return id ? String(id) : "";
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}${m[4] ? " (1M)" : ""}`;
}

const PERMISSION_MODES = { default: "Ask", acceptEdits: "Accept edits", plan: "Plan", bypassPermissions: "Bypass", auto: "Auto", dontAsk: "Don't ask" };

// "Exit code 2\n…" (the tool result's text when a command fails), else null.
const exitCode = (r) => (r?.error ? Number(r.text.match(/^(?:Error: )?Exit code (\d+)/)?.[1]) || null : null);

// `sub`: a sub-agent's own transcript, where every line is a sidechain one.
function parse(text, sub = false) {
  const items = [], results = {}, started = {}, subs = {};
  const meta = { model: null, effort: null, branch: null, context: null, mode: null, cost: null };
  let title = null;
  const time = (d) => (d.timestamp ? Date.parse(d.timestamp) : NaN);
  for (const line of text.split("\n")) {
    if (!line) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.type === "ai-title" && d.aiTitle) title = d.aiTitle;
    if (d.type === "permission-mode") { meta.mode = d.permissionMode; continue; }
    if (d.type === "cost") { meta.cost = d.totalCostUSD; continue; }
    if (d.type === "self") { meta.finished = d.finished; continue; }
    if (d.type === "subagents") { for (const a of d.list ?? []) subs[a.toolUseId] = a; continue; }
    if (d.type === "turn") { if (items.length && items.at(-1).kind !== "turn") items.push({ kind: "turn", ms: d.durationMs }); continue; }
    if ((d.isSidechain && !sub) || d.isMeta) continue;
    if (d.gitBranch) meta.branch = d.gitBranch;
    const c = d.message?.content;
    if (d.type === "user") {
      if (d.permissionMode) meta.mode = d.permissionMode;
      if (typeof c === "string") { const u = userItem(c); if (u) items.push(u); }
      else if (Array.isArray(c)) {
        const images = imagesIn(c);
        let prompt = null;
        for (const b of c) {
          if (b.type === "tool_result") {
            const r = { text: resultText(b.content), error: !!b.is_error, images: imagesIn(b.content), ...(d.result ?? {}) };
            if (started[b.tool_use_id] >= 0 && time(d) >= started[b.tool_use_id]) r.ms = time(d) - started[b.tool_use_id];
            results[b.tool_use_id] = r;
          } else if (b.type === "text") { const u = userItem(b.text); if (u) { items.push(u); if (u.kind === "user") prompt = u; } }
        }
        // Pasted images belong to the prompt they came with; a message of images alone is a prompt too.
        if (images.length && !c.some((b) => b.type === "tool_result")) {
          // The prompt's "[Image #1]" placeholders say what the pictures now show: drop them.
          if (prompt) { prompt.images = images; prompt.text = prompt.text.replace(/\[Image #\d+\]\s*/g, "").trim(); }
          else items.push({ kind: "user", text: "", images });
        }
      }
    } else if (d.type === "assistant" && Array.isArray(c)) {
      if (d.model && d.model !== "<synthetic>") meta.model = d.model;
      if (d.effort) meta.effort = d.effort;
      if (d.usage?.context) meta.context = d.usage.context;
      for (const b of c) {
        if (b.type === "text" && b.text.trim()) items.push({ kind: "text", text: b.text.trim() });
        else if (b.type === "tool_use") { items.push({ kind: "tool", id: b.id, name: b.name, input: b.input ?? {} }); started[b.id] = time(d); }
        else if (b.type === "thinking") {
          if (items.at(-1)?.kind !== "thinking") items.push({ kind: "thinking", ms: 0 });
          if (d.thinkingDurationMs > 0) items.at(-1).ms += d.thinkingDurationMs;
        }
      }
    }
  }
  return { items: items.slice(-MAX_ITEMS), results, title, meta, subs };
}

function toolSummary(name, i) {
  switch (name) {
    case "Bash": return i.description || i.command;
    case "Read": case "Edit": case "MultiEdit": case "Write": case "NotebookEdit": return tilde(i.file_path ?? i.notebook_path);
    case "Grep": return `${i.pattern}${i.path ? `  in ${tilde(i.path)}` : ""}`;
    case "Glob": return i.pattern;
    case "Agent": case "Task": return i.description;
    case "WebFetch": return i.url;
    case "WebSearch": return i.query;
    case "Skill": return i.skill;
    case "TodoWrite": return `${(i.todos ?? []).length} tasks`;
    default: {
      const s = JSON.stringify(i);
      return s.length > 140 ? s.slice(0, 140) + "…" : s;
    }
  }
}

function clip(text) {
  const lines = String(text ?? "").replace(/\s+$/, "").split("\n");
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `… ${lines.length - MAX_LINES} more lines`] : lines;
}

// Auto-open: an invisible, 0 px block of this mod with props {watch: true}, in the shown layout.
// Herdr has no background mods, so the watcher lives in the layout; the header's toggle adds or
// removes it with layout.set. Herdr's own layouts are read-only: duplicate one first.
const SHIPPED_LAYOUTS = new Set(["main", "terminals", "win98"]);
const isWatch = (n) => n?.content?.mod === "rendr" && n.content?.props?.watch;
const findWatch = (n) => (!n ? null : isWatch(n) ? n : [...(n.children ?? []), ...(n.floating ?? [])].map(findWatch).find(Boolean) ?? null);
const withoutWatch = (n) => (n?.children ? { ...n, children: n.children.filter((c) => !isWatch(c)).map(withoutWatch) } : n);

function toggleAutoOpen() {
  const name = shared("layout"), tree = layout();
  const on = Boolean(findWatch(tree));
  if (!on && SHIPPED_LAYOUTS.has(name)) {
    notify({ title: NAME, body: `Herdr's own "${name}" layout can't be changed. Click to duplicate it into a layout of your own, then turn auto-open on there.`,
      level: "info", timeout: 12000, action: { name: "layout.clone", args: { name } } });
    return;
  }
  if (!on && !Array.isArray(tree?.children)) {
    notify({ title: NAME, body: "This layout has no row or column at its root to hold Rendr's watcher.", level: "info", timeout: 6000 });
    return;
  }
  const next = on ? withoutWatch(tree)
    : { ...tree, children: [...tree.children, { id: "rendr-watch", type: "block", size: { px: 0 }, content: { mod: "rendr", props: { watch: true } } }] };
  run("layout.set", { layout: next });
  notify({ title: NAME, body: on ? "Auto-open off: open Rendr from the command palette." : "Auto-open on: Rendr opens beside each new Claude session, and closes when it ends.",
    level: "info", timeout: 5000 });
}

// Splits the Claude pane, then gives the keyboard back to Claude when its tab is the shown one.
function split(claude) {
  setShared(RESIZE, { ...(shared(RESIZE) ?? {}), [claude.terminal]: Date.now() });
  run("pane.split", { direction: "right", pane: claude.pane, mod: "rendr", props: { terminal: claude.terminal } });
  if (claude.tab === focused()?.tab) run("pane.focus", { pane: claude.pane });
}

export default class Rendr extends View {
  init(_props, cx) {
    // Opened as an overlay (the palette's "Rendr", `mod.open`): open the real view as a pane
    // splitting this tab's Claude pane in half, to its right, then close.
    const own = props() ?? {};
    if (own.overlay) { this.opener = true; this.openBeside(own.overlay); return; }
    // The layout's invisible watcher block: opens Rendr beside each new Claude session and
    // closes it when the tab's Claude session ends.
    if (own.watch) { this.watcher = true; return; }
    this.scroll = ScrollHandle.new(); this.pinned = true;
    this.toggled = new Set();
    this.selection = null; // { id, md }: the Markdown behind the shown selection
    this.items = [];
    this.results = {};
    this.gen = 0;
  }

  // Timers, the command loop and the session load; again after every hot reload.
  start(cx) {
    if (this.build === BUILD || checking()) return;
    this.build = BUILD;
    if (this.watcher) {
      this.started = Date.now(); this.known = new Set(); this.gone = new Set();
      cx.timer.every(250, (cx) => this.watchSessions(cx));
      return;
    }
    this.bindKeys(cx);
    this.key = null; // follow the session again: the old load task is gone
    cx.timer.every(5000, (cx) => { if (this.poll) this.reload(this.gen, cx); });
    // Coming back to this tab (or space): a hidden pane isn't laid out, so scrolls asked for while
    // away don't land. Jump to the end again each time the tab is shown. A timer, because render
    // doesn't run while the tab is hidden and couldn't notice it went away.
    cx.timer.every(400, (cx) => {
      const pane = panes().find((p) => p.terminal === this.terminal);
      // Also counts as away: Herdr in the background (another app in front), or its window hidden,
      // minimized, covered or on another desktop (macOS doesn't draw it, so scrolls don't land).
      const w = window();
      const shown = Boolean(pane) && pane.tab === focused()?.tab && w?.visible !== false && w?.active !== false;
      if (shown && !this.shown && this.items.length && this.pinned) { this.toBottom(cx); cx.notify(); }
      this.shown = shown;
    });
    // "rendr.reset" (palette: "Rendr: reset size"): back to the 40/60 split.
    cx.spawn(async () => { for (;;) { if ((await nextCommand()) === "reset") this.resetSize(); } });
  }

  // From a timer, not init(): Herdr refuses bind_keys in some phases (such as render), and an error
  // there would replace the whole view. If it still fails, try again a few times; until then
  // Cmd+C is the TextView's own plain-text copy.
  bindKeys(cx, tries = 5) {
    if (keysBound) return;
    cx.timer.after(50, (cx) => {
      if (keysBound) return;
      try {
        cx.bind_keys([
          { keystroke: "cmd-c", action: COPY_MD, context: `${COPY_CONTEXT} > TextView` },
          { keystroke: "cmd-c", action: COPY_MD, context: COPY_CONTEXT },
        ]);
        keysBound = true;
      } catch (e) {
        if (tries > 1) cx.timer.after(1000, (cx) => this.bindKeys(cx, tries - 1));
        else console.warn(`Rendr: Cmd+C as Markdown is off: ${e?.message ?? e}`);
      }
    });
  }

  close() { this.watch?.cancel(); }

  // The Claude terminal to follow: the one in props, else the one we follow already,
  // else the focused pane if it runs Claude, else the first Claude pane in the shown tab.
  target() {
    const all = panes(), f = focused();
    const by = (t) => t && all.find((p) => p.terminal === t);
    return by(props()?.terminal) ?? (isClaude(by(this.terminal)) ? by(this.terminal) : null)
      ?? (isClaude(by(f?.terminal)) ? by(f.terminal) : null)
      ?? all.find((p) => p.tab === f?.tab && isClaude(p)) ?? null;
  }

  follow(pane, cx) {
    const gen = ++this.gen;
    this.watch?.cancel();
    this.terminal = pane?.terminal ?? null;
    this.items = []; this.results = {}; this.meta = null; this.title = null; this.file = null; this.size = -1; this.error = null; this.misses = 0; this.pinned = true; this.shared = 0;
    if (!pane?.cwd) return;
    this.dir = `${home()}/.claude/projects/${pane.cwd.replace(/[^a-zA-Z0-9]/g, "-")}`;
    this.cwd = pane.cwd;
    cx.spawn(async (cx) => {
      while (gen === this.gen) {
        await this.load(gen, cx);
        if (gen !== this.gen) return;
        try {
          this.watch = watchFolder(this.dir);
          await this.watch;
          this.poll = false;
        } catch {
          this.poll = true; // no watch: the 5 s timer reloads instead
          return;
        }
      }
    });
  }

  // Reveal the tail row (the last child). The request runs once after layout, but long Markdown
  // answers keep growing in later frames and leave it short, so check again a few times.
  toBottom(cx) {
    const tail = () => this.scroll.scroll_to_item(this.items.length);
    tail();
    for (const ms of [100, 250, 600, 1200]) {
      cx.timer.after(ms, (cx) => { if (this.pinned && !this.atBottom()) { tail(); cx.notify(); } });
    }
  }

  // Within a few pixels of the end. GPUI's offset is negative once scrolled, so use its size.
  atBottom() {
    const o = this.scroll.offset(), v = this.scroll.viewport_size(), c = this.scroll.content_size();
    return Math.abs(o.y) + v.height >= c.height - 24;
  }

  // The reader scrolled (wheel, trackpad, scrollbar): stick to the end only if they left it there.
  // Checked a moment later, once the scroll has moved.
  scrolled(cx) { cx.timer.after(60, () => { this.pinned = this.atBottom(); }); }

  reload(gen, cx) { cx.spawn(async (cx) => this.load(gen, cx)); }

  async load(gen, cx) {
    try {
      if (this.sub) return await this.loadFile(this.sub.file, gen, cx);
      // The session of this tab's Claude process; without one (an older Claude Code, a remote
      // terminal), the folder's most recently written session.
      const [found = "", others = "0"] = (await exec("python3", ["-I", `${appHome()}/mods/rendr/find_session.py`, this.terminal ?? ""])).stdout.trim().split("\n");
      let file = found.trim();
      if (gen !== this.gen) return;
      // Other tabs running this same conversation (`claude --continue` in several tabs of one
      // folder): their turns land in the same file, so the view below mixes them.
      const shared = Number(others) || 0;
      if (shared !== (this.shared ?? 0)) { this.shared = shared; cx.notify(); }
      if (file && (await exec("test", ["-f", file])).code !== 0) {
        this.items = []; this.results = {}; this.file = null; this.size = -1;
        this.error = "No messages yet in this Claude session"; cx.notify(); return;
      }
      // A Claude process that just started writes its sessions/<pid>.json a moment later: keep the
      // view blank and look again, rather than showing the folder's previous conversation.
      if (!file && this.terminal && (this.misses = (this.misses ?? 0) + 1) <= 20) {
        this.items = []; this.results = {}; this.title = null; this.file = null; this.size = -1;
        this.error = "No messages yet in this Claude session"; cx.notify();
        cx.timer.after(1000, (cx) => { if (gen === this.gen && !this.file) this.reload(gen, cx); });
        return;
      }
      if (!file) {
        const ls = await exec("ls", ["-t", this.dir]);
        const name = ls.stdout.split("\n").find((n) => n.endsWith(".jsonl"));
        if (gen !== this.gen) return;
        if (!name) { this.error = `No Claude Code session yet in ${tilde(this.cwd)}`; cx.notify(); return; }
        file = `${this.dir}/${name}`;
      }
      await this.loadFile(file, gen, cx);
    } catch (e) {
      if (gen === this.gen) { this.error = `Cannot read the session: ${e?.message ?? e}`; cx.notify(); }
    }
  }

  // Reads one transcript (the session's, or a shown sub-agent's) and redraws.
  async loadFile(file, gen, cx) {
    try {
      this.dir = file.slice(0, file.lastIndexOf("/"));
      // Session files grow past readTextFile's 1 MiB limit (screenshots are stored inline),
      // so slim.py prints only the chat lines, without images, and with long strings cut.
      const size = Number((await exec("wc", ["-c", file])).stdout.trim().split(/\s+/)[0]); // wc: same on macOS and Linux
      if (gen !== this.gen || (file === this.file && size === this.size)) return;
      const slim = await exec("python3", ["-I", `${appHome()}/mods/rendr/slim.py`, file, appHome()], { timeout: 20000 });
      if (gen !== this.gen) return;
      if (slim.code !== 0) throw new Error(slim.stderr.trim().split("\n").pop());
      const text = slim.stdout;
      const parsed = parse(text, Boolean(this.sub));
      this.file = file; this.size = size; this.error = null;
      this.items = parsed.items; this.results = parsed.results; this.title = parsed.title; this.meta = parsed.meta;
      if (this.sub && parsed.meta.finished != null) this.sub.finished = parsed.meta.finished;
      if (!this.sub) this.subs = parsed.subs; // a sub-agent's view keeps the session's list (nested agents are in it)
      if (this.items.length && this.pinned) this.toBottom(cx); // updates follow the end, unless you scrolled up to read
      cx.notify();
    } catch (e) {
      if (gen === this.gen) { this.error = `Cannot read the session: ${e?.message ?? e}`; cx.notify(); }
    }
  }

  // ---- drawing ----

  // A selectable Markdown view that remembers the source of its selection, for COPY_MD.
  md(id, text) {
    return TextView.markdown(id, text).raw_html(false).selectable(true).scrollable(false)
      .on_selection_change((s, cx) => {
        if (s) this.selection = { id, md: s.range ? selectedMarkdown(text, s.range.start, s.range.end) : s.text };
        else if (this.selection?.id === id) this.selection = null;
        cx.notify(); // the key context follows the selection
      });
  }

  copyMarkdown(cx) {
    if (this.selection?.md) cx.write_to_clipboard(this.selection.md);
  }

  mono(el) { const s = settings(), f = s.font_family ?? s.font; return typeof f === "string" ? el.font_family(f) : el; }

  codeLines(id, lines, t, colorFor) {
    return this.mono(v_flex().id(id).w_full().rounded(6).bg(t.surface).border_1().border_color(t.border).px(10).py(6).text_size(12))
      .children(lines.map((l, i) => {
        const c = colorFor?.(l);
        return div().w_full().when(Boolean(c), (el) => el.bg(alpha(c, "22")).text_color(c)).child(l === "" ? " " : l);
      }));
  }

  // Cached images, scaled down to fit `max` px wide (their own size when smaller), side by side.
  images(id, list, max, t) {
    return h_flex().id(id).flex_wrap().gap(6).children(list.map((im, n) => {
      const w = Math.min(max, im.w || max), h = im.w && im.h ? Math.round((w * im.h) / im.w) : Math.round(w * 0.6);
      return div().id(`${id}-${n}`).flex_none().rounded(7).border_1().border_color(t.border).overflow_hidden()
        .child(image(im.path).w(w).h(h).rounded(6));
    }));
  }

  toolDetail(item, t) {
    const i = item.input, r = this.results[item.id], out = [];
    if (r?.images?.length) out.push(this.images(`img-${item.id}`, r.images, 420, t));
    if (item.name === "Edit" || item.name === "MultiEdit") {
      const edits = item.name === "MultiEdit" ? i.edits ?? [] : [i];
      edits.forEach((e, n) => {
        const lines = [
          ...String(e.old_string ?? "").split("\n").map((l) => `- ${l}`),
          ...String(e.new_string ?? "").split("\n").map((l) => `+ ${l}`),
        ];
        out.push(this.codeLines(`diff-${item.id}-${n}`, lines.length > MAX_LINES * 2 ? [...lines.slice(0, MAX_LINES * 2), "…"] : lines, t,
          (l) => (l.startsWith("- ") ? t.ansi1 : l.startsWith("+ ") ? t.ansi2 : null)));
      });
    } else if (item.name === "Write" && (isMarkdownFile(item) || codeLang(item))) {
      // Raw, whole and selectable, to copy.
      const lang = isMarkdownFile(item) ? "markdown" : codeLang(item).fence;
      out.push(div().w_full().child(this.md(`writemd-${item.id}`, fenced(lang, String(i.content ?? "")))));
    } else if (item.name === "Write") {
      out.push(this.codeLines(`write-${item.id}`, clip(i.content), t));
    } else if (item.name === "Agent" || item.name === "Task") {
      const sub = this.subs?.[item.id];
      if (i.prompt) out.push(v_flex().w_full().gap(2).px(10).py(6).rounded(6).bg(t.surface).border_1().border_color(t.border)
        .child(div().text_size(11).text_color(t.dim).child("Prompt"))
        .child(this.mono(div().text_size(12).text_color(t.muted).child(clip(i.prompt).slice(0, 14).join("\n")))));
      if (r?.text && !r.text.startsWith("Async agent launched")) out.push(div().w_full().child(this.md(`agent-${item.id}`, r.text)));
      if (sub) out.push(h_flex().id(`open-${item.id}`).flex_none().gap(6).items_center().px(10).h(28).rounded(7).cursor_pointer()
        .bg(t.raised).border_1().border_color(t.input).hover((st) => st.bg(t.hover)).text_size(12)
        .on_click((_e, cx) => this.openSub(sub, cx))
        .child(sub.finished ? "Open transcript ›" : "Follow live ›"));
    } else {
      if (item.name === "Bash" && i.command) out.push(this.codeLines(`in-${item.id}`, clip(`$ ${i.command}`), t));
      if (r?.text) out.push(this.codeLines(`out-${item.id}`, clip(r.text), t, r.error ? () => t.ansi1 : null));
    }
    if ((item.name === "Edit" || item.name === "Write" || item.name === "MultiEdit") && r?.error)
      out.push(this.codeLines(`err-${item.id}`, clip(r.text), t, () => t.ansi1));
    return out;
  }

  tool(item, n, t) {
    const r = this.results[item.id];
    const md = isMarkdownFile(item), lang = codeLang(item);
    const open = (OPEN_BY_DEFAULT.has(item.name) && !md && !lang) !== this.toggled.has(item.id);
    const dot = !r ? t.working : r.error ? t.ansi1 : t.ansi2;
    const icon = md ? "markdown" : lang ? "code" : null;
    // What the result says beyond ok / failed: a nonzero exit code, an interruption, or Claude
    // Code's reading of the code ("No matches found"); then how long the tool took.
    const code = exitCode(r);
    const sub = item.name === "Agent" || item.name === "Task" ? this.subs?.[item.id] : null;
    const badge = r?.interrupted ? { text: "interrupted", color: t.blocked }
      : code ? { text: `exit ${code}`, color: t.ansi1 }
      : r?.returnCodeInterpretation ? { text: r.returnCodeInterpretation, color: t.muted } : null;
    const pill = (text, color) => div().flex_none().px(6).rounded(4).border_1().border_color(alpha(color, "66")).text_size(11).text_color(color).child(text);
    return v_flex().id(`tool-${n}`).flex_none().w_full().gap(6)
      .child(h_flex().id(`toolhead-${n}`).w_full().gap(8).items_center().px(10).py(6).rounded(8).cursor_pointer()
        .bg(t.raised).border_1().border_color(t.border).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.toggled.has(item.id) ? this.toggled.delete(item.id) : this.toggled.add(item.id); cx.notify(); })
        .child(icon ? svg(`mods/rendr/${icon}.svg`).size(15).flex_none().text_color(r?.error ? t.ansi1 : t.muted)
          : div().size(7).rounded(4).flex_none().bg(dot))
        .child(div().flex_none().font_semibold().child(item.name))
        .when(Boolean(lang), (el) => el.child(div().flex_none().px(6).rounded(4).bg(t.surface).border_1().border_color(t.border)
          .text_size(11).text_color(t.muted).child(lang.name)))
        .child(this.mono(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(String(toolSummary(item.name, item.input) ?? ""))))
        .when(Boolean(sub?.agentType), (el) => el.child(pill(sub.agentType, t.muted)))
        .when(Boolean(sub && !sub.finished), (el) => el.child(pill("running", t.working).loop("opacity", { from: 0.45, to: 1, period: 1400 })))
        .when(Boolean(badge), (el) => el.child(pill(badge.text, badge.color)))
        .when(Boolean(r?.images?.length), (el) => el.child(pill(`${r.images.length} image${r.images.length > 1 ? "s" : ""}`, t.muted)))
        .when(r?.ms >= 1000, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(fmtDur(r.ms))))
        .child(div().flex_none().text_color(t.dim).text_size(11).child(open ? "▾" : "▸")))
      .when(open, (el) => el.children(this.toolDetail(item, t)));
  }

  // Under each answer: copies its raw Markdown, then shows "Copied" for a moment.
  copyButton(item, n, t) {
    const done = this.copied === item.text, hot = this.copyHovered === n && !done;
    // Hover turns the border accent (text unchanged). Colors can't be animated natively, so an
    // accent ring over the border fades in and out (opacity, 0.3s). -1 covers the button's own border.
    return h_flex().id(`copy-${n}`).relative().flex_none().gap(6).items_center().px(10).h(28).rounded(7).cursor_pointer()
      .bg(t.popover).shadow_md().border_1().border_color(done ? t.ansi2 : t.input)
      .text_size(12).text_color(done ? t.ansi2 : t.foreground)
      .on_hover((h, cx) => { if (h) this.copyHovered = n; else if (this.copyHovered === n) this.copyHovered = null; cx.notify(); })
      .child(div().absolute().inset(-1).rounded(7).border_1().border_color(t.accent)
        .opacity(hot ? 1 : 0).transition("opacity", { duration: FADE, easing: "ease-in-out" }))
      .tooltip("Copy as Markdown")
      .on_click((_e, cx) => {
        cx.write_to_clipboard(item.text);
        this.copied = item.text;
        cx.notify();
        cx.timer.after(1500, (cx) => { if (this.copied === item.text) { this.copied = null; cx.notify(); } });
      })
      .child(svg(`mods/rendr/${done ? "check" : "copy"}.svg`).size(16).flex_none().text_color(done ? t.ansi2 : t.foreground))
      .child(done ? "Copied" : "Copy");
  }

  item(item, n, t) {
    switch (item.kind) {
      case "user":
        return h_flex().id(`it-${n}`).flex_none().w_full().justify_end().pt(10)
          .child(v_flex().max_w(560).gap(4).px(12).py(8).rounded(12).bg(alpha(t.accent, "26")).border_1().border_color(alpha(t.accent, "55"))
            .when(Boolean(item.text), (el) => el.child(this.md(`user-${n}`, item.text)))
            .when(Boolean(item.images?.length), (el) => el.child(this.images(`uimg-${n}`, item.images, 240, t))));
      case "command":
        return h_flex().id(`it-${n}`).flex_none().w_full().justify_end().pt(10)
          .child(this.mono(div().px(10).py(4).rounded(12).bg(t.raised).border_1().border_color(t.border).text_size(12).text_color(t.muted).child(item.text)));
      case "note":
        return this.mono(div().id(`it-${n}`).flex_none().w_full().text_size(11).text_color(t.dim).italic().child(item.text.split("\n").slice(0, 6).join("\n")));
      case "thinking":
        // Claude Code stores thinking without its text: say how long, once known.
        return div().id(`it-${n}`).flex_none().text_size(12).text_color(t.dim).italic().child(item.ms >= 1000 ? `Thought for ${fmtDur(item.ms)}`
          : this.working && n === this.items.length - 1 ? "Thinking…" : "Thought briefly");
      case "turn":
        return h_flex().id(`it-${n}`).flex_none().w_full().gap(8).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_1().h(1).bg(t.border)).child(`Done in ${fmtDur(item.ms)}`).child(div().flex_1().h(1).bg(t.border));
      case "text": {
        // Hover frames the answer and shows the copy button just below the frame, outside it, at its
        // left. Frame and button fade together (opacity, FADE): colors can't be animated natively, so
        // the frame is an absolute layer behind the text. The button row is always there (invisible
        // when idle), so nothing moves, and the hover area spans both.
        const hovered = this.hovered === n, done = this.copied === item.text, shown = hovered || done;
        const fade = { duration: FADE, easing: "ease-in-out" };
        return v_flex().id(`it-${n}`).flex_none().w_full().gap(4)
          .on_hover((h, cx) => { if (h) this.hovered = n; else if (this.hovered === n) this.hovered = null; cx.notify(); })
          .child(v_flex().relative().w_full().px(12).py(8).mx(-12).rounded(10).border_1().border_color("#00000000")
            .child(div().absolute().inset(-1).rounded(10).border_1().border_color(alpha(t.accent, "88")).bg(alpha(t.accent, "12"))
              .opacity(hovered ? 1 : 0).transition("opacity", fade))
            .child(this.md(`md-${n}`, item.text)))
          .child(h_flex().w_full().h(28).ml(-12).opacity(shown ? 1 : 0).transition("opacity", fade)
            .child(this.copyButton(item, n, t)));
      }
      case "tool":
        return this.tool(item, n, t);
    }
    return div().id(`it-${n}`);
  }

  // Shows a sub-agent's own transcript in place of the session (live while it runs), and back.
  openSub(sub, cx) {
    this.sub = { ...sub, terminal: this.terminal };
    this.key = null; cx.notify();
  }

  closeSub(cx) {
    this.sub = null;
    this.key = null; cx.notify();
  }

  openBeside(overlay) {
    const f = focused(), all = panes().filter((p) => p.tab === f?.tab);
    closeOverlay(overlay);
    const claude = all.find((p) => p.terminal && p.terminal === f?.terminal && isClaude(p)) ?? all.find(isClaude);
    if (!claude) { notify({ title: NAME, body: "No Claude Code terminal in this tab", level: "info", timeout: 4000 }); return; }
    if (all.some((p) => p.mod === "rendr")) { notify({ title: NAME, body: "Already open in this tab", level: "info", timeout: 3000 }); return; }
    split(claude);
  }

  // Herdr gives no pane sizes and its split always halves, so closing this pane and splitting the
  // Claude pane again restores the 50/50 split. Only the copy in the shown tab acts.
  resetSize() {
    const f = focused(), claude = this.target();
    if (!claude || claude.tab !== f?.tab) return;
    const mine = panes().find((p) => p.tab === f.tab && p.mod === "rendr");
    if (mine) run("pane.close", { pane: mine.pane });
    split(claude);
  }

  watchSessions(cx) {
    const all = panes(), now = new Set(all.filter(isRunning).map((p) => p.terminal));
    // For a few seconds after start, sessions already running are just noted, not opened.
    if (Date.now() - this.started > 8000) {
      for (const c of all.filter(isRunning)) {
        if (this.known.has(c.terminal) || all.some((p) => p.tab === c.tab && p.mod === "rendr")) continue;
        split(c);
      }
    }
    this.known = now;
    // A Rendr pane whose tab has no running Claude (closed, or /exit back to the shell)
    // closes at once; the Claude pane takes the whole tab back.
    for (const id of this.gone) if (!all.some((p) => p.pane === id)) this.gone.delete(id);
    for (const r of all.filter((p) => p.mod === "rendr")) {
      if (all.some((p) => p.tab === r.tab && isRunning(p)) || this.gone.has(r.pane)) continue;
      this.gone.add(r.pane); // asked once: the close lands before the next check
      run("pane.close", { pane: r.pane });
      // Claude exited back to the shell: its last screen was drawn at the narrow width, so clear
      // the terminal (screen and scrollback) once the pane is full width again.
      for (const c of all.filter((p) => p.tab === r.tab && isClaude(p))) this.clearShell(c.terminal, cx);
    }
  }

  // Types " clear" (the leading space keeps it out of zsh's history) once the terminal is back at
  // its shell: Claude may take a moment to hand the terminal back. Gives up after ~3 s.
  clearShell(terminal, cx, tries = 0) {
    cx.timer.after(200, (cx) => {
      const p = panes().find((x) => x.terminal === terminal);
      if (!p || isRunning(p)) return; // closed, or Claude started again
      if (!p.program?.shell) { if (tries < 15) this.clearShell(terminal, cx, tries + 1); return; }
      hc(["send", terminal, " clear"]).catch(() => {});
    });
  }

  // Once laid out: name the pane (its header shows the name), and right after a split, grow it from
  // half to SHARE of the space it shares with the Claude pane.
  sized(size) {
    const claude = this.target();
    const mine = claude && panes().find((p) => p.tab === claude.tab && p.mod === "rendr");
    if (!mine) return;
    const renamed = shared(RENAMED) ?? [];
    if (mine.name !== NAME && !renamed.includes(mine.pane)) {
      setShared(RENAMED, [...renamed.slice(-50), mine.pane]);
      run("pane.rename", { pane: mine.pane, name: NAME });
    }
    const wants = shared(RESIZE) ?? {}, at = wants[claude.terminal];
    if (!at) return;
    const { [claude.terminal]: _done, ...rest } = wants;
    setShared(RESIZE, rest);
    if (Date.now() - at > 600000) return;
    const width = size.width / (Number(settings().zoom) || 1);
    run("pane.resize", { pane: mine.pane, direction: "left", px: Math.round(width * (2 * SHARE - 1)) });
  }

  render(cx) {
    if (this.opener) return div();
    this.start(cx);
    if (this.watcher) return div();
    const pane = this.target();
    if (this.sub && this.sub.terminal !== pane?.terminal) this.sub = null;
    const key = pane ? `${pane.terminal}|${pane.cwd}|${this.sub?.file ?? ""}` : null;
    if (key !== this.key && !checking()) { this.key = key; this.follow(pane, cx); }
    const t = theme();
    const working = pane?.status === "working", blocked = pane?.status === "blocked";
    this.working = working;
    const autoOpen = Boolean(findWatch(layout()));

    const header = h_flex().h(38).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(shinyLogo(18, working))
      .when(!this.sub, (el) => el
        .child(div().flex_none().font_semibold().child(NAME))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.title ?? (pane ? tilde(pane.cwd) : ""))))
      .when(Boolean(this.sub), (el) => el
        .child(h_flex().id("back").flex_none().gap(4).items_center().px(8).h(24).rounded(6).cursor_pointer()
          .bg(t.raised).border_1().border_color(t.input).hover((st) => st.bg(t.hover)).text_size(12)
          .on_click((_e, cx) => this.closeSub(cx)).child("‹ Main"))
        .child(div().flex_none().font_semibold().child(this.sub.agentType ?? "Sub-agent"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.sub.description ?? ""))
        .when(!this.sub.finished, (el2) => el2.child(div().flex_none().text_size(11).text_color(t.working).child("live"))))
      .child(div().id("auto-open").flex_none().px(7).py(1).rounded(5).cursor_pointer().border_1().text_size(11)
        .border_color(autoOpen ? alpha(t.accent, "88") : t.border).text_color(autoOpen ? t.accent : t.dim).hover((st) => st.bg(t.hover))
        .tooltip(autoOpen ? "Rendr opens beside each new Claude session in this layout. Click to turn off." : "Click to open Rendr beside each new Claude session in this layout.")
        .on_click(() => toggleAutoOpen()).child(autoOpen ? "auto-open" : "auto-open off"))
      .child(div().size(8).rounded(4).flex_none().bg(blocked ? t.blocked : working ? t.working : pane ? t.idle : t.unknown));

    const warning = pane && this.shared > 0 ? div().flex_none().px(14).py(6).text_size(12).border_b(1).border_color(t.border).text_color(t.blocked)
      .child(`This conversation is also open in ${this.shared} other tab${this.shared > 1 ? "s" : ""}: their turns are mixed in below. In a tab that should have its own, run /resume and pick it.`) : null;

    let body;
    if (!pane) body = div().p(16).text_color(t.muted).child("No Claude Code terminal in this tab. Start Claude in a pane, or focus one.");
    else if (this.error) body = div().p(16).text_color(t.muted).child(this.error);
    else {
      const rows = this.items.map((it, n) => this.item(it, n, t));
      rows.push(blocked ? this.waiting(t) : h_flex().id("tail").flex_none().h(28).gap(6).items_center().text_size(12)
        .when(working, (el) => el.text_color(t.working).child(div().frames(SPINNER, 90)).child("Working…")));
      body = v_flex().id("scroll").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_scroll_wheel((_e, cx) => this.scrolled(cx)).on_mouse_up("left", (_e, cx) => this.scrolled(cx)).px(16).py(12).gap(10).children(rows);
    }

    return v_flex().id("rendr")
      .when(Boolean(this.selection?.md), (el) => el.key_context(COPY_CONTEXT).on_action(COPY_MD, (_e, cx) => this.copyMarkdown(cx)))
      .on_size_change((size, cx) => { if (!checking()) this.sized(size); }).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(14)
      .child(header).when(Boolean(warning), (el) => el.child(warning)).child(body)
      .when(Boolean(pane && !this.error && this.meta), (el) => el.child(this.footer(t)));
  }

  // Claude is blocked: the last tool call without a result is what waits for the person (a
  // permission prompt, or a question). Shown open, so they see what they approve; they answer in
  // the terminal, as Rendr is read-only.
  waiting(t) {
    const pending = [...this.items].reverse().find((it) => it.kind === "tool" && !this.results[it.id]);
    const asking = pending?.name === "AskUserQuestion";
    const title = !pending ? "Waiting for you in the terminal" : asking ? "Claude is asking you in the terminal" : "Waiting for your approval in the terminal";
    return v_flex().id("tail").flex_none().w_full().gap(8).p(10).rounded(10).border_1().border_color(t.blocked).bg(alpha(t.blocked, "14"))
      .child(h_flex().gap(8).items_center().text_size(13).font_semibold().text_color(t.blocked)
        .child(div().size(8).rounded(4).flex_none().bg(t.blocked).loop("opacity", { from: 0.35, to: 1, period: 1400 }))
        .child(title))
      .when(Boolean(pending) && !asking, (el) => el
        .child(h_flex().gap(8).items_center().text_size(12)
          .child(div().flex_none().font_semibold().child(pending.name))
          .child(this.mono(div().flex_1().min_w(0).truncate().text_color(t.muted).child(String(toolSummary(pending.name, pending.input) ?? "")))))
        .children(this.toolDetail(pending, t)))
      .when(asking, (el) => el.children((pending.input?.questions ?? []).map((q, n) =>
        v_flex().id(`ask-${n}`).gap(2).text_size(12)
          .child(div().font_semibold().child(String(q.question ?? "")))
          .children((q.options ?? []).map((o, k) => div().text_color(t.muted).child(`${k + 1}. ${o.label ?? ""}`))))));
  }

  // The bottom bar: what Claude runs with (model, effort, permission mode, branch), then how full
  // its context is and what the session cost (at API prices), from the session file.
  footer(t) {
    const m = this.meta;
    const chip = (text, tip) => div().id(`chip-${text}`).flex_none().px(7).py(1).rounded(5).bg(t.raised).border_1().border_color(t.border)
      .text_size(11).text_color(t.muted).child(text).tooltip(tip);
    const chips = [];
    if (m.model) chips.push(chip(modelName(m.model), `Model: ${m.model}`));
    if (m.effort) chips.push(chip(m.effort, "Effort"));
    if (m.mode) chips.push(chip(PERMISSION_MODES[m.mode] ?? m.mode, "Permission mode"));
    if (m.branch && m.branch !== "HEAD") chips.push(chip(`⎇ ${m.branch}`, "Git branch"));
    return h_flex().id("footer").flex_none().h(30).px(12).gap(6).items_center().border_t(1).border_color(t.border).overflow_hidden()
      .children(chips)
      .child(div().flex_1())
      .when(m.context != null, (el) => el.child(div().id("ctx").flex_none().text_size(11).text_color(t.dim)
        .child(`${fmtTok(m.context)} context`).tooltip("Tokens in the context window at the last answer")))
      .when(m.cost != null, (el) => el.child(div().id("cost").flex_none().text_size(11).text_color(t.dim)
        .child(`$${m.cost.toFixed(2)}`).tooltip("Session cost at API prices, as Claude Code last saved it")));
  }
}
