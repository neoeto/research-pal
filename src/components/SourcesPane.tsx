import React, { useState } from "react";
import type { Source, Space } from "../types";

interface SourcesPaneProps {
  hidden?: boolean;
  space: Space | null;
  sources: Source[];
  activeSourceId: string | null;
  isReaderOpen: boolean;
  onAddClick: () => void;
  onSelectSource: (source: Source) => void;
  onToggleSelected: (source: Source, selected: boolean) => void;
  onToggleAll: (selected: boolean) => void;
  onDeleteSource: (source: Source) => void;
  onRevealSpaceDir: () => void;
}

const TYPE_LABEL: Record<string, string> = {
  pdf: "PDF",
  web: "网页快照",
  md: "Markdown",
  docx: "DOCX",
  txt: "TXT",
  csv: "CSV",
  note: "笔记",
};

export const SourcesPane: React.FC<SourcesPaneProps> = ({
  hidden = false,
  space,
  sources,
  activeSourceId,
  isReaderOpen,
  onAddClick,
  onSelectSource,
  onToggleSelected,
  onToggleAll,
  onDeleteSource,
  onRevealSpaceDir,
}) => {
  const [filter, setFilter] = useState<"all" | "web" | "pdf" | "doc">("all");
  const selectedCount = sources.filter((s) => s.selected).length;
  const allSelected = sources.length > 0 && selectedCount === sources.length;

  const filtered = sources.filter((s) => {
    if (filter === "all") return true;
    if (filter === "web") return s.sourceType === "web";
    if (filter === "pdf") return s.sourceType === "pdf";
    return !["web", "pdf"].includes(s.sourceType);
  });

  const badgeStyle = (t: string): React.CSSProperties => {
    if (t === "pdf")
      return { background: "var(--rp-danger-bg)", color: "var(--rp-danger-fg)" };
    if (t === "web")
      return { background: "var(--rp-info-bg)", color: "var(--rp-info-fg)" };
    return { background: "var(--rp-ok-bg)", color: "var(--rp-ok-fg)" };
  };

  return (
    <aside
      className={`rp-glass-pane flex-col min-h-0 border-r ${
        hidden ? "hidden" : "flex"
      }`}
      style={{
        background: "var(--rp-sidebar)",
        borderColor: "var(--rp-border)",
      }}
    >
      <div className="px-3.5 pt-3.5 pb-2.5 shrink-0">
        <div className="flex items-center justify-between">
          <h2
            className="text-[12px] font-semibold tracking-wider uppercase"
            style={{ color: "var(--rp-text-muted)" }}
          >
            资料库
          </h2>
          <span
            className="text-[11px] font-mono-ed"
            style={{ color: "var(--rp-text-muted)" }}
          >
            已选 {selectedCount} / {sources.length}
          </span>
        </div>

        <button
          onClick={onAddClick}
          className="mt-2.5 w-full text-left rounded-lg border border-dashed px-3 py-2.5 cursor-pointer transition-colors"
          style={{
            borderColor: "var(--rp-border-strong)",
            background: "var(--rp-surface-subtle)",
          }}
        >
          <div className="flex items-center gap-2">
            <div
              className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
              style={{
                background: "var(--rp-cite-bg)",
                color: "var(--rp-cite-fg)",
              }}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M8 3.5v9M3.5 8h9"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <div
                className="text-[12.5px] font-medium"
                style={{ color: "var(--rp-text)" }}
              >
                添加资料或选择文件
              </div>
              <div
                className="text-[11px] truncate"
                style={{ color: "var(--rp-text-muted)" }}
              >
                URL · PDF · DOCX · MD · 粘贴文本
              </div>
            </div>
          </div>
        </button>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {(
              [
                ["all", "全部"],
                ["web", "网页"],
                ["pdf", "PDF"],
                ["doc", "笔记"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setFilter(id)}
                className="px-2 py-0.5 rounded text-[11.5px] transition-colors"
                style={{
                  background: filter === id ? "var(--rp-active)" : "transparent",
                  color:
                    filter === id ? "var(--rp-text)" : "var(--rp-text-secondary)",
                  fontWeight: filter === id ? 500 : 400,
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {sources.length > 0 && (
            <button
              onClick={() => onToggleAll(!allSelected)}
              className="text-[11px] transition-colors"
              style={{ color: "var(--rp-text-muted)" }}
            >
              {allSelected ? "全不选" : "全选"}
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 rp-scroll px-2.5 pb-3 space-y-1">
        {filtered.length === 0 ? (
          <div
            className="px-3 py-8 text-center text-[12px]"
            style={{ color: "var(--rp-text-muted)" }}
          >
            暂无匹配资料，点击上方「添加资料」或通过内置浏览器收录网页。
          </div>
        ) : (
          filtered.map((s) => {
            const active = isReaderOpen && activeSourceId === s.id;
            return (
              <div
                key={s.id}
                onClick={() => onSelectSource(s)}
                className="group rounded-lg px-2.5 py-2 border transition-colors cursor-pointer"
                style={{
                  background: active ? "var(--rp-surface)" : "transparent",
                  borderColor: active
                    ? "var(--rp-border-strong)"
                    : "transparent",
                }}
              >
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="rp-check mt-0.5"
                    checked={s.selected}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onToggleSelected(s, e.target.checked)}
                    title="勾选后参与本次问答检索"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1.5 mb-0.5">
                      <span
                        className="text-[10.5px] font-medium px-1.5 rounded"
                        style={badgeStyle(s.sourceType)}
                      >
                        {TYPE_LABEL[s.sourceType] ?? s.sourceType}
                      </span>
                      <div className="flex items-center gap-1">
                        <span
                          className="text-[10.5px] font-mono-ed"
                          style={{ color: "var(--rp-text-muted)" }}
                        >
                          [{s.seqNum}] {s.lang}
                          {s.pageCount ? ` · ${s.pageCount}页` : ""}
                        </span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSource(s);
                          }}
                          title="删除资料"
                          className="opacity-0 group-hover:opacity-100 text-[12px] px-1 rounded transition-opacity"
                          style={{ color: "var(--rp-danger-fg)" }}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    <div
                      className="text-[12.5px] font-medium leading-snug line-clamp-2"
                      style={{ color: "var(--rp-text)" }}
                    >
                      {s.title}
                    </div>
                    {s.tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {s.tags.slice(0, 2).map((t) => (
                          <span
                            key={t}
                            className="text-[10.5px] px-1.5 rounded"
                            style={{
                              background: "var(--rp-surface-subtle)",
                              color: "var(--rp-text-secondary)",
                            }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div
        className="px-3.5 py-2.5 border-t shrink-0 flex items-center justify-between text-[11px]"
        style={{
          borderColor: "var(--rp-border)",
          color: "var(--rp-text-muted)",
        }}
      >
        <button
          onClick={onRevealSpaceDir}
          className="flex items-center gap-1.5 truncate font-mono-ed hover:underline"
          title="在 Finder 中打开此专题本地目录"
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ background: "#4E8A56" }}
          />
          {space?.slug || "space"}/
        </button>
        <span className="shrink-0">FTS5 + Vec</span>
      </div>
    </aside>
  );
};
