import React, { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { extractPdfPagesFromBase64 } from "../lib/pdfExtract";
import type { Source } from "../types";
import { MarkdownEditor, type MarkdownViewMode } from "./MarkdownEditor";

interface AddSourceModalProps {
  spaceId: string;
  onClose: () => void;
  onAdded: (source: Source) => void;
  onOpenInBrowser: (url: string) => void;
  onToast: (msg: string) => void;
}

export const AddSourceModal: React.FC<AddSourceModalProps> = ({
  spaceId,
  onClose,
  onAdded,
  onOpenInBrowser,
  onToast,
}) => {
  const [kind, setKind] = useState<"url" | "file" | "text">("url");
  const [title, setTitle] = useState("");
  const [payload, setPayload] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestBrowserUrl, setSuggestBrowserUrl] = useState<string | null>(
    null
  );
  const [isMaximized, setIsMaximized] = useState(false);
  const [viewMode, setViewMode] = useState<MarkdownViewMode>("write");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);

  const hasTextDraft =
    kind === "text" && (payload.trim().length > 0 || title.trim().length > 0);

  const toggleMaximize = useCallback(() => {
    setIsMaximized((prev) => {
      const next = !prev;
      if (next && window.innerWidth >= 960) {
        setViewMode((vm) => (vm === "write" ? "split" : vm));
      } else if (!next && window.innerWidth < 1080) {
        setViewMode((vm) => (vm === "split" ? "write" : vm));
      }
      return next;
    });
  }, []);

  const requestClose = useCallback(() => {
    if (busy) return;
    if (hasTextDraft) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [busy, hasTextDraft, onClose]);

  const handlePickFile = async () => {
    setError(null);
    try {
      const selected = await open({
        multiple: true,
        filters: [
          {
            name: "支持文档",
            extensions: ["pdf", "docx", "md", "markdown", "txt", "csv"],
          },
        ],
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      setBusy(true);
      for (const filePath of paths) {
        let pdfPages: Array<[number, string]> | undefined;
        if (filePath.toLowerCase().endsWith(".pdf")) {
          onToast("正在使用 PDF.js 解析页面文本与页码...");
          const b64 = await api.readFileBase64(filePath);
          pdfPages = await extractPdfPagesFromBase64(b64);
        }
        const added = await api.importLocalFile(spaceId, filePath, pdfPages);
        onAdded(added);
      }
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = useCallback(async () => {
    if (busy) return;
    setError(null);
    setSuggestBrowserUrl(null);
    setConfirmDiscard(false);
    if (kind === "file") {
      await handlePickFile();
      return;
    }

    const body = payload.trim();
    if (!body) {
      setError("请输入内容或 URL");
      return;
    }

    setBusy(true);
    try {
      if (kind === "url") {
        const normalized =
          body.startsWith("http://") || body.startsWith("https://")
            ? body
            : `https://${body}`;
        try {
          const added = await api.addUrlSource(
            spaceId,
            normalized,
            title.trim() || undefined
          );
          onAdded(added);
          onClose();
        } catch (err) {
          const msg = String(err);
          const isDup = msg.includes("DUPLICATE:");
          setError(msg.replace(/^(THIN_CONTENT|DUPLICATE):\s*/, ""));
          if (!isDup) setSuggestBrowserUrl(normalized);
        }
      } else {
        const added = await api.addTextSource(
          spaceId,
          title.trim(),
          body,
          "md"
        );
        onAdded(added);
        onClose();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, kind, payload, spaceId, title, onAdded, onClose]);

  // Modal keyboard shortcuts: ⌘⇧M maximize toggle, layered Escape handling
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        kind === "text" &&
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "m"
      ) {
        e.preventDefault();
        toggleMaximize();
        return;
      }

      if (e.key === "Escape") {
        // Let CodeMirror close its search panel first
        if (
          e.defaultPrevented ||
          modalRef.current?.querySelector(".cm-panel.cm-search")
        ) {
          return;
        }
        e.preventDefault();
        if (confirmDiscard) {
          setConfirmDiscard(false);
          return;
        }
        if (kind === "text" && isMaximized) {
          toggleMaximize();
          return;
        }
        requestClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirmDiscard, isMaximized, kind, requestClose, toggleMaximize]);

  const isTextMode = kind === "text";
  const maximizedText = isTextMode && isMaximized;

  return (
    <div
      className={`fixed inset-0 z-[70] flex items-center justify-center ${
        maximizedText ? "p-0" : "p-4"
      }`}
      style={{
        background: maximizedText
          ? "var(--rp-canvas)"
          : "rgba(20, 19, 16, 0.34)",
        backdropFilter: maximizedText ? undefined : "blur(2px)",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !maximizedText) requestClose();
      }}
    >
      <div
        ref={modalRef}
        className={`flex flex-col overflow-hidden transition-[width,height,max-width,border-radius] duration-150 ${
          maximizedText
            ? "w-screen h-screen rounded-none border-0"
            : isTextMode
            ? "rp-glass-modal w-full max-w-4xl h-[78vh] min-h-[540px] max-h-[860px] rounded-2xl border animate-in"
            : "rp-glass-modal w-full max-w-lg rounded-2xl border animate-in"
        }`}
        style={{
          background: maximizedText ? "var(--rp-canvas)" : "var(--rp-surface)",
          borderColor: "var(--rp-border-strong)",
          boxShadow: maximizedText ? "none" : "var(--rp-popover-shadow)",
        }}
      >
        {/* Header (safe-area + drag region on macOS when maximized) */}
        <div
          data-tauri-drag-region={maximizedText ? true : undefined}
          className={`h-11 shrink-0 border-b flex items-center justify-between gap-2 select-none ${
            maximizedText ? "pl-[var(--rp-tl-inset)] pr-3" : "px-4"
          }`}
          style={{
            borderColor: "var(--rp-border)",
            background: maximizedText ? "var(--rp-chrome)" : undefined,
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <h3
              className="text-[13.5px] font-semibold truncate"
              style={{ color: "var(--rp-text)" }}
            >
              {maximizedText ? "粘贴文本 · Markdown 编辑" : "添加资料到当前专题"}
            </h3>
            {maximizedText && (
              <span
                className="text-[11px] font-mono-ed hidden sm:inline"
                style={{ color: "var(--rp-text-muted)" }}
              >
                ⌘⇧M 还原
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isTextMode && (
              <button
                type="button"
                onClick={toggleMaximize}
                title={isMaximized ? "还原窗口 (⌘⇧M)" : "最大化输入 (⌘⇧M)"}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--rp-hover)] transition-colors cursor-pointer"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                {isMaximized ? (
                  <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M6 2.5V6H2.5M10 13.5V10h3.5M13.5 6H10V2.5M2.5 10H6v3.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  <svg width="13.5" height="13.5" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={requestClose}
              title="关闭"
              className="w-7 h-7 rounded-md flex items-center justify-center text-base hover:bg-[var(--rp-hover)] transition-colors cursor-pointer"
              style={{ color: "var(--rp-text-muted)" }}
            >
              ×
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          className={`flex-1 min-h-0 flex flex-col gap-3 ${
            maximizedText ? "px-4 py-3" : "p-4"
          }`}
        >
          {/* Source Type Switcher (hidden when maximized for maximum writing space) */}
          {!maximizedText && (
            <div className="grid grid-cols-3 gap-2 text-[12px] shrink-0">
              {(
                [
                  ["url", "网页 URL", "静态抓取或内置浏览"],
                  ["file", "本地文件", "PDF / DOCX / MD / CSV"],
                  ["text", "粘贴文本", "Markdown / 摘录"],
                ] as const
              ).map(([id, label, sub]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setKind(id);
                    setError(null);
                    setSuggestBrowserUrl(null);
                    setConfirmDiscard(false);
                    if (id !== "text") setIsMaximized(false);
                  }}
                  className="px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer"
                  style={{
                    borderColor:
                      kind === id ? "var(--rp-accent)" : "var(--rp-border)",
                    background:
                      kind === id ? "var(--rp-surface-subtle)" : "transparent",
                  }}
                >
                  <div className="font-medium" style={{ color: "var(--rp-text)" }}>
                    {label}
                  </div>
                  <div
                    className="text-[11px] mt-0.5"
                    style={{ color: "var(--rp-text-muted)" }}
                  >
                    {sub}
                  </div>
                </button>
              ))}
            </div>
          )}

          {kind === "file" ? (
            <button
              disabled={busy}
              onClick={handlePickFile}
              className="w-full rounded-xl border border-dashed py-10 px-4 text-center transition-colors disabled:opacity-60"
              style={{
                borderColor: "var(--rp-border-strong)",
                background: "var(--rp-surface-subtle)",
              }}
            >
              <div
                className="text-[13.5px] font-medium"
                style={{ color: "var(--rp-text)" }}
              >
                {busy ? "正在解析并索引文件..." : "点击选择本地文件"}
              </div>
              <div
                className="text-[11.5px] mt-1"
                style={{ color: "var(--rp-text-muted)" }}
              >
                支持多选文本型 PDF、DOCX、Markdown、TXT、CSV
              </div>
            </button>
          ) : kind === "url" ? (
            <>
              <input
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="可选：资料标题（留空将自动从内容提取）"
                className="w-full h-9 px-3 rounded-md border text-[12.5px] outline-none"
                style={{
                  background: "var(--rp-canvas)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />
              <textarea
                rows={2}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                value={payload}
                onChange={(e) => setPayload(e.target.value)}
                placeholder="输入 https://..."
                className="w-full p-3 rounded-md border text-[12.5px] outline-none resize-none"
                style={{
                  background: "var(--rp-canvas)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />
            </>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col gap-2.5">
              <input
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="可选：资料标题（留空将自动从首行提取）"
                className={`w-full shrink-0 px-3 rounded-md border outline-none ${
                  maximizedText ? "h-10 text-[14px] font-medium" : "h-9 text-[12.5px]"
                }`}
                style={{
                  background: maximizedText ? "var(--rp-surface)" : "var(--rp-canvas)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />
              <MarkdownEditor
                value={payload}
                onChange={(v) => {
                  setPayload(v);
                  if (confirmDiscard) setConfirmDiscard(false);
                }}
                viewMode={viewMode}
                onChangeViewMode={setViewMode}
                autoFocus
                submitLabel="收录"
                onSubmitShortcut={handleSubmit}
                onToast={onToast}
              />
            </div>
          )}

          {confirmDiscard && (
            <div
              className="shrink-0 rounded-lg border px-3 py-2 text-[12px] flex items-center justify-between gap-3 animate-in"
              style={{
                background: "var(--rp-warn-bg)",
                borderColor: "var(--rp-warn-border)",
                color: "var(--rp-warn-fg)",
              }}
            >
              <span>有未保存的文本草稿，确定放弃并关闭吗？</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="px-2.5 py-1 rounded text-[11.5px] font-medium border cursor-pointer"
                  style={{
                    background: "var(--rp-surface)",
                    borderColor: "var(--rp-warn-border)",
                    color: "var(--rp-text)",
                  }}
                >
                  继续编辑
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 rounded text-[11.5px] font-medium cursor-pointer"
                  style={{
                    background: "var(--rp-danger-fg)",
                    color: "#FFFFFF",
                  }}
                >
                  放弃并关闭
                </button>
              </div>
            </div>
          )}

          {error && (
            <div
              className="shrink-0 rounded-lg border px-3 py-2 text-[12px] space-y-2"
              style={{
                background: "var(--rp-danger-bg)",
                borderColor: "var(--rp-danger-border)",
                color: "var(--rp-danger-fg)",
              }}
            >
              <div>{error}</div>
              {suggestBrowserUrl && (
                <button
                  onClick={() => {
                    onClose();
                    onOpenInBrowser(suggestBrowserUrl);
                  }}
                  className="px-2.5 py-1 rounded text-[11.5px] font-medium"
                  style={{
                    background: "var(--rp-accent)",
                    color: "var(--rp-accent-fg)",
                  }}
                >
                  在内置浏览器打开并登录收录
                </button>
              )}
            </div>
          )}

          {/* Footer */}
          <div className="shrink-0 flex items-center justify-between pt-0.5 gap-3">
            <span
              className="text-[11px] truncate"
              style={{ color: "var(--rp-text-muted)" }}
            >
              入库后自动生成摘要并写入本地目录与索引
            </span>
            {kind !== "file" && (
              <button
                disabled={busy}
                onClick={handleSubmit}
                className="h-8 px-3.5 rounded-md text-[12.5px] font-medium disabled:opacity-50 shrink-0 cursor-pointer"
                style={{
                  background: "var(--rp-accent)",
                  color: "var(--rp-accent-fg)",
                }}
              >
                {busy ? "收录中..." : "收录并索引"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
