<p align="center"><img src="logo.svg" width="96" height="96" alt="Rendr logo"></p>

# Rendr – Rendered Claude Code side pane for Herdr

Rendr is a mod for the [Herdr](https://herdr.dev) desktop app. Beside each Claude Code
terminal it shows the conversation as a clean chat: your prompts, Markdown answers, tool calls
as cards with diffs and output, images, sub-agents, and what Claude runs with. You keep typing
in Claude's own terminal: Rendr only reads the session file Claude Code writes, so every
feature of the terminal UI stays there.

![Rendr](preview.png)

## Features

- **Chat view of the session:** prompts as bubbles, answers as Markdown with code blocks, live
  as Claude writes them to its session file.
- **Tool cards:** one per tool call, with a status dot, a one-line summary and the time it
  took. Edits open as diffs; commands show their input and output; failed commands get an
  `exit N` badge.
- **Images:** pasted screenshots in your prompts, and images tools return (screenshots,
  pictures Claude reads), drawn in place.
- **Sub-agents:** the Agent card shows the agent's type, a `running` badge while it works, the
  prompt it got and its answer. **Open transcript** (or **Follow live** while it runs) shows
  the sub-agent's own chat; **‹ Main** goes back.
- **Waiting for you:** when Claude asks for a permission or asks a question, an amber card
  shows what it waits on, with the command or diff. You answer in the terminal.
- **Bottom bar:** model, effort, permission mode, git branch, tokens in the context window and
  the session's cost at API prices, when Claude Code saved one.
- **Durations:** thinking time, tool time, and a `Done in …` line at the end of each turn.
- **Copy as Markdown:** a button under each answer, and Cmd+C on a selection copies the
  Markdown it was rendered from.
- **Auto-open:** with the header's **auto-open** toggle on, Rendr opens beside each new Claude
  session in that layout and closes when the session ends.

## Requirements

- The Herdr desktop app, with herdr-core (`hc`).
- [Claude Code](https://code.claude.com), run in Herdr terminals.
- Python 3 (`python3` on the PATH).
- macOS. Linux should work (the session lookup reads `/proc`) but is not tested yet.

## Install

Ask the agent in your Herdr window:

> Add the mod at github.com/alexandregaliay/herdr-rendr

Or copy it by hand: put the `mods/rendr` folder in `~/.config/herdr-app/mods/`, then run
`herdr-app check ~/.config/herdr-app/mods/rendr`. Restart Herdr once, so it loads the fonts.

Herdr ships Geist in Regular only, so Rendr brings its SemiBold, Italic and SemiBold Italic faces
(SIL Open Font License, in `mods/rendr/fonts`). Bold text shows in SemiBold, as Bold looked too
heavy. Herdr loads them for the whole app: bold text in other mods can show bolder too.

## Use

1. In a tab running Claude Code, open the command palette and pick **Rendr**. It opens to
   the right of Claude's pane, taking 60% of the width.
2. Click **auto-open** in Rendr's header to have it open by itself beside each new Claude
   session from then on. Herdr's own layouts can't be changed: Rendr offers to duplicate
   yours first (Herdr's usual way to customise a layout).
3. **Rendr: reset size** in the palette puts the split back to 40/60.

## What it does on your computer

Herdr mods are trusted code, so here is everything Rendr touches:

- **Reads** `~/.claude/sessions/*.json` to find which session runs in which terminal, and the
  session files under `~/.claude/projects/`.
- **Runs** `python3` (its two scripts), `ps` (macOS) to match a Claude process to its Herdr
  terminal, `wc`, `ls` and `test`.
- **Writes** images from sessions to `~/.config/herdr-app/data/rendr/img/` (the 400 most recent
  are kept).
- **Types** ` clear` in the terminal after Claude exits, so the shell doesn't keep the screen
  Claude drew at the narrow width. The leading space keeps it out of zsh and bash history
  when they ignore lines starting with a space.
- **Changes your layout** only when you click **auto-open**: it adds or removes one invisible
  block.
- No network access.

## Limitations

- **Read-only.** Approve, steer and type in Claude's terminal.
- **Thinking text isn't shown:** Claude Code saves thinking blocks empty, so Rendr shows how
  long Claude thought.
- **No usage limits:** the 5-hour and weekly windows aren't written to the session file.
- **One conversation in several tabs** (for example `claude --continue` in each tab of one
  folder) writes to one file, so their turns mix. Rendr shows a warning bar when it happens.
- **`CLAUDE_CONFIG_DIR`** isn't supported yet: Rendr reads `~/.claude`.
- **Answers appear block by block,** as Claude Code saves them, not word by word.

## Credits

The approach to images, sub-agent transcripts, exit codes and the bottom bar was inspired by
[herdr-chat](https://github.com/ChmaraX/herdr-chat) (MIT).

Rendr is an independent project, not affiliated with or endorsed by Anthropic or Herdr.
Claude and Claude Code are trademarks of Anthropic.

## License

[MIT](LICENSE)
