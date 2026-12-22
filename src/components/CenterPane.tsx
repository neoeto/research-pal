import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { JumpTarget, Source, SourceDetail, SynthesisDoc } from "../types";
import { PdfViewer } from "./PdfViewer";

interface CenterPaneProps {
  activeTab: "overview" | "matrix" | "reader";
  onChangeTab: (tab: "overview" | "matrix" | "reader") => void;
  spaceName: string;
  sourceCount: number;
  sources: Source[];
  synthesis: SynthesisDoc | null;
  refreshingSynthesis: boolean;
  autoSyncLabel: string | null;
  generatingConflicts: boolean;
  onRefreshSynthesis: () => void;
  onSaveSynthesis: (doc: SynthesisDoc) => void;
  onGenerateConflicts: () => void;
  sourceDetail: SourceDetail | null;
  jumpTarget: JumpTarget | null;
  onJumpToSourceSeq: (seqNum: number) => void;
  onOpenUrlInBrowser: (url: string) => void;
  onRevealFile: (path: string) => void;
}

export const CenterPane: React.FC<CenterPaneProps> = ({
  activeTab,
  onChangeTab,
  spaceName,
  sourceCount,
  sources,
  synthesis,
  refreshingSynthesis,
  autoSyncLabel,
  generatingConflicts,
  onRefreshSynthesis,
  onSaveSynthesis,
  onGenerateConflicts,
  sourceDetail,
  jumpTarget,
  onJumpToSourceSeq,
  onOpenUrlInBrowser,
  onRevealFile,
}) => {
  const [editingSecId, setEditingSecId] = useState<string | null>(null);
  const [draftBody, setDraftBody] = useState<string>("");
  const highlightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeTab === "reader" && jumpTarget?.quote) {
      const t = setTimeout(() => {
        highlightRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }, 120);
      return () => clearTimeout(t);
    }
  }, [activeTab, jumpTarget, sourceDetail?.source.id]);

  const toggleLock = (secId: string) => {
    if (!synthesis) return;
    const next: SynthesisDoc = {
      ...synthesis,
      sections: synthesis.sections.map((s) =>
        s.id === secId ? { ...s, locked: !s.locked } : s
      ),
    };
    onSaveSynthesis(next);
  };

  const saveEditSection = (secId: string) => {
    if (!synthesis) return;
    const next: SynthesisDoc = {
      ...synthesis,
      sections: synthesis.sections.map((s) =>
        s.id === secId ? { ...s, body: draftBody, locked: true } : s
      ),
    };
    onSaveSynthesis(next);
    setEditingSecId(null);
  };

  const renderMarkdownWithCites = (md: string) => {
    // Convert [N] into clickable markdown links handled by custom <a> renderer
    const withLinks = md.replace(/\[(\d+)\]/g, "[[$1]](#cite-$1)");
    return (
      <div className="rp-prose text-[14px]" style={{ color: "var(--rp-text)" }}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children }) => {
              if (href && href.startsWith("#cite-")) {
                const n = Number(href.replace("#cite-", ""));
                return (
                  <button
                    className="cite-btn"
                    onClick={() => onJumpToSourceSeq(n)}
                    title={`点击跳转到资料 [${n}]`}
                  >
                    [{n}]
                  </button>
                );
              }
              return (
                <a
                  href={href}
                  onClick={(e) => {
                    if (href) {
                      e.preventDefault();
                      onOpenUrlInBrowser(href);
                    }
                  }}
                  style={{ color: "var(--rp-info-fg)", textDecoration: "underline" }}
                >
                  {children}
                </a>
              );
            },
          }}
        >
          {withLinks}
        </ReactMarkdown>
      </div>
    );
  };

  // Highlight matching paragraph in Markdown / Web snapshot view
  const renderReaderMarkdown = (md: string) => {
    const quote =
      jumpTarget && jumpTarget.sourceId === sourceDetail?.source.id
        ? jumpTarget.quote.trim()
        : "";
    if (!quote) {
      return (
        <div className="rp-prose text-[14.5px]" style={{ color: "var(--rp-text)" }}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{md}</ReactMarkdown>
        </div>
      );
    }

    const blocks = md.split(/\n{2,}/);
    const probe = quote.slice(0, 36).toLowerCase();
    let matchedIdx = blocks.findIndex((b) =>
      b.toLowerCase().includes(probe)
    );
    if (matchedIdx === -1) {
      const words = probe.split(/\s+/).filter((w) => w.length >= 4);
      matchedIdx = blocks.findIndex((b) =>
        words.slice(0, 3).some((w) => b.toLowerCase().includes(w))
      );
    }

    return (
      <div className="space-y-4">
        {blocks.map((block, idx) => {
          const isMatch = idx === matchedIdx;
          return (
            <div
              key={idx}
              ref={isMatch ? highlightRef : undefined}
              className={`rp-prose text-[14.5px] ${
                isMatch ? "source-highlight pulse" : ""
              }`}
              style={{ color: "var(--rp-text)" }}
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{block}</ReactMarkdown>
              {isMatch && (
                <div
                  className="mt-2 text-[11px] font-mono-ed"
                  style={{ color: "var(--rp-warn-fg)" }}
                >
                  已定位到回答引用出处
                  {jumpTarget?.locationLabel ? ` · ${jumpTarget.locationLabel}` : ""}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <section
      className="rp-glass-center flex flex-col min-h-0"
      style={{ background: "var(--rp-canvas)" }}
    >
      {/* Tab Bar */}
      <div
        className="h-11 px-5 shrink-0 flex items-center justify-between gap-3 border-b"
        style={{ borderColor: "var(--rp-border)" }}
      >
        <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
          {(
            [
              ["overview", "专题总览"],
              ["matrix", "对比与冲突"],
              ["reader", "原文阅读"],
            ] as const
          ).map(([id, label]) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => onChangeTab(id)}
                className="px-2.5 py-1.5 rounded-md text-[12.5px] font-medium flex items-center gap-1.5 transition-colors"
                style={{
                  background: active ? "var(--rp-active)" : "transparent",
                  color: active ? "var(--rp-text)" : "var(--rp-text-secondary)",
                }}
              >
                {label}
                {id === "reader" &&
                  jumpTarget?.locationLabel &&
                  sourceDetail?.source.id === jumpTarget.sourceId && (
                    <span
                      className="text-[10.5px] px-1.5 rounded font-mono-ed"
                      style={{
                        background: "var(--rp-mark-bg)",
                        color: "var(--rp-warn-fg)",
                      }}
                    >
                      {jumpTarget.locationLabel}
                    </span>
                  )}
              </button>
            );
          })}
        </div>

        <div
          className="hidden sm:flex items-center gap-2 shrink-0 text-[11.5px]"
          style={{ color: "var(--rp-text-muted)" }}
        >
          {activeTab === "overview" && (
            <>
              {autoSyncLabel && (
                <span className="flex items-center gap-1.5 text-[11px]">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{
                      background: refreshingSynthesis ? "#C48B22" : "#4E8A56",
                    }}
                  />
                  {autoSyncLabel}
                </span>
              )}
              <button
                disabled={refreshingSynthesis}
                onClick={onRefreshSynthesis}
                className="px-2.5 py-1 rounded border text-[11.5px] font-medium disabled:opacity-50"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text-secondary)",
                }}
              >
                {refreshingSynthesis ? "归纳中..." : "刷新总览"}
              </button>
            </>
          )}
          {activeTab === "matrix" && (
            <button
              disabled={generatingConflicts}
              onClick={onGenerateConflicts}
              className="px-2.5 py-1 rounded border text-[11.5px] font-medium disabled:opacity-50"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text-secondary)",
              }}
            >
              {generatingConflicts ? "生成中..." : "重新生成"}
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 rp-scroll">
        {activeTab === "overview" && (
          <div className="max-w-3xl mx-auto px-6 sm:px-10 py-8 animate-in">
            <div
              className="pb-6 border-b"
              style={{ borderColor: "var(--rp-border)" }}
            >
              <div
                className="flex flex-wrap items-center gap-2 text-[11.5px] font-mono-ed mb-2.5"
                style={{ color: "var(--rp-text-muted)" }}
              >
                <span>synthesis/overview.md</span>
                <span>·</span>
                <span>{sourceCount} 份资料</span>
                {synthesis?.updatedAt && (
                  <>
                    <span>·</span>
                    <span>
                      更新于 {new Date(synthesis.updatedAt).toLocaleString("zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </>
                )}
              </div>
              <h1
                className="font-serif-ed text-[28px] leading-[1.2] font-medium"
                style={{ color: "var(--rp-text)" }}
              >
                {spaceName}
              </h1>
              {synthesis?.overviewIntro && (
                <p
                  className="mt-3 text-[14px] leading-[1.72]"
                  style={{ color: "var(--rp-text-secondary)" }}
                >
                  {synthesis.overviewIntro}
                </p>
              )}
            </div>

            {synthesis?.sections.map((sec) => {
              const isEditing = editingSecId === sec.id;
              return (
                <section
                  key={sec.id}
                  className="py-6 border-b"
                  style={{ borderColor: "var(--rp-border)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2
                      className="text-[14px] font-semibold"
                      style={{ color: "var(--rp-text)" }}
                    >
                      {sec.title}
                    </h2>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          if (isEditing) {
                            setEditingSecId(null);
                          } else {
                            setDraftBody(sec.body);
                            setEditingSecId(sec.id);
                          }
                        }}
                        className="px-2 py-0.5 rounded border text-[11px]"
                        style={{
                          borderColor: "var(--rp-border)",
                          color: "var(--rp-text-secondary)",
                        }}
                      >
                        {isEditing ? "取消" : "编辑"}
                      </button>
                      <button
                        onClick={() => toggleLock(sec.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border"
                        title={
                          sec.locked
                            ? "已锁定：AI 刷新总览时不会覆盖此段落"
                            : "未锁定：点击锁定以保护手动修改"
                        }
                        style={{
                          background: sec.locked
                            ? "var(--rp-warn-bg)"
                            : "transparent",
                          color: sec.locked
                            ? "var(--rp-warn-fg)"
                            : "var(--rp-text-muted)",
                          borderColor: sec.locked
                            ? "var(--rp-warn-border)"
                            : "var(--rp-border)",
                        }}
                      >
                        {sec.locked ? "已锁定 · 手动修订" : "AI 自动维护"}
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={7}
                        spellCheck={false}
                        autoCorrect="off"
                        autoCapitalize="off"
                        autoComplete="off"
                        value={draftBody}
                        onChange={(e) => setDraftBody(e.target.value)}
                        className="w-full p-3 rounded-lg border text-[13.5px] leading-relaxed outline-none font-mono-ed"
                        style={{
                          background: "var(--rp-surface)",
                          borderColor: "var(--rp-border-strong)",
                          color: "var(--rp-text)",
                        }}
                      />
                      <div className="flex justify-end">
                        <button
                          onClick={() => saveEditSection(sec.id)}
                          className="px-3 py-1.5 rounded-md text-[12px] font-medium"
                          style={{
                            background: "var(--rp-accent)",
                            color: "var(--rp-accent-fg)",
                          }}
                        >
                          保存并锁定
                        </button>
                      </div>
                    </div>
                  ) : (
                    renderMarkdownWithCites(sec.body)
                  )}
                </section>
              );
            })}

            {sources.length > 0 && (
              <div
                className="mt-6 rounded-xl border px-4 py-3 flex items-center justify-between gap-3 cursor-pointer"
                onClick={() => onChangeTab("matrix")}
                style={{
                  background: "var(--rp-surface-subtle)",
                  borderColor: "var(--rp-border)",
                }}
              >
                <div>
                  <div
                    className="text-[12.5px] font-semibold"
                    style={{ color: "var(--rp-text)" }}
                  >
                    横向对比表与跨资料观点分歧
                  </div>
                  <div
                    className="text-[12px] mt-0.5"
                    style={{ color: "var(--rp-text-secondary)" }}
                  >
                    按需生成各资料方案对比与矛盾结论清单
                  </div>
                </div>
                <span
                  className="text-[12px] font-medium shrink-0"
                  style={{ color: "var(--rp-text)" }}
                >
                  查看 →
                </span>
              </div>
            )}
          </div>
        )}

        {activeTab === "matrix" && (
          <div className="max-w-3xl mx-auto px-6 sm:px-10 py-8 animate-in">
            <div
              className="flex flex-wrap items-end justify-between gap-3 pb-5 border-b mb-6"
              style={{ borderColor: "var(--rp-border)" }}
            >
              <div>
                <div
                  className="text-[11px] font-mono-ed uppercase tracking-wider mb-1.5"
                  style={{ color: "var(--rp-text-muted)" }}
                >
                  按需分析层 · synthesis/conflicts.md
                </div>
                <h1
                  className="font-serif-ed text-[25px] font-medium"
                  style={{ color: "var(--rp-text)" }}
                >
                  方案对比表与观点冲突清单
                </h1>
              </div>
              <button
                disabled={generatingConflicts}
                onClick={onGenerateConflicts}
                className="h-8 px-3.5 rounded-md text-[12px] font-medium disabled:opacity-50"
                style={{
                  background: "var(--rp-accent)",
                  color: "var(--rp-accent-fg)",
                }}
              >
                {generatingConflicts ? "正在分析..." : "一键生成对比与冲突"}
              </button>
            </div>

            {synthesis?.conflictsMd ? (
              <div
                className="rounded-xl border p-6"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border)",
                  boxShadow: "var(--rp-paper-shadow)",
                }}
              >
                {renderMarkdownWithCites(synthesis.conflictsMd)}
              </div>
            ) : (
              <div
                className="rounded-xl border border-dashed p-10 text-center text-[13px]"
                style={{
                  borderColor: "var(--rp-border-strong)",
                  color: "var(--rp-text-muted)",
                }}
              >
                点击右上角「一键生成对比与冲突」，系统将横向分析当前专题所有资料并标注引用编号。
              </div>
            )}
          </div>
        )}

        {activeTab === "reader" && (
          <div className="min-h-full animate-in">
            {!sourceDetail ? (
              <div
                className="p-12 text-center text-[13px]"
                style={{ color: "var(--rp-text-muted)" }}
              >
                从左侧资料库选择一篇资料，或点击右侧问答中的 [1] 引用角标跳转到原文。
              </div>
            ) : (
              <>
                <div
                  className="px-6 sm:px-10 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  style={{
                    borderColor: "var(--rp-border)",
                    background: "var(--rp-surface-subtle)",
                    color: "var(--rp-text-secondary)",
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="font-mono-ed px-1.5 py-0.5 rounded text-[11px]"
                      style={{
                        background: "var(--rp-cite-bg)",
                        color: "var(--rp-cite-fg)",
                      }}
                    >
                      [{sourceDetail.source.seqNum}]
                    </span>
                    <span
                      className="truncate font-medium"
                      style={{ color: "var(--rp-text)" }}
                    >
                      {sourceDetail.source.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {sourceDetail.source.url && (
                      <button
                        onClick={() => onOpenUrlInBrowser(sourceDetail.source.url!)}
                        className="px-2 py-1 rounded border text-[11.5px]"
                        style={{
                          background: "var(--rp-surface)",
                          borderColor: "var(--rp-border)",
                          color: "var(--rp-text)",
                        }}
                      >
                        在内置浏览器打开
                      </button>
                    )}
                    <button
                      onClick={() =>
                        onRevealFile(
                          sourceDetail.source.rawPath || sourceDetail.source.mdPath
                        )
                      }
                      className="px-2 py-1 rounded border text-[11.5px]"
                      style={{
                        background: "var(--rp-surface)",
                        borderColor: "var(--rp-border)",
                        color: "var(--rp-text-secondary)",
                      }}
                    >
                      定位本地文件
                    </button>
                  </div>
                </div>

                <div className="max-w-3xl w-full mx-auto px-5 sm:px-10 py-6 space-y-5">
                  {/* Single-source AI summary card */}
                  <details
                    open
                    className="rounded-lg border overflow-hidden"
                    style={{
                      background: "var(--rp-surface)",
                      borderColor: "var(--rp-border)",
                    }}
                  >
                    <summary
                      className="px-4 py-2.5 cursor-pointer flex items-center justify-between text-[12px] font-medium"
                      style={{ color: "var(--rp-text-secondary)" }}
                    >
                      <span>单篇自动摘要与要点（第 1 层归纳）</span>
                      <span
                        className="text-[11px] font-mono-ed"
                        style={{ color: "var(--rp-text-muted)" }}
                      >
                        展开 / 收起
                      </span>
                    </summary>
                    <div
                      className="px-4 pb-3.5 pt-2 border-t text-[12.5px] space-y-2"
                      style={{
                        borderColor: "var(--rp-border)",
                        color: "var(--rp-text-secondary)",
                      }}
                    >
                      <p
                        className="leading-relaxed"
                        style={{ color: "var(--rp-text)" }}
                      >
                        {sourceDetail.source.summary}
                      </p>
                      {sourceDetail.source.keyPoints.length > 0 && (
                        <ul className="list-disc pl-4 space-y-1">
                          {sourceDetail.source.keyPoints.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </details>

                  {/* PDF.js viewer OR Markdown/Web Snapshot reader */}
                  {sourceDetail.source.sourceType === "pdf" &&
                  sourceDetail.rawPdfBase64 ? (
                    <PdfViewer
                      base64={sourceDetail.rawPdfBase64}
                      targetPage={
                        jumpTarget?.sourceId === sourceDetail.source.id
                          ? jumpTarget.pageNum
                          : 1
                      }
                      highlightQuote={
                        jumpTarget?.sourceId === sourceDetail.source.id
                          ? jumpTarget.quote
                          : undefined
                      }
                      jumpNonce={jumpTarget?.nonce}
                    />
                  ) : (
                    <article
                      className="rounded-xl border px-7 sm:px-11 py-8"
                      style={{
                        background: "var(--rp-surface)",
                        borderColor: "var(--rp-border)",
                        boxShadow: "var(--rp-paper-shadow)",
                      }}
                    >
                      <div
                        className="flex items-center justify-between text-[11px] font-mono-ed mb-4"
                        style={{ color: "var(--rp-text-muted)" }}
                      >
                        <span className="truncate pr-3">
                          {sourceDetail.source.authorOrOrigin}
                        </span>
                        <span className="shrink-0">
                          {sourceDetail.source.sourceType.toUpperCase()} ·{" "}
                          {sourceDetail.source.lang}
                        </span>
                      </div>
                      {renderReaderMarkdown(sourceDetail.contentMd)}
                    </article>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
