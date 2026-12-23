import React, { useEffect, useMemo, useRef, useState } from "react";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
} from "@codemirror/commands";
import {
  bracketMatching,
  HighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  markdown,
  markdownKeymap,
  markdownLanguage,
} from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  computeMarkdownStats,
  hasRichHtmlStructure,
  htmlToMarkdown,
  insertCodeBlock,
  insertHorizontalRule,
  insertLink,
  insertTable,
  setHeadingLevel,
  toggleLinePrefix,
  toggleOrderedList,
  wrapSelection,
} from "../lib/markdownCommands";

export type MarkdownViewMode = "write" | "split" | "preview";

export interface MarkdownEditorProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  viewMode: MarkdownViewMode;
  onChangeViewMode: (mode: MarkdownViewMode) => void;
  autoFocus?: boolean;
  submitLabel?: string;
  onSubmitShortcut?: () => void;
  onToast?: (msg: string) => void;
  readOnly?: boolean;
}

const rpMarkdownHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontWeight: "700", fontSize: "1.18em", color: "var(--rp-text)" },
  { tag: tags.heading2, fontWeight: "700", fontSize: "1.08em", color: "var(--rp-text)" },
  { tag: tags.heading3, fontWeight: "600", fontSize: "1.02em", color: "var(--rp-text)" },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: "600", color: "var(--rp-text-secondary)" },
  { tag: tags.strong, fontWeight: "700", color: "var(--rp-text)" },
  { tag: tags.emphasis, fontStyle: "italic", color: "var(--rp-text)" },
  { tag: tags.strikethrough, textDecoration: "line-through", color: "var(--rp-text-muted)" },
  { tag: tags.link, color: "var(--rp-info-fg)", textDecoration: "underline" },
  { tag: tags.url, color: "var(--rp-info-fg)" },
  { tag: tags.quote, color: "var(--rp-text-secondary)", fontStyle: "italic" },
  { tag: [tags.monospace, tags.processingInstruction], color: "var(--rp-cite-fg)" },
  { tag: tags.meta, color: "var(--rp-text-muted)" },
  { tag: tags.keyword, color: "var(--rp-info-fg)", fontWeight: "500" },
  { tag: tags.string, color: "var(--rp-ok-fg)" },
  { tag: tags.number, color: "var(--rp-warn-fg)" },
  { tag: tags.comment, color: "var(--rp-text-muted)", fontStyle: "italic" },
  { tag: tags.operator, color: "var(--rp-text-secondary)" },
  { tag: tags.punctuation, color: "var(--rp-text-muted)" },
]);

