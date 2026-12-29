// The Markdown behind a selection. A selection that starts or ends inside **bold**, *italic*,
// ~~strike~~, `code` or a [link](url) cuts it in two: its range holds one marker without the other.
// selectedMarkdown puts the missing one back. Text selected wholly inside one span stays bare, so
// a command picked out of `code` pastes without backticks. In the same way, a selection's first line
// gets its heading, list or quote marker back, unless the selection stays within that line.

const FENCE = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})/;
const NEW_BLOCK = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|\|)/;
const BLOCK_MARK = /^(\s*)((?:(?:>|(?:[-*+]|\d+[.)]|#{1,6})(?=\s))\s*)+(?:\[[ xX]\]\s+)?)/;
const LINK_END = /\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/y;
const isSpace = (c) => !c || /\s/.test(c);
const isPunct = (c) => Boolean(c) && /[\p{P}\p{S}]/u.test(c);

// The inline spans of source.slice(from, to), one paragraph: from `start` to `end`, with the
// content between `inner` and `outer`.
function inlineSpans(source, from, to, spans) {
  const text = source.slice(from, to), openers = [], brackets = [];
  const add = (start, inner, outer, end) => spans.push({ start: from + start, inner: from + inner, outer: from + outer, end: from + end });
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === "\\") { i += 2; continue; }
    if (c === "[") { brackets.push(i++); continue; }
    if (c === "]") {
      const open = brackets.pop();
      LINK_END.lastIndex = i;
      const m = open === undefined ? null : LINK_END.exec(text);
      if (m) add(text[open - 1] === "!" ? open - 1 : open, open + 1, i, i + m[0].length);
      i += m ? m[0].length : 1;
      continue;
    }
    if (!"`*_~".includes(c)) { i++; continue; }
    let j = i;
    while (text[j] === c) j++;
    if (c === "`") {
      const close = [...text.slice(j).matchAll(/`+/g)].find((m) => m[0].length === j - i);
      if (close) { const at = j + close.index; add(i, j, at, at + j - i); j = at + j - i; }
      i = j;
      continue;
    }
    const prev = text[i - 1], next = text[j];
    const left = !isSpace(next) && (!isPunct(next) || isSpace(prev) || isPunct(prev));
    const right = !isSpace(prev) && (!isPunct(prev) || isSpace(next) || isPunct(next));
    const canOpen = left && (c !== "_" || !right || isPunct(prev));
    const canClose = right && (c !== "_" || !left || isPunct(next));
    if (c === "~" && j - i !== 2) { i = j; continue; }
    let at = i;
    while (canClose && at < j) {
      const k = openers.findLastIndex((o) => o.c === c);
      if (k < 0) break;
      const o = openers[k], n = Math.min(2, o.end - o.start, j - at);
      add(o.end - n, o.end, at, at + n);
      o.end -= n; at += n;
      openers.length = o.end > o.start ? k + 1 : k;
    }
    if (canOpen && at < j) openers.push({ c, start: at, end: j });
    i = j;
  }
}

function allSpans(source) {
  const spans = [];
  let pos = 0, para = null, fence = null;
  const flush = (end) => { if (para !== null) inlineSpans(source, para, end, spans); para = null; };
  for (const line of source.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (fence) { if (mark?.startsWith(fence)) fence = null; }
    else if (mark) { flush(pos); fence = mark; }
    else if (!line.trim()) flush(pos);
    else { if (NEW_BLOCK.test(line)) flush(pos); para ??= pos; }
    pos += line.length + 1;
  }
  flush(source.length);
  return spans.sort((a, b) => a.start - b.start || b.end - a.end); // outer spans first
}

// The heading, list or quote marker of the line that holds `at` ({ indent, mark, inner: where its
// content starts, end: the line's end }), or null: no marker, or a line of a code block.
function blockMark(source, at) {
  let pos = 0, fence = null;
  for (const line of source.split("\n")) {
    const end = pos + line.length, mark = FENCE.exec(line)?.[1];
    if (at <= end) {
      const m = fence || mark ? null : BLOCK_MARK.exec(line);
      return m && { indent: m[1], mark: m[2], inner: pos + m[0].length, end };
    }
    if (fence) { if (mark?.startsWith(fence)) fence = null; }
    else if (mark) fence = mark;
    pos = end + 1;
  }
  return null;
}

export function selectedMarkdown(source, start, end) {
  const spans = allSpans(source);
  // An edge that only touches a marker, with none of its content: leave the marker out.
  for (let moved = true; moved;) {
    moved = false;
    for (const s of spans) {
      if (start >= s.outer && start < s.end && end > s.end) { start = s.end; moved = true; }
      if (end > s.start && end <= s.inner && start < s.start) { end = s.start; moved = true; }
    }
  }
  let before = "", after = "", from = start, to = end;
  for (const s of spans) {
    const startsIn = start > s.start && start < s.outer, endsIn = end > s.inner && end < s.end;
    if (startsIn && end > s.outer) { before += source.slice(s.start, s.inner); from = Math.max(from, s.inner); }
    if (endsIn && start < s.inner) { after = source.slice(s.outer, s.end) + after; to = Math.min(to, s.outer); }
  }
  // Start on the first selected character: a range can begin at the end of the line before.
  while (from < to && isSpace(source[from])) from++;
  const block = blockMark(source, from);
  if (!block || !source.slice(block.end, to).trim()) return before + source.slice(from, to).trim() + after;
  // The first line loses its indent, so the next ones lose as much: siblings stay siblings.
  const text = source.slice(Math.max(from, block.inner), to).trim().replaceAll(`\n${block.indent}`, "\n");
  return block.mark + before + text + after;
}
