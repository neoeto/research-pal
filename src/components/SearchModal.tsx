import React, { useEffect, useState } from "react";
import { api } from "../api";
import type { SearchHit } from "../types";

interface SearchModalProps {
  spaceId: string;
  onClose: () => void;
  onSelectHit: (hit: SearchHit) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  spaceId,
  onClose,
  onSelectHit,
}) => {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.searchSpace(spaceId, q);
        setHits(res);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [query, spaceId]);

  return (
    <div
      className="fixed inset-0 z-[75] flex items-start justify-center pt-20 p-4"
      style={{ background: "rgba(20, 19, 16, 0.25)", backdropFilter: "blur(2px)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-xl rounded-2xl border overflow-hidden animate-in"
        style={{
          background: "var(--rp-surface)",
          borderColor: "var(--rp-border-strong)",
          boxShadow: "var(--rp-popover-shadow)",
        }}
      >
        <div
          className="px-4 py-3 border-b flex items-center gap-2.5"
          style={{ borderColor: "var(--rp-border)" }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            style={{ color: "var(--rp-text-muted)" }}
          >
            <circle
              cx="7"
              cy="7"
              r="4.5"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="M10.5 10.5 13.5 13.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
          <input
            autoFocus
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索当前专题内的全文、PDF 段落与笔记..."
            className="flex-1 bg-transparent outline-none text-[13.5px]"
            style={{ color: "var(--rp-text)" }}
          />
          <kbd>ESC</kbd>
        </div>

        <div className="max-h-[380px] rp-scroll p-2 space-y-1">
          {loading && (
            <div
              className="px-3 py-6 text-center text-[12px]"
              style={{ color: "var(--rp-text-muted)" }}
            >
              正在检索...
            </div>
          )}
          {!loading && query.trim() && hits.length === 0 && (
            <div
              className="px-3 py-6 text-center text-[12px]"
              style={{ color: "var(--rp-text-muted)" }}
            >
              未找到匹配片段
            </div>
          )}
          {hits.map((h) => (
            <button
              key={h.chunkId}
              onClick={() => {
                onSelectHit(h);
                onClose();
              }}
              className="w-full text-left px-3 py-2.5 rounded-lg transition-colors"
              style={{ color: "var(--rp-text)" }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = "var(--rp-hover)")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = "transparent")
              }
            >
              <div className="flex items-center justify-between gap-2 text-[12px] mb-1">
                <span className="font-medium truncate">
                  [{h.sourceNum}] {h.sourceTitle}
                </span>
                <span
                  className="font-mono-ed text-[11px] shrink-0"
                  style={{ color: "var(--rp-text-muted)" }}
                >
                  {h.locationLabel}
                </span>
              </div>
              <p
                className="text-[12px] line-clamp-2"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                {h.snippet}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
