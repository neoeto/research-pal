import React, { useEffect, useRef, useState } from "react";
import { pdfjsLib } from "../lib/pdfExtract";

interface PdfViewerProps {
  base64: string;
  targetPage?: number | null;
  highlightQuote?: string;
  jumpNonce?: number;
}

export const PdfViewer: React.FC<PdfViewerProps> = ({
  base64,
  targetPage,
  highlightQuote,
  jumpNonce,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState<number>(targetPage || 1);
  const [numPages, setNumPages] = useState<number>(0);
  const [scale, setScale] = useState<number>(1.25);
  const [matchFound, setMatchFound] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
      if (cancelled) return;
      setPdfDoc(doc);
      setNumPages(doc.numPages);
      setPageNum((prev) =>
        targetPage && targetPage >= 1 && targetPage <= doc.numPages
          ? targetPage
          : Math.min(prev, doc.numPages) || 1
      );
    })().catch((err) => console.error("PDF load error:", err));
    return () => {
      cancelled = true;
    };
  }, [base64]);

  useEffect(() => {
    if (targetPage && numPages > 0) {
      setPageNum(Math.max(1, Math.min(numPages, targetPage)));
    }
  }, [targetPage, jumpNonce, numPages]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let cancelled = false;

    (async () => {
      const page = await pdfDoc.getPage(pageNum);
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({ canvasContext: ctx, viewport });
      await renderTask.promise;

      // Render lightweight aligned text highlight overlay for matched quote tokens
      if (textLayerRef.current && highlightQuote && highlightQuote.trim().length > 2) {
        const layer = textLayerRef.current;
        layer.innerHTML = "";
        layer.style.width = `${Math.floor(viewport.width)}px`;
        layer.style.height = `${Math.floor(viewport.height)}px`;

        const tc = await page.getTextContent();
        const needle = highlightQuote.trim().toLowerCase().slice(0, 60);
        const tokens = needle
          .split(/\s+/)
          .filter((t) => t.length >= 3)
          .slice(0, 12);

        let hits = 0;
        for (const item of tc.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const lower = item.str.toLowerCase();
          const matched =
            needle.includes(lower) && lower.length >= 4
              ? true
              : tokens.some((tk) => lower.includes(tk));
          if (!matched) continue;

          const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const fontHeight = Math.hypot(tx[2], tx[3]);
          const left = tx[4];
          const top = tx[5] - fontHeight;
          const width = item.width * scale;
          const div = document.createElement("div");
          div.style.position = "absolute";
          div.style.left = `${left}px`;
          div.style.top = `${top}px`;
          div.style.width = `${Math.max(width, 16)}px`;
          div.style.height = `${Math.max(fontHeight * 1.15, 12)}px`;
          div.style.background = "rgba(235, 180, 56, 0.34)";
          div.style.borderRadius = "3px";
          div.style.pointerEvents = "none";
          layer.appendChild(div);
          hits++;
        }
        setMatchFound(hits > 0);
      } else {
        if (textLayerRef.current) textLayerRef.current.innerHTML = "";
        setMatchFound(false);
      }
    })().catch((err) => {
      if (err?.name !== "RenderingCancelledException") {
        console.error("PDF render error:", err);
      }
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNum, scale, highlightQuote, jumpNonce]);

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-[12px]"
        style={{
          background: "var(--rp-surface)",
          borderColor: "var(--rp-border)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <button
            disabled={pageNum <= 1}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            className="px-2 py-0.5 rounded border disabled:opacity-40"
            style={{ borderColor: "var(--rp-border)", color: "var(--rp-text)" }}
          >
            上一页
          </button>
          <span className="font-mono-ed px-2" style={{ color: "var(--rp-text-secondary)" }}>
            {pageNum} / {numPages || "-"}
          </span>
          <button
            disabled={pageNum >= numPages}
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            className="px-2 py-0.5 rounded border disabled:opacity-40"
            style={{ borderColor: "var(--rp-border)", color: "var(--rp-text)" }}
          >
            下一页
          </button>
        </div>

        <div className="flex items-center gap-2">
          {matchFound && (
            <span
              className="text-[11px] px-2 py-0.5 rounded"
              style={{ background: "var(--rp-warn-bg)", color: "var(--rp-warn-fg)" }}
            >
              已高亮引用片段
            </span>
          )}
          <button
            onClick={() => setScale((s) => Math.max(0.75, +(s - 0.15).toFixed(2)))}
            className="w-6 h-6 rounded border"
            style={{ borderColor: "var(--rp-border)", color: "var(--rp-text)" }}
          >
            -
          </button>
          <span className="font-mono-ed text-[11px] w-11 text-center" style={{ color: "var(--rp-text-muted)" }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            onClick={() => setScale((s) => Math.min(2.2, +(s + 0.15).toFixed(2)))}
            className="w-6 h-6 rounded border"
            style={{ borderColor: "var(--rp-border)", color: "var(--rp-text)" }}
          >
            +
          </button>
        </div>
      </div>

      {/* Rendered PDF Sheet */}
      <div className="overflow-x-auto flex justify-center py-2">
        <div
          className="relative rounded-md border overflow-hidden"
          style={{
            background: "#FFFFFF",
            borderColor: "var(--rp-border)",
            boxShadow: "var(--rp-paper-shadow)",
          }}
        >
          <canvas ref={canvasRef} className="block" />
          <div
            ref={textLayerRef}
            className="absolute inset-0 pointer-events-none"
          />
        </div>
      </div>
    </div>
  );
};
