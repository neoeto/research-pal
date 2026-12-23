import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ChatMessage, ChatSession, Citation } from "../types";
import { Select } from "./Select";

interface ChatPaneProps {
  hidden?: boolean;
  isMaximized?: boolean;
  selectedCount: number;
  sessions: ChatSession[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  asking: boolean;
  closedBook: boolean;
  modelHint: string;
  onToggleClosedBook: () => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onAsk: (question: string) => void;
  onSaveAsNote: (msg: ChatMessage) => void;
  onJumpCitation: (cite: Citation) => void;
}

export const ChatPane: React.FC<ChatPaneProps> = ({
  hidden = false,
  isMaximized = false,
  selectedCount,
  sessions,
  activeSessionId,
  messages,
  asking,
  closedBook,
  modelHint,
  onToggleClosedBook,
  onSelectSession,
  onNewSession,
  onAsk,
  onSaveAsNote,
  onJumpCitation,
}) => {
  const [input, setInput] = useState("");
  const [hoveredCite, setHoveredCite] = useState<{
    cite: Citation;
    x: number;
    y: number;
  } | null>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [messages.length, asking]);

  const submit = (text?: string) => {
    const q = (text ?? input).trim();
    if (!q || asking) return;
    onAsk(q);
    if (text === undefined) setInput("");
  };

