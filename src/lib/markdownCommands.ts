import type { EditorView } from "@codemirror/view";
import TurndownService from "turndown";
// @ts-expect-error turndown-plugin-gfm ships without bundled TypeScript declarations
import { gfm } from "turndown-plugin-gfm";

/**
 * Wrap the current selection with inline markers (e.g. **, *, ~~, `).
 * Calling again when already wrapped unwraps it cleanly.
 */
export function wrapSelection(
  view: EditorView,
  before: string,
  after: string = before,
  placeholder = "文本"
): boolean {
  const { state } = view;
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  const ranges: Array<{ anchor: number; head: number }> = [];
  let offset = 0;

  for (const range of state.selection.ranges) {
    const selected = state.sliceDoc(range.from, range.to);
    const hasOuter =
      range.from >= before.length &&
      range.to + after.length <= state.doc.length &&
      state.sliceDoc(range.from - before.length, range.from) === before &&
      state.sliceDoc(range.to, range.to + after.length) === after;

    const hasInner =
      selected.length >= before.length + after.length &&
      selected.startsWith(before) &&
      selected.endsWith(after);

    if (hasOuter) {
      changes.push({
        from: range.from - before.length,
        to: range.to + after.length,
        insert: selected,
      });
      const start = range.from - before.length + offset;
      ranges.push({ anchor: start, head: start + selected.length });
      offset -= before.length + after.length;
    } else if (hasInner) {
      const inner = selected.slice(before.length, selected.length - after.length);
      changes.push({ from: range.from, to: range.to, insert: inner });
      const start = range.from + offset;
      ranges.push({ anchor: start, head: start + inner.length });
      offset -= before.length + after.length;
    } else {
      const inner = selected || placeholder;
      const insert = `${before}${inner}${after}`;
      changes.push({ from: range.from, to: range.to, insert });
      const start = range.from + offset + before.length;
      ranges.push({ anchor: start, head: start + inner.length });
      offset += insert.length - selected.length;
    }
  }

  view.dispatch({
    changes,
    selection: state.selection.ranges.length === 1
      ? ranges[0]
      : undefined,
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return true;
}

/**
 * Toggle a line prefix (e.g. "> ", "- ", "- [ ] ") on all selected lines.
 */
export function toggleLinePrefix(view: EditorView, prefix: string): boolean {
  const { state } = view;
  const lineNums = collectSelectedLineNumbers(view);
  const allHave = lineNums.every((ln) =>
    state.doc.line(ln).text.startsWith(prefix)
  );

  const changes = lineNums.map((ln) => {
    const line = state.doc.line(ln);
    if (allHave) {
      return { from: line.from, to: line.from + prefix.length, insert: "" };
    }
    // Avoid stacking list prefixes when switching between bullet/task/quote
    const stripped = line.text.match(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+|>\s+)/);
    if (stripped && (prefix === "- " || prefix === "- [ ] " || prefix === "> ")) {
      const indent = stripped[1];
      return {
        from: line.from,
        to: line.from + stripped[0].length,
        insert: `${indent}${prefix}`,
      };
    }
    return { from: line.from, to: line.from, insert: prefix };
  });

  view.dispatch({ changes, scrollIntoView: true, userEvent: "input.format" });
  view.focus();
  return true;
}

/**
 * Toggle numbered list prefixes (1. / 2. / 3.) on all selected lines.
 */
export function toggleOrderedList(view: EditorView): boolean {
  const { state } = view;
  const lineNums = collectSelectedLineNumbers(view);
  const orderedRe = /^(\s*)\d+\.\s+/;
  const allOrdered = lineNums.every((ln) =>
    orderedRe.test(state.doc.line(ln).text)
  );

  const changes = lineNums.map((ln, idx) => {
    const line = state.doc.line(ln);
    const match = line.text.match(orderedRe);
    if (allOrdered && match) {
      return { from: line.from, to: line.from + match[0].length, insert: match[1] };
    }
    const existingList = line.text.match(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|>\s+)/);
    if (existingList) {
      return {
        from: line.from,
        to: line.from + existingList[0].length,
        insert: `${existingList[1]}${idx + 1}. `,
      };
    }
    return { from: line.from, to: line.from, insert: `${idx + 1}. ` };
  });

  view.dispatch({ changes, scrollIntoView: true, userEvent: "input.format" });
  view.focus();
  return true;
}

/**
 * Set ATX heading level (1..4) or clear heading (0) on selected lines.
 */