const CODE_LANGS = [
  { id: "", label: "纯文本 / 无语言" },
  { id: "typescript", label: "TypeScript" },
  { id: "javascript", label: "JavaScript" },
  { id: "python", label: "Python" },
  { id: "rust", label: "Rust" },
  { id: "sql", label: "SQL" },
  { id: "json", label: "JSON" },
  { id: "bash", label: "Bash / Shell" },
  { id: "yaml", label: "YAML" },
  { id: "markdown", label: "Markdown" },
];

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  value,
  onChange,
  placeholder = "支持 Markdown 语法、表格、代码块与网页富文本自动转换粘贴...",
  viewMode,
  onChangeViewMode,
  autoFocus = false,
  submitLabel = "收录",
  onSubmitShortcut,
  onToast,
  readOnly = false,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const lineNumCompRef = useRef(new Compartment());
  const readOnlyCompRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSubmitRef = useRef(onSubmitShortcut);
  const onToastRef = useRef(onToast);
  const smartPasteRef = useRef(true);
  const syncLockRef = useRef<"editor" | "preview" | null>(null);

  const [showLineNumbers, setShowLineNumbers] = useState(false);
  const [smartPaste, setSmartPaste] = useState(true);
  const [openMenu, setOpenMenu] = useState<"heading" | "code" | "table" | null>(null);
  const [tableHover, setTableHover] = useState<{ r: number; c: number }>({ r: 3, c: 3 });

  onChangeRef.current = onChange;
  onSubmitRef.current = onSubmitShortcut;
  onToastRef.current = onToast;
  smartPasteRef.current = smartPaste;

  const stats = useMemo(() => computeMarkdownStats(value), [value]);

  // Close toolbar dropdowns on outside click
  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-md-menu]")) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [openMenu]);

  // Mount CodeMirror 6 instance once
  useEffect(() => {
    if (!hostRef.current) return;

    const customFormatKeymap = Prec.highest(
      keymap.of([
        {
          key: "Mod-b",
          run: (v) => wrapSelection(v, "**", "**", "粗体文本"),
        },
        {
          key: "Mod-i",
          run: (v) => wrapSelection(v, "*", "*", "斜体文本"),
        },
        {
          key: "Mod-Shift-x",
          run: (v) => wrapSelection(v, "~~", "~~", "删除线"),
        },
        {
          key: "Mod-e",
          run: (v) => wrapSelection(v, "`", "`", "code"),
        },
        {
          key: "Mod-Shift-k",
          run: (v) => insertLink(v),
        },
        {
          key: "Mod-Enter",
          run: () => {
            if (onSubmitRef.current) {
              onSubmitRef.current();
              return true;
            }
            return false;
          },
        },
      ])
    );

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumCompRef.current.of(
          showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
        ),
        readOnlyCompRef.current.of(EditorState.readOnly.of(readOnly)),
        history(),
        drawSelection(),
        highlightActiveLine(),
        bracketMatching(),
        EditorView.lineWrapping,
        cmPlaceholder(placeholder),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        syntaxHighlighting(rpMarkdownHighlight),
        search({ top: true }),
        customFormatKeymap,
        keymap.of([
          ...markdownKeymap,
          indentWithTab,
          ...searchKeymap,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
        EditorView.domEventHandlers({
          paste(event, editorView) {
            if (!smartPasteRef.current || editorView.state.readOnly) return false;
            const cd = event.clipboardData;
            if (!cd) return false;
            const html = cd.getData("text/html");
            if (!html || !hasRichHtmlStructure(html)) return false;

            const converted = htmlToMarkdown(html);
            if (!converted) return false;

            event.preventDefault();
            const { from, to } = editorView.state.selection.main;
            editorView.dispatch({
              changes: { from, to, insert: converted },
              selection: { anchor: from + converted.length },
              scrollIntoView: true,
              userEvent: "input.paste",
            });
            onToastRef.current?.("已将富文本转为 Markdown（⌘Z 可撤销）");
            return true;
          },
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    if (autoFocus) {
      requestAnimationFrame(() => view.focus());
    }

    // Scroll sync: editor -> preview
    const scroller = view.scrollDOM;
    const onEditorScroll = () => {
      const preview = previewRef.current;
      if (!preview || syncLockRef.current === "preview") return;
      const maxEd = scroller.scrollHeight - scroller.clientHeight;
      const maxPv = preview.scrollHeight - preview.clientHeight;
      if (maxEd <= 0 || maxPv <= 0) return;
      syncLockRef.current = "editor";
      preview.scrollTop = (scroller.scrollTop / maxEd) * maxPv;
      requestAnimationFrame(() => {
        if (syncLockRef.current === "editor") syncLockRef.current = null;
      });
    };
    scroller.addEventListener("scroll", onEditorScroll, { passive: true });

    return () => {
      scroller.removeEventListener("scroll", onEditorScroll);
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reconfigure line numbers toggle
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: lineNumCompRef.current.reconfigure(
        showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
      ),
    });
  }, [showLineNumbers]);

  // Reconfigure readOnly state
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  // Keep CM6 synced when value changes externally (skip during IME composition!)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.composing) return;
    const current = view.state.doc.toString();
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  // Refresh CM layout measurements when toggling back from preview-only
  useEffect(() => {
    if (viewMode !== "preview") {
      requestAnimationFrame(() => viewRef.current?.requestMeasure());
    }
  }, [viewMode]);

  const runCmd = (fn: (view: EditorView) => boolean | void) => {
    const view = viewRef.current;
    if (!view || readOnly) return;
    if (viewMode === "preview") {
      onChangeViewMode("split");
      requestAnimationFrame(() => fn(view));
      return;
    }
    fn(view);
  };

  const handlePreviewScroll = () => {
    const view = viewRef.current;
    const preview = previewRef.current;
    if (!view || !preview || syncLockRef.current === "editor") return;
    const scroller = view.scrollDOM;
    const maxPv = preview.scrollHeight - preview.clientHeight;
    const maxEd = scroller.scrollHeight - scroller.clientHeight;
    if (maxPv <= 0 || maxEd <= 0) return;
    syncLockRef.current = "preview";
    scroller.scrollTop = (preview.scrollTop / maxPv) * maxEd;
    requestAnimationFrame(() => {
      if (syncLockRef.current === "preview") syncLockRef.current = null;
    });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const view = viewRef.current;
      if (view && value.trim().length > 0) {
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true,
        });
        onToast?.(`已插入「${file.name}」内容`);
      } else {
        onChange(text);
        onToast?.(`已载入「${file.name}」`);
      }
      if (viewMode === "preview") onChangeViewMode("write");
    } catch (err) {
      onToast?.(`读取文件失败: ${String(err)}`);
    }
  };

  const tbBtn =
    "h-7 min-w-[26px] px-1.5 rounded flex items-center justify-center text-[12px] transition-colors hover:bg-[var(--rp-hover)] disabled:opacity-40 cursor-pointer shrink-0";

  return (
    <div
      className="flex flex-col flex-1 min-h-0 rounded-lg border overflow-hidden"
      style={{
        background: "var(--rp-canvas)",
        borderColor: "var(--rp-border)",
      }}
    >
      {/* Hidden local text file loader */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.markdown,.txt,.csv"
        className="hidden"
        onChange={handleImportFile}
      />

      {/* Formatting Toolbar */}
      <div
        className="min-h-[38px] px-2 py-1 border-b flex items-center justify-between gap-2 shrink-0 flex-wrap"
        style={{
          background: "var(--rp-surface-subtle)",
          borderColor: "var(--rp-border)",
          color: "var(--rp-text-secondary)",
        }}
      >
        <div className="flex items-center gap-0.5 flex-wrap">
          <button
            type="button"
            className={tbBtn}
            title="撤销 (⌘Z)"
            onClick={() => runCmd((v) => undo(v))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <path
                d="M6.5 4 3 7.5 6.5 11M3.5 7.5H10a3 3 0 0 1 0 6H8"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={tbBtn}
            title="重做 (⇧⌘Z)"
            onClick={() => runCmd((v) => redo(v))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <path
                d="M9.5 4 13 7.5 9.5 11M12.5 7.5H6a3 3 0 0 0 0 6h2"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <span className="w-px h-4 mx-1" style={{ background: "var(--rp-border)" }} />

          {/* Heading Dropdown */}
          <div className="relative" data-md-menu>
            <button
              type="button"
              className={`${tbBtn} gap-0.5 px-2 font-medium`}
              title="标题层级"
              onClick={() => setOpenMenu((m) => (m === "heading" ? null : "heading"))}
            >
              <span>H</span>
              <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4.5 6.5 8 10l3.5-3.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            {openMenu === "heading" && (
              <div
                className="absolute left-0 top-8 w-28 rounded-lg border p-1 z-30 animate-in"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border-strong)",
                  boxShadow: "var(--rp-popover-shadow)",
                }}
              >
                {(
                  [
                    [0, "正文", "text-[12px] font-normal"],
                    [1, "标题 H1", "text-[14px] font-bold"],
                    [2, "标题 H2", "text-[13px] font-semibold"],
                    [3, "标题 H3", "text-[12.5px] font-semibold"],
                    [4, "标题 H4", "text-[12px] font-medium"],
                  ] as const
                ).map(([lvl, label, cls]) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      runCmd((v) => setHeadingLevel(v, lvl));
                    }}
                    className={`w-full text-left px-2 py-1 rounded hover:bg-[var(--rp-hover)] ${cls}`}
                    style={{ color: "var(--rp-text)" }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className={`${tbBtn} font-bold`}
            title="粗体 (⌘B)"
            onClick={() => runCmd((v) => wrapSelection(v, "**", "**", "粗体文本"))}
          >
            B
          </button>
          <button
            type="button"
            className={`${tbBtn} italic font-serif-ed`}
            title="斜体 (⌘I)"
            onClick={() => runCmd((v) => wrapSelection(v, "*", "*", "斜体文本"))}
          >
            I
          </button>
          <button
            type="button"
            className={`${tbBtn} line-through`}
            title="删除线 (⇧⌘X)"
            onClick={() => runCmd((v) => wrapSelection(v, "~~", "~~", "删除线"))}
          >
            S
          </button>
          <button
            type="button"
            className={`${tbBtn} font-mono-ed text-[11px]`}
            title="行内代码 (⌘E)"
            onClick={() => runCmd((v) => wrapSelection(v, "`", "`", "code"))}
          >
            {"</>"}
          </button>

          <span className="w-px h-4 mx-1" style={{ background: "var(--rp-border)" }} />

          <button
            type="button"
            className={tbBtn}
            title="引用"
            onClick={() => runCmd((v) => toggleLinePrefix(v, "> "))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <path
                d="M3 4v8M6.5 5h6.5M6.5 8.5h5M6.5 12h6.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={tbBtn}
            title="无序列表"
            onClick={() => runCmd((v) => toggleLinePrefix(v, "- "))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <circle cx="3" cy="4.5" r="1" fill="currentColor" />
              <circle cx="3" cy="8" r="1" fill="currentColor" />
              <circle cx="3" cy="11.5" r="1" fill="currentColor" />
              <path
                d="M6 4.5h7M6 8h7M6 11.5h7"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={tbBtn}
            title="有序列表"
            onClick={() => runCmd((v) => toggleOrderedList(v))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <path
                d="M2.5 3.6h1v2.6M2.2 10c0-.6.5-1 1-1s1 .4 1 1-.6 1.1-1.7 2h2"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M6.5 4.8h6.5M6.5 10.6h6.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className={tbBtn}
            title="任务列表"
            onClick={() => runCmd((v) => toggleLinePrefix(v, "- [ ] "))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <rect
                x="2.2"
                y="3.5"
                width="4"
                height="4"
                rx="0.8"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <path
                d="m3.1 10.9 1 1 2-2.2M8 5.5h5.5M8 10.8h5.5"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <span className="w-px h-4 mx-1" style={{ background: "var(--rp-border)" }} />

          <button
            type="button"
            className={tbBtn}
            title="插入链接 (⇧⌘K)"
            onClick={() => runCmd((v) => insertLink(v))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <path
                d="M6.5 9.5a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4L7.4 4.6M9.5 6.5a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l1.1-1.1"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
          </button>

          {/* Code block language dropdown */}
          <div className="relative" data-md-menu>
            <button
              type="button"
              className={`${tbBtn} gap-0.5 px-1.5`}
              title="插入代码块"
              onClick={() => setOpenMenu((m) => (m === "code" ? null : "code"))}
            >
              <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
                <rect
                  x="2"
                  y="2.5"
                  width="12"
                  height="11"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
                <path
                  d="m6 6.2-1.8 1.8L6 9.8M10 6.2 11.8 8 10 9.8"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            {openMenu === "code" && (
              <div
                className="absolute left-0 top-8 w-36 rounded-lg border p-1 z-30 animate-in max-h-60 overflow-y-auto"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border-strong)",
                  boxShadow: "var(--rp-popover-shadow)",
                }}
              >
                {CODE_LANGS.map((lang) => (
                  <button
                    key={lang.id || "plain"}
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      runCmd((v) => insertCodeBlock(v, lang.id));
                    }}
                    className="w-full text-left px-2 py-1 rounded text-[12px] hover:bg-[var(--rp-hover)]"
                    style={{ color: "var(--rp-text)" }}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Table size picker */}
          <div className="relative" data-md-menu>
            <button
              type="button"
              className={tbBtn}
              title="插入 GFM 表格"
              onClick={() => setOpenMenu((m) => (m === "table" ? null : "table"))}
            >
              <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
                <rect
                  x="2"
                  y="3"
                  width="12"
                  height="10"
                  rx="1.5"
                  stroke="currentColor"
                  strokeWidth="1.3"
                />
                <path
                  d="M2 6.5h12M6 6.5V13M10 6.5V13"
                  stroke="currentColor"
                  strokeWidth="1.2"
                />
              </svg>
            </button>
            {openMenu === "table" && (
              <div
                className="absolute left-0 top-8 rounded-lg border p-2.5 z-30 animate-in"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border-strong)",
                  boxShadow: "var(--rp-popover-shadow)",
                }}
              >
                <div
                  className="text-[11px] mb-1.5 font-mono-ed"
                  style={{ color: "var(--rp-text-secondary)" }}
                >
                  表格：{tableHover.r} 行 × {tableHover.c} 列
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {Array.from({ length: 6 }, (_, rIdx) =>
                    Array.from({ length: 6 }, (_, cIdx) => {
                      const r = rIdx + 1;
                      const c = cIdx + 1;
                      const active = r <= tableHover.r && c <= tableHover.c;
                      return (
                        <button
                          key={`${r}-${c}`}
                          type="button"
                          onMouseEnter={() => setTableHover({ r, c: Math.max(2, c) })}
                          onClick={() => {
                            setOpenMenu(null);
                            runCmd((v) => insertTable(v, r, Math.max(2, c)));
                          }}
                          className="w-4 h-4 rounded-[3px] border transition-colors"
                          style={{
                            background: active ? "var(--rp-cite-bg)" : "transparent",
                            borderColor: active
                              ? "var(--rp-border-strong)"
                              : "var(--rp-border)",
                          }}
                          title={`插入 ${r} 行 × ${Math.max(2, c)} 列表格`}
                        />
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className={tbBtn}
            title="插入分割线"
            onClick={() => runCmd((v) => insertHorizontalRule(v))}
          >
            <span className="font-mono-ed text-[11px]">―</span>
          </button>

          <span className="w-px h-4 mx-1" style={{ background: "var(--rp-border)" }} />

          <button
            type="button"
            className={tbBtn}
            title="查找与替换 (⌘F)"
            onClick={() => runCmd((v) => openSearchPanel(v))}
          >
            <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
              <circle cx="7" cy="7" r="4.2" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="m10.2 10.2 3 3"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className={`${tbBtn} gap-1 px-1.5 text-[11.5px]`}
            title="从本地 .md / .txt 文件载入文本"
            onClick={() => fileInputRef.current?.click()}
          >
            <svg width="12.5" height="12.5" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 10V2.5M5 5.5 8 2.5l3 3M2.5 11v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="hidden sm:inline">导入</span>
          </button>
        </div>

        {/* View Mode Segmented Switch */}
        <div
          className="flex items-center p-0.5 rounded-md border shrink-0"
          style={{
            background: "var(--rp-canvas)",
            borderColor: "var(--rp-border)",
          }}
        >
          {(
            [
              ["write", "编辑"],
              ["split", "分屏"],
              ["preview", "预览"],
            ] as const
          ).map(([id, label]) => {
            const active = viewMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeViewMode(id)}
                className="px-2 py-0.5 rounded text-[11.5px] transition-colors cursor-pointer"
                style={{
                  background: active ? "var(--rp-active)" : "transparent",
                  color: active ? "var(--rp-text)" : "var(--rp-text-muted)",
                  fontWeight: active ? 500 : 400,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Editor + Preview Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Source Pane (kept mounted so undo history & cursor persist across modes!) */}
        <div
          ref={hostRef}
          className={`rp-cm-host min-w-0 ${
            viewMode === "preview"
              ? "hidden"
              : viewMode === "split"
              ? "flex flex-col w-1/2 border-r"
              : "flex flex-col w-full"
          }`}
          style={{ borderColor: "var(--rp-border)" }}
        />

        {/* Preview Pane */}
        {viewMode !== "write" && (
          <div
            ref={previewRef}
            onScroll={handlePreviewScroll}
            className={`rp-scroll min-w-0 px-6 py-4 ${
              viewMode === "split" ? "w-1/2" : "w-full"
            }`}
            style={{ background: "var(--rp-surface)" }}
          >
            {value.trim() ? (
              <div className="rp-prose text-[14px]" style={{ color: "var(--rp-text)" }}>
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    table: ({ children }) => (
                      <div className="rp-table-wrap">
                        <table>{children}</table>
                      </div>
                    ),
                    a: ({ href, children }) => (
                      <a
                        href={href}
                        onClick={(e) => {
                          e.preventDefault();
                          if (href) onToast?.(`链接预览：${href}`);
                        }}
                        title={href}
                      >
                        {children}
                      </a>
                    ),
                  }}
                >
                  {value}
                </ReactMarkdown>
              </div>
            ) : (
              <div
                className="h-full flex items-center justify-center text-[12.5px]"
                style={{ color: "var(--rp-text-muted)" }}
              >
                实时预览区域：输入 Markdown 后即可在此查看排版效果
              </div>
            )}
          </div>
        )}
      </div>

      {/* Status Bar */}
      <div
        className="h-7 px-3 border-t flex items-center justify-between gap-2 text-[11px] shrink-0 select-none"
        style={{
          background: "var(--rp-surface-subtle)",
          borderColor: "var(--rp-border)",
          color: "var(--rp-text-muted)",
        }}
      >
        <div className="flex items-center gap-2.5 font-mono-ed truncate">
          <span>{stats.chars} 字符</span>
          <span>·</span>
          <span>{stats.words} 词</span>
          <span>·</span>
          <span>{stats.lines} 行</span>
          {stats.readingMinutes > 0 && (
            <>
              <span className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">约 {stats.readingMinutes} 分钟</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowLineNumbers((v) => !v)}
            className="px-1.5 py-0.5 rounded transition-colors cursor-pointer"
            style={{
              background: showLineNumbers ? "var(--rp-active)" : "transparent",
              color: showLineNumbers ? "var(--rp-text)" : "var(--rp-text-muted)",
            }}
            title="显示或隐藏行号"
          >
            行号
          </button>
          <button
            type="button"
            onClick={() => setSmartPaste((v) => !v)}
            className="px-1.5 py-0.5 rounded transition-colors cursor-pointer"
            style={{
              background: smartPaste ? "var(--rp-ok-bg)" : "transparent",
              color: smartPaste ? "var(--rp-ok-fg)" : "var(--rp-text-muted)",
            }}
            title="从网页、Notion 或飞书粘贴富文本时自动转为 Markdown"
          >
            富文本转 MD
          </button>
          {onSubmitShortcut && (
            <span className="hidden md:inline font-mono-ed">
              ⌘Enter {submitLabel}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
