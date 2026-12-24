import React, { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { JumpTarget, Source, SourceDetail, SynthesisDoc } from "../types";
import { MarkdownEditor, type MarkdownViewMode } from "./MarkdownEditor";
import { PdfViewer } from "./PdfViewer";

interface CenterPaneProps {
  hidden?: boolean;
  bothSidebarsHidden?: boolean;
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
  onUpdateSource: (sourceId: string, title: string, content: string) => Promise<void>;
  onToast: (msg: string) => void;
}

export const CenterPane: React.FC<CenterPaneProps> = ({
  hidden = false,
  bothSidebarsHidden = false,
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
  onUpdateSource,
  onToast,
}) => {
  const [editingSecId, setEditingSecId] = useState<string | null>(null);
  const [draftBody, setDraftBody] = useState<string>("");
  const highlightRef = useRef<HTMLDivElement>(null);

  // Source reader editing state (md / note / txt)
  const [editingSource, setEditingSource] = useState(false);
  const [sourceDraftTitle, setSourceDraftTitle] = useState("");
  const [sourceDraftBody, setSourceDraftBody] = useState("");
  const [sourceEditorView, setSourceEditorView] = useState<MarkdownViewMode>("write");
  const [sourceEditorMaximized, setSourceEditorMaximized] = useState(false);
  const [savingSource, setSavingSource] = useState(false);
  const [sourceEditError, setSourceEditError] = useState<string | null>(null);
  const [confirmDiscardSource, setConfirmDiscardSource] = useState(false);
  const sourceEditorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.body.dataset.rpEditorOpen = String(editingSource || editingSecId !== null);
    return () => { delete document.body.dataset.rpEditorOpen; };
  }, [editingSource, editingSecId]);

  const canEditSource = Boolean(
    sourceDetail && ["md", "note", "txt"].includes(sourceDetail.source.sourceType)
  );

  const isSourceDirty = Boolean(
    editingSource &&
      sourceDetail &&
      (sourceDraftTitle !== sourceDetail.source.title ||
        sourceDraftBody !== sourceDetail.contentMd)
  );

  // Exit source edit mode if switching away to another source
  useEffect(() => {
    setEditingSource(false);
    setSourceEditorMaximized(false);
    setSourceEditError(null);
    setConfirmDiscardSource(false);
  }, [sourceDetail?.source.id]);

  const startEditSource = () => {
    if (!sourceDetail) return;
    setSourceDraftTitle(sourceDetail.source.title);
    setSourceDraftBody(sourceDetail.contentMd);
    setSourceEditError(null);
    setConfirmDiscardSource(false);
    setSourceEditorView("write");
    setSourceEditorMaximized(false);
    setEditingSource(true);
  };

  const toggleSourceMaximize = useCallback(() => {
    setSourceEditorMaximized((prev) => {
      const next = !prev;
      if (next && window.innerWidth >= 960) {
        setSourceEditorView((vm) => (vm === "write" ? "split" : vm));
      } else if (!next && window.innerWidth < 1080) {
        setSourceEditorView((vm) => (vm === "split" ? "write" : vm));
      }
      return next;
    });
  }, []);

  const requestCloseSourceEdit = useCallback(() => {
    if (savingSource) return;
    if (isSourceDirty) {
      setConfirmDiscardSource(true);
      return;
    }
    setEditingSource(false);
    setSourceEditorMaximized(false);
    setSourceEditError(null);
  }, [isSourceDirty, savingSource]);

  const handleSaveSourceEdit = useCallback(async () => {
    if (!sourceDetail || savingSource) return;
    const body = sourceDraftBody.trim();
    if (!body) {
      setSourceEditError("正文内容不能为空");
      return;
    }
    setSavingSource(true);
    setSourceEditError(null);
    setConfirmDiscardSource(false);
    try {
      await onUpdateSource(sourceDetail.source.id, sourceDraftTitle.trim(), sourceDraftBody);
      setEditingSource(false);
      setSourceEditorMaximized(false);
    } catch (e) {
      setSourceEditError(String(e).replace(/^DUPLICATE:\s*/, ""));
    } finally {
      setSavingSource(false);
    }
  }, [onUpdateSource, savingSource, sourceDetail, sourceDraftBody, sourceDraftTitle]);

  useEffect(() => {
    if (!editingSource) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        toggleSourceMaximize();
        return;
      }
      if (e.key === "Escape") {
        if (
          e.defaultPrevented ||
          sourceEditorRef.current?.querySelector(".cm-panel.cm-search")
        ) {
          return;
        }
        e.preventDefault();
        if (confirmDiscardSource) {
          setConfirmDiscardSource(false);
          return;
        }
        if (sourceEditorMaximized) {
          toggleSourceMaximize();
          return;
        }
        requestCloseSourceEdit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    confirmDiscardSource,
    editingSource,
    requestCloseSourceEdit,
    sourceEditorMaximized,
    toggleSourceMaximize,
  ]);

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
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              table: ({ children }) => (
                <div className="rp-table-wrap">
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {md}
          </ReactMarkdown>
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

  const contentWidthClass = `${
    bothSidebarsHidden ? "max-w-[70%]" : "max-w-4xl"
  } w-full mx-auto transition-[max-width] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]`;

  return (
    <section
      className={`rp-glass-center flex-col min-h-0 ${
        hidden ? "hidden" : "flex"
      }`}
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
          <div className={`${contentWidthClass} px-6 sm:px-10 py-8 animate-in`}>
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
          <div className={`${contentWidthClass} px-6 sm:px-10 py-8 animate-in`}>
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
                    {canEditSource && !editingSource && (
                      <button
                        onClick={startEditSource}
                        className="px-2.5 py-1 rounded border text-[11.5px] font-medium cursor-pointer"
                        style={{
                          background: "var(--rp-surface)",
                          borderColor: "var(--rp-border-strong)",
                          color: "var(--rp-text)",
                        }}
                      >
                        编辑
                      </button>
                    )}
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

                <div className={`${contentWidthClass} px-5 sm:px-10 py-6 space-y-5`}>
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

                  {/* PDF.js viewer OR Markdown/Web Snapshot reader / Editor */}
                  {editingSource && canEditSource ? (
                    <div
                      ref={sourceEditorRef}
                      className={
                        sourceEditorMaximized
                          ? "fixed inset-0 z-[70] flex flex-col"
                          : "rounded-xl border overflow-hidden flex flex-col h-[68vh] min-h-[460px]"
                      }
                      style={{
                        background: sourceEditorMaximized
                          ? "var(--rp-canvas)"
                          : "var(--rp-surface)",
                        borderColor: "var(--rp-border-strong)",
                        boxShadow: sourceEditorMaximized
                          ? "none"
                          : "var(--rp-paper-shadow)",
                      }}
                    >
                      <div
                        data-tauri-drag-region={sourceEditorMaximized ? true : undefined}
                        className={`h-11 shrink-0 border-b flex items-center justify-between gap-2 select-none ${
                          sourceEditorMaximized ? "pl-[var(--rp-tl-inset)] pr-3" : "px-3.5"
                        }`}
                        style={{
                          borderColor: "var(--rp-border)",
                          background: sourceEditorMaximized
                            ? "var(--rp-chrome)"
                            : "var(--rp-surface-subtle)",
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="font-mono-ed px-1.5 py-0.5 rounded text-[11px] shrink-0"
                            style={{
                              background: "var(--rp-cite-bg)",
                              color: "var(--rp-cite-fg)",
                            }}
                          >
                            [{sourceDetail.source.seqNum}]
                          </span>
                          <span
                            className="text-[12.5px] font-semibold truncate"
                            style={{ color: "var(--rp-text)" }}
                          >
                            编辑资料
                          </span>
                          {isSourceDirty && (
                            <span
                              className="text-[10.5px] px-1.5 py-0.5 rounded shrink-0"
                              style={{
                                background: "var(--rp-warn-bg)",
                                color: "var(--rp-warn-fg)",
                              }}
                            >
                              未保存
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={toggleSourceMaximize}
                            title={
                              sourceEditorMaximized
                                ? "还原窗口 (⌘⇧M)"
                                : "最大化编辑 (⌘⇧M)"
                            }
                            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--rp-hover)] transition-colors cursor-pointer"
                            style={{ color: "var(--rp-text-secondary)" }}
                          >
                            {sourceEditorMaximized ? (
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
                          <button
                            type="button"
                            disabled={savingSource}
                            onClick={requestCloseSourceEdit}
                            className="h-7 px-2.5 rounded border text-[11.5px] disabled:opacity-50 cursor-pointer"
                            style={{
                              background: "var(--rp-surface)",
                              borderColor: "var(--rp-border)",
                              color: "var(--rp-text-secondary)",
                            }}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={savingSource}
                            onClick={handleSaveSourceEdit}
                            className="h-7 px-3 rounded text-[11.5px] font-medium disabled:opacity-50 cursor-pointer"
                            style={{
                              background: "var(--rp-accent)",
                              color: "var(--rp-accent-fg)",
                            }}
                          >
                            {savingSource ? "保存中..." : "保存并重建索引"}
                          </button>
                        </div>
                      </div>

                      <div className="flex-1 min-h-0 flex flex-col gap-2.5 p-3">
                        <input
                          spellCheck={false}
                          autoCorrect="off"
                          autoCapitalize="off"
                          autoComplete="off"
                          value={sourceDraftTitle}
                          onChange={(e) => {
                            setSourceDraftTitle(e.target.value);
                            if (confirmDiscardSource) setConfirmDiscardSource(false);
                          }}
                          placeholder="资料标题"
                          className={`w-full shrink-0 px-3 rounded-md border outline-none ${
                            sourceEditorMaximized
                              ? "h-10 text-[14px] font-medium"
                              : "h-9 text-[13px] font-medium"
                          }`}
                          style={{
                            background: sourceEditorMaximized
                              ? "var(--rp-surface)"
                              : "var(--rp-canvas)",
                            borderColor: "var(--rp-border)",
                            color: "var(--rp-text)",
                          }}
                        />

                        <MarkdownEditor
                          value={sourceDraftBody}
                          onChange={(v) => {
                            setSourceDraftBody(v);
                            if (confirmDiscardSource) setConfirmDiscardSource(false);
                          }}
                          viewMode={sourceEditorView}
                          onChangeViewMode={setSourceEditorView}
                          autoFocus
                          submitLabel="保存"
                          onSubmitShortcut={handleSaveSourceEdit}
                          onToast={onToast}
                        />

                        {confirmDiscardSource && (
                          <div
                            className="shrink-0 rounded-lg border px-3 py-2 text-[12px] flex items-center justify-between gap-3 animate-in"
                            style={{
                              background: "var(--rp-warn-bg)",
                              borderColor: "var(--rp-warn-border)",
                              color: "var(--rp-warn-fg)",
                            }}
                          >
                            <span>有未保存的修改，确定放弃并退出编辑吗？</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setConfirmDiscardSource(false)}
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
                                onClick={() => {
                                  setConfirmDiscardSource(false);
                                  setEditingSource(false);
                                  setSourceEditorMaximized(false);
                                }}
                                className="px-2.5 py-1 rounded text-[11.5px] font-medium cursor-pointer"
                                style={{
                                  background: "var(--rp-danger-fg)",
                                  color: "#FFFFFF",
                                }}
                              >
                                放弃修改
                              </button>
                            </div>
                          </div>
                        )}

                        {sourceEditError && (
                          <div
                            className="shrink-0 rounded-lg border px-3 py-2 text-[12px]"
                            style={{
                              background: "var(--rp-danger-bg)",
                              borderColor: "var(--rp-danger-border)",
                              color: "var(--rp-danger-fg)",
                            }}
                          >
                            {sourceEditError}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : sourceDetail.source.sourceType === "pdf" &&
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
