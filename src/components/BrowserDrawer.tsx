import React, { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { BrowserWindowStatus } from "../types";

interface BrowserDrawerProps {
  status: BrowserWindowStatus;
  capturing: boolean;
  canCapture: boolean;
  suspended: boolean;
  onNavigate: (url: string) => void;
  onNav: (action: "back" | "forward" | "reload") => void;
  onCapture: () => void;
  onDetach: () => void;
  onClose: () => void;
  onError: (message: string) => void;
}

export function BrowserDrawer({ status, capturing, canCapture, suspended, onNavigate, onNav, onCapture, onDetach, onClose, onError }: BrowserDrawerProps) {
  const [ratio, setRatio] = useState(0.5);
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [resizing, setResizing] = useState(false);
  const [ready, setReady] = useState(false);
  const [url, setUrl] = useState(status.url);
  const inputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; width: number } | null>(null);
  const syncQueue = useRef(Promise.resolve());
  const width = Math.min(viewportWidth - 280, Math.max(360, Math.round(viewportWidth * ratio)));

  useEffect(() => {
    const id = window.setTimeout(() => setReady(true), 260);
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("resize", resize);
    };
  }, []);

  useEffect(() => {
    if (document.activeElement !== inputRef.current) setUrl(status.url);
  }, [status.url]);

  // Native webviews sit above DOM overlays. Hide while a modal, the entrance
  // animation or a resize gesture needs to draw/capture pointers over this area.
  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    let disposed = false;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        syncQueue.current = syncQueue.current.catch(() => {}).then(async () => {
          if (disposed) return;
          const rect = content.getBoundingClientRect();
          await api.setBrowserBounds({ x: rect.x, y: rect.y, width: rect.width, height: rect.height,
            visible: ready && !resizing && !suspended && rect.width > 0 && rect.height > 0 });
        }).catch((e) => { if (!disposed) onError(String(e)); });
      });
    };
    const observer = new ResizeObserver(sync);
    observer.observe(content);
    window.addEventListener("resize", sync);
    sync();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", sync);
      syncQueue.current = syncQueue.current.catch(() => {}).then(() =>
        api.setBrowserBounds({ x: 0, y: 0, width: 1, height: 1, visible: false })
      ).catch(() => {});
    };
  }, [ready, resizing, suspended, onError]);

  const finishResize = () => {
    dragRef.current = null;
    setResizing(false);
  };

  return (
    <aside className="rp-browser-drawer" style={{ width }} aria-label="内置浏览器" data-resizing={resizing}>
      <div
        className="rp-browser-resizer"
        role="separator"
        tabIndex={0}
        aria-label="调整浏览器宽度"
        aria-orientation="vertical"
        aria-valuemin={360}
        aria-valuemax={viewportWidth - 280}
        aria-valuenow={width}
        title="拖动调整宽度，双击恢复一半宽度"
        onDoubleClick={() => setRatio(0.5)}
        onKeyDown={(e) => {
          if (e.key === "Home") { e.preventDefault(); setRatio(0.5); }
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            setRatio(Math.min(viewportWidth - 280, Math.max(360, width + (e.key === "ArrowLeft" ? 32 : -32))) / viewportWidth);
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, width };
          setResizing(true);
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag) return;
          setRatio(Math.min(viewportWidth - 280, Math.max(360, drag.width + drag.x - e.clientX)) / viewportWidth);
        }}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onLostPointerCapture={finishResize}
      />
      <div className="rp-browser-toolbar">
        <div className="rp-browser-toolbar-row">
          <span className="rp-browser-title" title={status.title}>{status.title || "内置浏览器"}</span>
          <button className="rp-browser-capture" disabled={capturing || !canCapture} onClick={onCapture}>
            {capturing ? "提取中..." : "收录此页"}
          </button>
          <button className="rp-browser-icon" onClick={onDetach} title="弹出为独立窗口" aria-label="弹出为独立窗口">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M6 3.5H3a.5.5 0 0 0-.5.5v9a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5v-3" />
            </svg>
          </button>
          <button className="rp-browser-icon" onClick={onClose} title="关闭内置浏览器" aria-label="关闭内置浏览器">×</button>
        </div>
        <div className="rp-browser-toolbar-row">
          <button className="rp-browser-icon" onClick={() => onNav("back")} title="后退" aria-label="后退">←</button>
          <button className="rp-browser-icon" onClick={() => onNav("forward")} title="前进" aria-label="前进">→</button>
          <button className="rp-browser-icon" onClick={() => onNav("reload")} title="刷新" aria-label="刷新">↻</button>
          <form className="rp-browser-address" onSubmit={(e) => { e.preventDefault(); if (url.trim()) { inputRef.current?.blur(); onNavigate(url.trim()); } }}>
            <input ref={inputRef} aria-label="网页地址" value={url} onChange={(e) => setUrl(e.target.value)} onFocus={(e) => e.target.select()} placeholder="输入网址" spellCheck={false} />
          </form>
        </div>
      </div>
      <div ref={contentRef} className="rp-browser-content">
        <span>{resizing ? "调整浏览器宽度" : "正在显示网页…"}</span>
      </div>
    </aside>
  );
}
