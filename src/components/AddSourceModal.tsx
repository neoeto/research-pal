import React, { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { extractPdfPagesFromBase64 } from "../lib/pdfExtract";
import type { Source } from "../types";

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

  const handleSubmit = async () => {
    setError(null);
    setSuggestBrowserUrl(null);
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
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={{ background: "rgba(20, 19, 16, 0.34)", backdropFilter: "blur(2px)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="rp-glass-modal w-full max-w-lg rounded-2xl border overflow-hidden animate-in"
        style={{
          background: "var(--rp-surface)",
          borderColor: "var(--rp-border-strong)",
          boxShadow: "var(--rp-popover-shadow)",
        }}
      >
        <div
          className="px-4 py-3 border-b flex items-center justify-between"
          style={{ borderColor: "var(--rp-border)" }}
        >
          <h3 className="text-[13.5px] font-semibold" style={{ color: "var(--rp-text)" }}>
            添加资料到当前专题
          </h3>
          <button
            onClick={onClose}
            className="text-base px-1"
            style={{ color: "var(--rp-text-muted)" }}
          >
            ×
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-3 gap-2 text-[12px]">
            {(
              [
                ["url", "网页 URL", "静态抓取或内置浏览"],
                ["file", "本地文件", "PDF / DOCX / MD / CSV"],
                ["text", "粘贴文本", "零散片段 / 摘录"],
              ] as const
            ).map(([id, label, sub]) => (
              <button
                key={id}
                onClick={() => {
                  setKind(id);
                  setError(null);
                  setSuggestBrowserUrl(null);
                }}
                className="px-3 py-2 rounded-lg border text-left transition-colors"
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
          ) : (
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
                rows={kind === "url" ? 2 : 5}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                value={payload}
                onChange={(e) => setPayload(e.target.value)}
                placeholder={
                  kind === "url"
                    ? "输入 https://..."
                    : "粘贴调研正文、网页摘录或 Markdown 笔记..."
                }
                className="w-full p-3 rounded-md border text-[12.5px] outline-none resize-none"
                style={{
                  background: "var(--rp-canvas)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />
            </>
          )}

          {error && (
            <div
              className="rounded-lg border px-3 py-2 text-[12px] space-y-2"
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

          <div className="flex items-center justify-between pt-1">
            <span
              className="text-[11px]"
              style={{ color: "var(--rp-text-muted)" }}
            >
              入库后自动生成摘要并写入本地目录与索引
            </span>
            {kind !== "file" && (
              <button
                disabled={busy}
                onClick={handleSubmit}
                className="h-8 px-3.5 rounded-md text-[12.5px] font-medium disabled:opacity-50"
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