  const renderAssistantText = (msg: ChatMessage) => {
    const citeMap = new Map(msg.citations.map((c) => [c.marker, c]));
    const transformed = msg.content.replace(/\[(\d+)\]/g, "[[$1]](#rcite-$1)");

    return (
      <div className="rp-prose text-[13px]" style={{ color: "var(--rp-text)" }}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children }) => {
              if (href && href.startsWith("#rcite-")) {
                const n = Number(href.replace("#rcite-", ""));
                const cite = citeMap.get(n);
                if (!cite) return <span>[{n}]</span>;
                return (
                  <button
                    className="cite-btn"
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const popW = 320;
                      const x = Math.max(
                        12,
                        Math.min(
                          window.innerWidth - popW - 12,
                          rect.left - popW / 2 + rect.width / 2
                        )
                      );
                      const y =
                        rect.bottom + 150 > window.innerHeight
                          ? rect.top - 150
                          : rect.bottom + 8;
                      setHoveredCite({ cite, x, y });
                    }}
                    onMouseLeave={() => setHoveredCite(null)}
                    onClick={() => {
                      setHoveredCite(null);
                      onJumpCitation(cite);
                    }}
                  >
                    [{n}]
                  </button>
                );
              }
              return <span>{children}</span>;
            },
          }}
        >
          {transformed}
        </ReactMarkdown>
      </div>
    );
  };

  return (
    <aside
      className={`rp-glass-pane flex-col min-h-0 ${
        isMaximized ? "border-l-0" : "border-l"
      } ${hidden ? "hidden" : "flex"}`}
      style={{
        background: "var(--rp-sidebar)",
        borderColor: "var(--rp-border)",
      }}
    >
      {/* Header */}
      <div
        className="h-11 px-3.5 shrink-0 flex items-center justify-between gap-2 border-b"
        style={{ borderColor: "var(--rp-border)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="text-[12.5px] font-semibold"
            style={{ color: "var(--rp-text)" }}
          >
            出处问答
          </span>
          <span
            className="text-[11px] px-1.5 py-0.5 rounded font-mono-ed shrink-0"
            style={{
              background: "var(--rp-cite-bg)",
              color: "var(--rp-cite-fg)",
            }}
          >
            {selectedCount} 份
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label
            className="flex items-center gap-1.5 cursor-pointer text-[11.5px]"
            title="默认严格基于所选资料回答；关闭后允许补充模型背景知识，并显式标注来源"
          >
            <span
              style={{
                color: closedBook ? "var(--rp-ok-fg)" : "var(--rp-info-fg)",
                fontWeight: 500,
              }}
            >
              {closedBook ? "严格闭卷" : "允许补充"}
            </span>
            <button
              role="switch"
              aria-checked={closedBook}
              data-on={String(closedBook)}
              onClick={onToggleClosedBook}
              className="rp-switch"
            />
          </label>
          <button
            onClick={onNewSession}
            title="新建对话"
            className="w-6 h-6 rounded flex items-center justify-center"
            style={{ color: "var(--rp-text-secondary)" }}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <path
                d="M11.5 2.5a1.4 1.4 0 0 1 2 2L6 12l-3 .7.7-3 7.8-7.2Z"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>

      {/* Optional session selector if multiple */}
      {sessions.length > 1 && (
        <div
          className="px-3.5 py-1.5 border-b flex items-center gap-2 text-[11px]"
          style={{ borderColor: "var(--rp-border)" }}
        >
          <span style={{ color: "var(--rp-text-muted)" }} className="shrink-0">会话：</span>
          <div className="flex-1 min-w-0">
            <Select
              variant="compact"
              value={activeSessionId || ""}
              onChange={(sid) => onSelectSession(sid)}
              options={sessions.map((s) => ({ value: s.id, label: s.title }))}
            />
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={feedRef} className="flex-1 rp-scroll px-3.5 py-4">
        <div
          className={`space-y-4 ${
            isMaximized ? "max-w-3xl mx-auto w-full" : ""
          }`}
        >
        {messages.length === 0 ? (
          <div
            className="px-3 py-10 text-center space-y-2 text-[12.5px]"
            style={{ color: "var(--rp-text-muted)" }}
          >
            <p className="font-medium" style={{ color: "var(--rp-text-secondary)" }}>
              基于左侧勾选的资料开始提问
            </p>
            <p className="leading-relaxed">
              每条回答都会附上可点击的 [1]、[2] 出处角标；未配置模型 API Key 时也会自动返回本地混合检索命中的原文片段。
            </p>
          </div>
        ) : (
          messages.map((m) => {
            if (m.role === "user") {
              return (
                <div key={m.id} className="flex justify-end animate-in">
                  <div
                    className="max-w-[88%] rounded-xl rounded-tr-sm px-3.5 py-2.5 text-[13px] leading-relaxed"
                    style={{
                      background: "var(--rp-accent)",
                      color: "var(--rp-accent-fg)",
                    }}
                  >
                    {m.content}
                  </div>
                </div>
              );
            }

            return (
              <div key={m.id} className="space-y-2 animate-in">
                <div
                  className="rounded-lg border px-3.5 py-3"
                  style={{
                    background: "var(--rp-surface)",
                    borderColor: "var(--rp-border)",
                  }}
                >
                  {m.notFound && (
                    <div className="mb-2">
                      <span
                        className="text-[10.5px] font-medium px-1.5 py-0.5 rounded"
                        style={{
                          background: "var(--rp-ok-bg)",
                          color: "var(--rp-ok-fg)",
                        }}
                      >
                        严格闭卷 · 未找到直接依据
                      </span>
                    </div>
                  )}

                  {renderAssistantText(m)}

                  <div
                    className="mt-3 pt-2 border-t flex items-center justify-between text-[11px]"
                    style={{
                      borderColor: "var(--rp-border)",
                      color: "var(--rp-text-muted)",
                    }}
                  >
                    <span>
                      检索 {m.citations.length} 处 ·{" "}
                      {m.closedBook ? "闭卷校验" : "含补充模式"}
                    </span>
                    <button
                      onClick={() => onSaveAsNote(m)}
                      disabled={Boolean(m.savedAsNoteId)}
                      className="px-1.5 py-0.5 rounded font-medium disabled:opacity-70"
                      style={{
                        color: m.savedAsNoteId
                          ? "var(--rp-ok-fg)"
                          : "var(--rp-text-secondary)",
                      }}
                    >
                      {m.savedAsNoteId ? "已沉淀为笔记" : "沉淀为笔记"}
                    </button>
                  </div>
                </div>

                {m.supplement && (
                  <div
                    className="rounded-lg border border-dashed px-3.5 py-2.5 text-[12.5px] leading-relaxed"
                    style={{
                      background: "var(--rp-info-bg)",
                      borderColor: "var(--rp-info-border)",
                    }}
                  >
                    <div className="mb-1">
                      <span
                        className="text-[10.5px] font-medium px-1.5 py-0.5 rounded"
                        style={{
                          background: "var(--rp-surface)",
                          color: "var(--rp-info-fg)",
                        }}
                      >
                        AI 补充 · 非来源内容
                      </span>
                    </div>
                    <p style={{ color: "var(--rp-text-secondary)" }}>
                      {m.supplement}
                    </p>
                  </div>
                )}
              </div>
            );
          })
        )}

        {asking && (
          <div
            className="rounded-lg border px-3.5 py-3 text-[12.5px] animate-in"
            style={{
              background: "var(--rp-surface)",
              borderColor: "var(--rp-border)",
              color: "var(--rp-text-muted)",
            }}
          >
            正在检索并校验出处...
          </div>
        )}
        </div>
      </div>

      {/* Composer */}
      <div
        className="px-3 pb-3 pt-2 border-t shrink-0"
        style={{ borderColor: "var(--rp-border)" }}
      >
        <div className={isMaximized ? "max-w-3xl mx-auto w-full" : ""}>
        <div className="flex items-center gap-1.5 mb-2 overflow-x-auto whitespace-nowrap">
          {["总结这些资料的核心结论", "有哪些关键步骤或注意点"].map((q) => (
            <button
              key={q}
              onClick={() => submit(q)}
              className="px-2 py-1 rounded-md border text-[11.5px] transition-colors"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text-secondary)",
              }}
            >
              {q}
            </button>
          ))}
        </div>

        <div
          className="rounded-lg border p-2"
          style={{
            background: "var(--rp-surface)",
            borderColor: "var(--rp-border-strong)",
          }}
        >
          <textarea
            rows={2}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="基于所选资料提问，回车发送..."
            className="w-full bg-transparent outline-none resize-none text-[13px] leading-relaxed"
            style={{ color: "var(--rp-text)" }}
          />
          <div className="flex items-center justify-between pt-1">
            <span
              className="text-[11px] font-mono-ed truncate pr-2"
              style={{ color: "var(--rp-text-muted)" }}
            >
              {modelHint}
            </span>
            <button
              disabled={asking || !input.trim()}
              onClick={() => submit()}
              className="h-6 px-2.5 rounded text-[11.5px] font-medium disabled:opacity-45 shrink-0"
              style={{
                background: "var(--rp-accent)",
                color: "var(--rp-accent-fg)",
              }}
            >
              发送
            </button>
          </div>
        </div>
        </div>
      </div>

      {/* Hover Popover for Citations — rendered in portal to escape backdrop-filter & overflow-hidden */}
      {hoveredCite &&
        createPortal(
          <div
            className="fixed z-[90] w-80 max-w-[90vw] rounded-lg border p-3 pointer-events-none"
            style={{
              left: hoveredCite.x,
              top: hoveredCite.y,
              background: "var(--rp-surface)",
              borderColor: "var(--rp-border-strong)",
              boxShadow: "var(--rp-popover-shadow)",
            }}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="font-mono-ed text-[10.5px] px-1.5 py-0.5 rounded shrink-0"
                  style={{
                    background: "var(--rp-cite-bg)",
                    color: "var(--rp-cite-fg)",
                  }}
                >
                  [{hoveredCite.cite.marker}]
                </span>
                <span
                  className="text-[12px] font-medium truncate"
                  style={{ color: "var(--rp-text)" }}
                >
                  {hoveredCite.cite.sourceTitle}
                </span>
              </div>
              <span
                className="text-[10.5px] font-mono-ed shrink-0"
                style={{ color: "var(--rp-text-muted)" }}
              >
                {hoveredCite.cite.locationLabel}
              </span>
            </div>
            <p
              className="text-[12px] leading-relaxed pl-2.5 border-l-2 italic line-clamp-4"
              style={{
                color: "var(--rp-text-secondary)",
                borderColor: "var(--rp-mark-border)",
              }}
            >
              {hoveredCite.cite.quote}
            </p>
            <div
              className="mt-2 pt-1.5 border-t flex items-center justify-between text-[11px]"
              style={{
                borderColor: "var(--rp-border)",
                color: "var(--rp-text-muted)",
              }}
            >
              <span>{hoveredCite.cite.sourceType.toUpperCase()}</span>
              <span>点击跳转到原文并高亮</span>
            </div>
          </div>,
          document.body
        )}
    </aside>
  );
};
