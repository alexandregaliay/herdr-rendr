# Rendr

A read-only side pane that shows a Claude Code session as a chat: prompts as bubbles,
Markdown answers, tool calls as cards with diffs, output, images and timings, sub-agent
transcripts, an amber card when Claude waits for the person, and a bottom bar with the model,
effort, permission mode, branch, context tokens and cost. It opens to the right of the Claude
terminal it follows (60% of the width) and, with auto-open on, opens and closes with each Claude
session. The person keeps typing in Claude's terminal.

![Rendr](preview.png)

## What you see

Top to bottom, in the theme's `background`, text 14 px in the UI font:

1. **Header**, 38 px, border below: the icon (three left-aligned rounded lines, long / short /
   medium, yellow `#F2C230` fading to 0.8 and 0.6), **Rendr** semibold, the session's title
   (Claude Code's `ai-title`, else the folder) in `muted`, truncated. At the right, an
   **auto-open** pill (11 px; `accent` text and border when on, `dim` "auto-open off" when off)
   and an 8 px status dot (`blocked`, `working`, `idle`, or `unknown` with no Claude pane).
   In a sub-agent's transcript the header shows a **‹ Main** button, the agent type, its
   description, and `live` in `working` while it runs.
2. **Warning bar** (only when the same conversation is open in other tabs): 12 px, `blocked`
   text, saying their turns are mixed in and to `/resume` in the tab that should have its own.
3. **Chat**, scrolling, 16 px side padding, 10 px between rows, the last 300 rows:
   - **Prompt:** right-aligned bubble, at most 560 px wide, `accent` at 15% with a 33% border,
     12 px radius; Markdown; pasted images below the text, up to 240 px wide. Image
     placeholders like `[Image #1]` are removed.
   - **Slash command / `!` shell command:** right-aligned mono chip in `raised`.
   - **Note** (command output, "Interrupted"): 11 px italic mono, `dim`, at most 6 lines.
   - **Thinking:** 12 px italic `dim`: `Thought for 6.9s`, `Thought briefly`, or `Thinking…`
     on the last row while Claude works.
   - **Answer:** Markdown, selectable. Hover draws an `accent` frame behind it (fading in 150
     ms) and shows a **Copy** button just below its left edge, which copies the raw Markdown
     and turns into a green **Copied** for 1.5 s.
   - **Tool card:** a clickable row in `raised` with a border, 8 px radius: a 7 px status dot
     (`working` while it runs, `ansi2` done, `ansi1` failed), the tool name semibold, a
     one-line summary in mono `muted` (the command's description, the file path, the
     pattern, the URL…), then pills: the agent type and a pulsing `running` (sub-agents),
     `exit N` in `ansi1`, `interrupted` in `blocked`, Claude Code's reading of the exit code in
     `muted` (`No matches found`), `N images`, then the duration (from 1 s) in `dim` and ▸ / ▾.
     Write / Edit / MultiEdit start open; Markdown and Python files start closed with a
     Markdown or code icon (and a `Python` pill). Opened, a card shows images (up to 420 px),
     then: a diff with `-` lines in `ansi1` and `+` lines in `ansi2` (Edit), the file whole as
     a fenced block (Write of Markdown or code) or its first 40 lines, the `$ command` and its
     output, the error text in `ansi1`. An Agent card shows its prompt (14 lines, mono, in
     `surface`), its answer as Markdown, and **Open transcript ›** (**Follow live ›** while it
     runs).
   - **Turn end:** a thin `border` line on both sides of `Done in 1m 56s`, 11 px `dim`.
   - **Last row:** a braille spinner and `Working…` in `working` while Claude works; or the
     **waiting card** when Claude is blocked: `blocked` border, `blocked` at 8% behind, a
     pulsing dot and "Waiting for your approval in the terminal" (or "Claude is asking you in
     the terminal" with the questions and numbered options), then the pending tool's name,
     summary and open detail.
4. **Bottom bar**, 30 px, border above: chips (11 px, `raised`, 5 px radius) for the model
   (`claude-opus-5-5` → `Opus 5.5`), effort, permission mode (`Ask`, `Accept edits`, `Plan`,
   `Auto`…) and `⎇ branch`; at the right, `84k context` and `$0.96` in `dim`, each with a
   tooltip.

## How it behaves

- **Following:** each copy follows the Claude terminal in its props, else the focused pane if
  it runs Claude, else the first Claude pane of the shown tab. It re-reads the session when
  the project folder changes (`watchFolder`), else every 5 s, and keeps the view at the end
  unless the person scrolled up. Coming back to the tab scrolls to the end again.
- **Agent status:** `working` shows the spinner, `blocked` the waiting card (the last tool call
  without a result is what waits), `idle` / `done` nothing at the end.
- **Opening:** the palette's **Rendr** opens an overlay that at once splits the tab's Claude
  pane to the right with this mod (props `{terminal}`), gives the keyboard back to Claude and
  closes. The new pane renames itself **Rendr** once and moves its divider from 50% to 60%.
  **Rendr: reset size** closes and reopens it to get back there.
- **Auto-open** (header pill): adds to the shown layout's root children, or removes, a block
  `{id: "rendr-watch", type: "block", size: {px: 0}, content: {mod: "rendr", props: {watch:
  true}}}` with `layout.set`. On Herdr's own layouts (`main`, `terminals`, `win98`) it posts a
  toast whose click runs `layout.clone`. The watcher copy checks every 250 ms: a new running
  Claude terminal in a tab without Rendr gets one (sessions already running in the first 8 s
  are only noted); a Rendr pane whose tab has no running Claude closes at once; then, once that
  terminal is back at its shell, it sends ` clear` to it.
- **Sub-agents:** **Open transcript** swaps the chat for the sub-agent's own file (live while it
  runs); **‹ Main** or following another terminal swaps back.
- **Copy:** Cmd+C on a Markdown selection copies its Markdown source, with
  markers cut at its edges (bold, italic, strike, code, links) put back, and
  its first line's heading, list or quote marker when it runs past that line; elsewhere the usual copy.

## Built from

- **One mod, `mods/rendr`:** `main.js` (the view), `logo.js` (icon),
  `selection.js` (a selection's Markdown), `mod.json`
  (`place: "none"`, palette entries `mod.open {name: "rendr"}` and `rendr.reset`),
  `find_session.py`, `slim.py`, SVG icons (`check`, `copy`, `code`, `markdown`,
  `rendr-lines`, `rendr-lines-lit`).
- **Copies by props:** `{overlay}` (palette opener), `{watch: true}` (watcher block),
  `{terminal}` (the pane).
- **Finding the session:** `find_session.py <terminal>` reads `~/.claude/sessions/<pid>.json`
  (`pid`, `sessionId`, `cwd`, `startedAt`), keeps the process whose environment has
  `HC_TERMINAL_ID=<terminal>` (`/proc/<pid>/environ` on Linux, `ps eww` on macOS), newest
  first, and prints `~/.claude/projects/<cwd with non-alphanumerics as ->/<sessionId>.jsonl`
  plus how many other live processes share that session. Without a match: the folder's newest
  `.jsonl`, after up to 20 one-second retries for a just-started Claude.
- **Reading it:** `slim.py <file> <appHome()>` prints the lines the view needs (user,
  assistant, ai-title, permission-mode, `system/turn_duration`, `cost-state`), strings cut to
  8000 characters except prompts, answers and Write/Edit inputs; thinking text dropped; images
  decoded once to `data/rendr/img/<sha1>.<ext>` with their pixel size (PNG, JPEG, GIF, WebP),
  400 kept; and a `subagents` line from `<session>/subagents/agent-<id>.meta.json`
  (`toolUseId`, `agentType`, `description`, `finished`). On a sub-agent's file it prints its
  own `finished` instead. It runs only when the file size (`wc -c`) changed.
- **Facts used:** `message.model`, `effort`, `message.usage` (context = input + cache creation +
  cache read), `thinkingDurationMs`, `gitBranch`, `timestamp` (tool time = result time − call
  time), `toolUseResult.interrupted` / `returnCodeInterpretation`, a failed result's text
  `Exit code N`.
- **herdr functions:** `panes`, `focused`, `window`, `theme`, `settings`, `props`, `layout`,
  `shared` / `setShared` (`layout`, `rendr.resize`, `rendr.renamed`), `exec`, `hc`,
  `watchFolder`, `run` (`pane.split`, `pane.focus`, `pane.close`, `pane.rename`,
  `pane.resize`, `layout.set`), `notify`, `closeOverlay`, `nextCommand`, `checking`.
- **gpui:** `TextView.markdown` (selectable, raw HTML off), `ScrollHandle`, `image`, `svg`,
  `.frames` (spinner), `.loop` (pulses, and the icon's lit lines: a clip whose height loops
  from 10% to 100% over 2.4 s while Claude works), `cx.bind_keys` for Cmd+C in context
  `RendrSelection > TextView`, a context set only while Markdown is selected (a propagated
  action would reach Herdr, which reports it as an unknown command).

## Watch out

- Herdr ships Geist in Regular only: without the faces in `fonts/` (SemiBold, Italic, SemiBold
  Italic, OFL), bold and italic look like plain text. They load when Herdr starts or its look
  changes. There is no Bold face on purpose: Markdown bold then falls back to SemiBold, which is
  lighter (`TextView` has no setting for it).
- With `mods/rendr` as a symlink to a clone, Herdr misses saves inside it: run
  `touch -h ~/.config/herdr-app/mods/rendr` to reload.
- Session files reach several MB (images are inline base64) and pass `readTextFile`'s 1 MiB
  limit: read them through `exec` and the slimming script, not directly.
- Herdr keeps `app: "claude-code"` on a terminal after `/exit`; only `status` goes back to
  null. "Running" is `app` (or program `claude`) **and** a non-null status.
- `scroll_to_item` runs once after layout and long Markdown keeps growing: check again at 100,
  250, 600 and 1200 ms. A hidden tab isn't laid out, so scroll again when it shows.
- Herdr's split always halves and gives no pane sizes: resize by the pane's own width once
  `on_size_change` reports it, and divide by `settings().zoom`.
- A copy can't know its own pane id: the code finds "the Rendr pane in the Claude pane's tab".
- Claude Code saves thinking blocks with empty text, and doesn't save usage-limit windows.
- A background sub-agent's tool result is only "Async agent launched": its answer is in its
  transcript, not on the card.
- Several tabs running one conversation (`claude --continue`) write one file: warn, don't
  try to split it.
- Herdr caches images by path: give an edited image a new file name.
- Assumes Claude Code's files under `~/.claude` (no `CLAUDE_CONFIG_DIR`), and Herdr's
  `HC_TERMINAL_ID` in the terminal's environment. Linux is untested.

## Done when

- `herdr-app check mods/rendr` passes.
- **Rendr** from the palette in a Claude tab opens a pane on the right at about 60% width,
  titled **Rendr**, with the session's prompts and answers, and the keyboard stays in Claude.
- A new prompt appears within a few seconds; the spinner shows while Claude works.
- A failing command's card has a red dot and `exit 1`; an edit opens as a red/green diff.
- A pasted screenshot shows in the prompt bubble.
- An Agent card shows its type; **Open transcript** shows the sub-agent's chat; **‹ Main**
  comes back.
- The bottom bar shows the model, effort, mode and context tokens.
- With **auto-open** on, starting Claude in a new tab opens Rendr there, and `/exit` closes it
  and clears the terminal.
