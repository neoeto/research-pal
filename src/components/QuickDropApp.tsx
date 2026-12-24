import React, { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { applyAppearanceClasses } from "../appearance";
import { extractPdfPagesFromBase64 } from "../lib/pdfExtract";
import type { AppSettings, Space } from "../types";
import { Select } from "./Select";

export default function QuickDropApp() {
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [spaceId, setSpaceId] = useState<string>("");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null
  );

  const reloadMeta = useCallback(async () => {
    try {
      const [st, sps] = await Promise.all([api.getSettings(), api.listSpaces()]);
      applyAppearanceClasses(st.appearance);
      setSpaces(sps);
      setSpaceId((prev) =>
        prev && sps.some((s) => s.id === prev) ? prev : sps[0]?.id ?? ""
      );
    } catch {
      // ignore initial race
    }
  }, []);

  useEffect(() => {
    const subscription = listen("backup-restored", () => {
      void reloadMeta();
    });
    return () => { void subscription.then(unlisten => unlisten()); };
  }, [reloadMeta]);

  useEffect(() => {
    reloadMeta();

    const unlisteners: Array<() => void> = [];
    listen<AppSettings>("settings-updated", (ev) => {
      applyAppearanceClasses(ev.payload.appearance);
    }).then((fn) => unlisteners.push(fn));

    listen("quick-drop-opened", () => {
      setStatus(null);
      reloadMeta();
    }).then((fn) => unlisteners.push(fn));

    const win = getCurrentWindow();
    win
      .onDragDropEvent((event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          setDragging(true);
        } else if (event.payload.type === "leave") {
          setDragging(false);
        } else if (event.payload.type === "drop") {
          setDragging(false);
          const paths = event.payload.paths || [];
          if (paths.length > 0) {
            ingestPaths(paths);
          }
        }
      })
      .then((fn) => unlisteners.push(fn));

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        api.hideQuickDrop();
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      unlisteners.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadMeta]);

  const ingestPaths = async (paths: string[]) => {
    if (!spaceId || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      let okCount = 0;
      for (const filePath of paths) {
        let pdfPages: Array<[number, string]> | undefined;
        if (filePath.toLowerCase().endsWith(".pdf")) {
          const b64 = await api.readFileBase64(filePath);
          pdfPages = await extractPdfPagesFromBase64(b64);
        }
        await api.importLocalFile(spaceId, filePath, pdfPages);
        okCount++;
      }
      setStatus({ kind: "ok", text: `已收录 ${okCount} 个文件` });
      setTimeout(() => api.hideQuickDrop(), 650);
    } catch (e) {
      setStatus({
        kind: "err",
        text: String(e).replace(/^DUPLICATE:\s*/, ""),
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePickFiles = async () => {
    if (!spaceId || busy) return;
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
    await ingestPaths(paths);
  };

  const handleSubmit = async () => {
    const val = input.trim();
    if (!val || !spaceId || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const isUrl =
        /^https?:\/\//i.test(val) ||
        (/^[^\s]+\.[^\s]{2,}$/.test(val) && !val.includes("\n"));
      if (isUrl) {
        const normalized = /^https?:\/\//i.test(val) ? val : `https://${val}`;
        try {
          await api.addUrlSource(spaceId, normalized);
          setInput("");
          setStatus({ kind: "ok", text: "已收录网页快照" });
          setTimeout(() => api.hideQuickDrop(), 650);
        } catch (err) {
          const msg = String(err);
          setStatus({
            kind: "err",
            text: msg.replace(/^(THIN_CONTENT|DUPLICATE):\s*/, ""),
          });
        }
      } else {
        await api.addTextSource(spaceId, "", val, "md");
        setInput("");
        setStatus({ kind: "ok", text: "已收录文本笔记" });
        setTimeout(() => api.hideQuickDrop(), 650);
      }
    } catch (e) {
      setStatus({
        kind: "err",
        text: String(e).replace(/^DUPLICATE:\s*/, ""),
      });
    } finally {
      setBusy(false);
    }
  };

  const openBrowserForUrl = async () => {
    const val = input.trim();
    const url = /^https?:\/\//i.test(val)
      ? val
      : val && !val.includes(" ")
      ? `https://${val}`
      : "https://www.bing.com";
    await api.openBrowserWindow(url);
    await api.hideQuickDrop();
  };

  return (
    <div
      className="h-full w-full flex flex-col border rounded-2xl overflow-hidden select-none"
      style={{
        background: "var(--rp-surface)",
        borderColor: "var(--rp-border-strong)",
      }}
    >
      {/* Drag Header */}
      <div
        data-tauri-drag-region
        className="h-10 px-3.5 border-b flex items-center justify-between shrink-0"
        style={{
          background: "var(--rp-chrome)",
          borderColor: "var(--rp-border)",
        }}
      >
        <div className="flex items-center gap-2">
          <div
            className="w-4 h-4 rounded flex items-center justify-center"
            style={{
              background: "var(--rp-accent)",
              color: "var(--rp-accent-fg)",
            }}
          >
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 2.5v7.5m0 0-2.5-2.5M8 10l2.5-2.5M3 12.5h10"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span
            className="text-[12.5px] font-semibold"
            style={{ color: "var(--rp-text)" }}
          >
            速丢框
          </span>
        </div>

        <div className="flex items-center gap-2">
          <kbd>⌥ Space</kbd>
          <button
            onClick={() => api.hideQuickDrop()}
            className="w-5 h-5 rounded flex items-center justify-center text-sm leading-none"
            style={{ color: "var(--rp-text-muted)" }}
          >
            ×
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 p-3.5 flex flex-col gap-2.5 min-h-0">
        {/* Target Space */}
        <div className="flex items-center gap-2 text-[12px]">
          <span
            className="shrink-0"
            style={{ color: "var(--rp-text-muted)" }}
          >
            收入专题
          </span>
          <div className="flex-1 min-w-0">
            <Select
              value={spaceId}
              onChange={setSpaceId}
              options={spaces.map((s) => ({
                value: s.id,
                label: s.name,
              }))}
            />
          </div>
        </div>

        {/* File Dropzone */}
        <button
          disabled={busy}
          onClick={handlePickFiles}
          className="rounded-xl border border-dashed py-3.5 px-3 text-center transition-colors disabled:opacity-60"
          style={{
            borderColor: dragging
              ? "var(--rp-accent)"
              : "var(--rp-border-strong)",
            background: dragging
              ? "var(--rp-active)"
              : "var(--rp-surface-subtle)",
          }}
        >
          <div
            className="text-[12.5px] font-medium"
            style={{ color: "var(--rp-text)" }}
          >
            {dragging
              ? "松手即可收录文件"
              : busy
              ? "正在解析并索引..."
              : "拖入或点击选择 PDF / DOCX / MD / TXT / CSV"}
          </div>
        </button>

        {/* Text / URL Input */}
        <textarea
          autoFocus
          rows={3}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder="粘贴网页 URL 或输入一段调研笔记（⌘Enter 立即收录）..."
          className="flex-1 w-full p-2.5 rounded-lg border text-[12.5px] outline-none resize-none"
          style={{
            background: "var(--rp-canvas)",
            borderColor: "var(--rp-border)",
            color: "var(--rp-text)",
          }}
        />

        {status && (
          <div
            className="text-[11.5px] px-2.5 py-1.5 rounded-md truncate"
            style={{
              background:
                status.kind === "ok" ? "var(--rp-ok-bg)" : "var(--rp-danger-bg)",
              color:
                status.kind === "ok" ? "var(--rp-ok-fg)" : "var(--rp-danger-fg)",
            }}
          >
            {status.text}
          </div>
        )}

        {/* Footer actions */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            onClick={openBrowserForUrl}
            className="text-[11.5px] px-2.5 py-1.5 rounded-md border"
            style={{
              borderColor: "var(--rp-border)",
              color: "var(--rp-text-secondary)",
            }}
          >
            需登录？内置浏览器打开
          </button>
          <button
            disabled={busy || !input.trim()}
            onClick={handleSubmit}
            className="text-[12px] font-medium px-3.5 py-1.5 rounded-md disabled:opacity-45"
            style={{
              background: "var(--rp-accent)",
              color: "var(--rp-accent-fg)",
            }}
          >
            {busy ? "收录中..." : "立即收录"}
          </button>
        </div>
      </div>
    </div>
  );
}