export function setHeadingLevel(
  view: EditorView,
  level: 0 | 1 | 2 | 3 | 4
): boolean {
  const { state } = view;
  const lineNums = collectSelectedLineNumbers(view);
  const prefix = level === 0 ? "" : `${"#".repeat(level)} `;

  const changes = lineNums.map((ln) => {
    const line = state.doc.line(ln);
    const existing = line.text.match(/^#{1,6}\s+/);
    if (existing) {
      const next = existing[0] === prefix ? "" : prefix;
      return { from: line.from, to: line.from + existing[0].length, insert: next };
    }
    return { from: line.from, to: line.from, insert: prefix };
  });

  view.dispatch({ changes, scrollIntoView: true, userEvent: "input.format" });
  view.focus();
  return true;
}

/**
 * Insert a Markdown link around the selection.
 * If the selection looks like a URL, place it in the href slot.
 */
export function insertLink(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  const selected = state.sliceDoc(range.from, range.to);
  const isUrl = /^https?:\/\/\S+$/i.test(selected.trim());

  let insert: string;
  let anchor: number;
  let head: number;

  if (isUrl) {
    const label = "链接文本";
    insert = `[${label}](${selected.trim()})`;
    anchor = range.from + 1;
    head = anchor + label.length;
  } else {
    const label = selected || "链接文本";
    const url = "https://";
    insert = `[${label}](${url})`;
    anchor = range.from + label.length + 3;
    head = anchor + url.length;
  }

  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: { anchor, head },
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return true;
}

/**
 * Insert a fenced code block (```lang ... ```).
 */
export function insertCodeBlock(view: EditorView, lang = ""): boolean {
  const { state } = view;
  const range = state.selection.main;
  const selected = state.sliceDoc(range.from, range.to);
  const line = state.doc.lineAt(range.from);
  const needLeadingNl = line.from !== range.from && line.text.trim().length > 0;
  const lead = needLeadingNl ? "\n" : "";
  const body = selected || "";
  const header = `${lead}\`\`\`${lang}\n`;
  const footer = "\n```\n";
  const insert = `${header}${body}${footer}`;
  const cursor = range.from + header.length;

  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: selected
      ? { anchor: cursor, head: cursor + body.length }
      : { anchor: cursor, head: cursor },
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return true;
}

/**
 * Insert a GFM table template with the specified rows (body rows) and columns.
 */
export function insertTable(
  view: EditorView,
  rows = 2,
  cols = 3
): boolean {
  const safeRows = Math.max(1, Math.min(rows, 10));
  const safeCols = Math.max(2, Math.min(cols, 8));

  const headers = Array.from({ length: safeCols }, (_, i) => `列 ${i + 1}`);
  const sep = Array.from({ length: safeCols }, () => "---");
  const headerLine = `| ${headers.join(" | ")} |`;
  const sepLine = `| ${sep.join(" | ")} |`;
  const bodyLines = Array.from({ length: safeRows }, () => {
    const cells = Array.from({ length: safeCols }, () => "内容");
    return `| ${cells.join(" | ")} |`;
  });

  const { state } = view;
  const range = state.selection.main;
  const beforeChar = range.from > 0 ? state.sliceDoc(range.from - 1, range.from) : "\n";
  const lead = beforeChar === "\n" ? "" : "\n\n";
  const insert = `${lead}${headerLine}\n${sepLine}\n${bodyLines.join("\n")}\n`;
  const firstHeaderStart = range.from + lead.length + 2;

  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: { anchor: firstHeaderStart, head: firstHeaderStart + headers[0].length },
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return true;
}

/**
 * Insert a horizontal rule (---).
 */
export function insertHorizontalRule(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  const before = range.from > 0 ? state.sliceDoc(range.from - 1, range.from) : "\n";
  const lead = before === "\n" ? "\n" : "\n\n";
  const insert = `${lead}---\n\n`;
  const cursor = range.from + insert.length;

  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: { anchor: cursor, head: cursor },
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return true;
}

function collectSelectedLineNumbers(view: EditorView): number[] {
  const { state } = view;
  const set = new Set<number>();
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number;
    const endPos = range.to > range.from && state.sliceDoc(range.to - 1, range.to) === "\n"
      ? range.to - 1
      : range.to;
    const endLine = state.doc.lineAt(endPos).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      set.add(ln);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

// Singleton Turndown converter configured for GFM Markdown
let turndownInstance: TurndownService | null = null;

function getTurndown(): TurndownService {
  if (turndownInstance) return turndownInstance;
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    strongDelimiter: "**",
    hr: "---",
  });
  td.use(gfm);
  td.remove(["script", "style", "noscript", "meta", "link"]);
  turndownInstance = td;
  return td;
}

const RICH_HTML_RE =
  /<(h[1-6]|table|thead|tbody|tr|td|th|ul|ol|li|pre|code|blockquote|strong|b|em|i|del|s|hr|a\s+href=|img\s+src=)[\s>]/i;

/**
 * Determine whether clipboard HTML contains meaningful formatting worth converting.
 */
export function hasRichHtmlStructure(html: string): boolean {
  if (!html) return false;
  return RICH_HTML_RE.test(html);
}

/**
 * Convert pasted HTML into clean GFM Markdown.
 */
export function htmlToMarkdown(html: string): string {
  const md = getTurndown().turndown(html);
  // Collapse excessive blank lines produced by nested web wrappers
  return md.replace(/\n{3,}/g, "\n\n").trim();
}

export interface MarkdownStats {
  chars: number;
  words: number;
  lines: number;
  readingMinutes: number;
}

/**
 * Compute lightweight document statistics (handles mixed CJK & Latin text).
 */
export function computeMarkdownStats(text: string): MarkdownStats {
  if (!text) {
    return { chars: 0, words: 0, lines: 1, readingMinutes: 0 };
  }
  const chars = text.length;
  const lines = text.split("\n").length;
  const cjkCount = (text.match(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/g) || []).length;
  const nonCjk = text.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/g, " ");
  const latinWords = (nonCjk.match(/[A-Za-z0-9_]+(?:[-'][A-Za-z0-9_]+)*/g) || []).length;
  const words = cjkCount + latinWords;
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.round(words / 300));
  return { chars, words, lines, readingMinutes };
}
