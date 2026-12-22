import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import type { PageExtractResult, SelectionExtractResult } from "../shared/types";

const MAX_HTML_CHARS = 8 * 1024 * 1024; // stay safely under 12MB backend limit

function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
  });
  td.use(gfm);
  td.remove(["script", "style", "noscript", "template"]);
  return td;
}

function absolutizeLinks(root: ParentNode, baseUrl: string): void {
  root.querySelectorAll("a[href]").forEach((el) => {
    const raw = el.getAttribute("href");
    if (!raw || raw.startsWith("#") || raw.startsWith("javascript:")) return;
    try {
      el.setAttribute("href", new URL(raw, baseUrl).toString());
    } catch {
      // ignore invalid URLs
    }
  });
  root.querySelectorAll("img[src]").forEach((el) => {
    const raw = el.getAttribute("src");
    if (!raw) return;
    if (raw.startsWith("data:") && raw.length > 256) {
      el.removeAttribute("src");
      return;
    }
    try {
      el.setAttribute("src", new URL(raw, baseUrl).toString());
    } catch {
      // ignore invalid URLs
    }
  });
}

export function isEditableTarget(node: EventTarget | Node | null): boolean {
  if (!node) return false;
  const el =
    node instanceof HTMLElement
      ? node
      : node instanceof Node
      ? node.parentElement
      : null;
  if (!el) return false;
  if (el.closest("#rp-clip-host")) return true;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return Boolean(el.closest("input, textarea, [contenteditable='true'], [contenteditable='']"));
}

export function extractSelection(): SelectionExtractResult | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const plain = sel.toString().trim();
  if (!plain) return null;

  let selectionMd = plain;
  try {
    const container = document.createElement("div");
    for (let i = 0; i < sel.rangeCount; i++) {
      container.appendChild(sel.getRangeAt(i).cloneContents());
    }
    absolutizeLinks(container, window.location.href);
    const md = createTurndown().turndown(container).trim();
    if (md.length > 0) {
      selectionMd = md;
    }
  } catch {
    selectionMd = plain;
  }

  return {
    url: window.location.href,
    pageTitle: document.title || window.location.hostname,
    selection: plain,
    selectionMd,
  };
}

export function extractFullPage(): PageExtractResult {
  const url = window.location.href || "";
  const title = document.title || window.location.hostname || url;

  if (
    document.contentType === "application/pdf" ||
    Boolean(document.querySelector('embed[type="application/pdf"]'))
  ) {
    return {
      ok: false,
      code: "UNSUPPORTED_PAGE",
      error: "当前页面是 PDF 预览页，建议下载后直接拖入 research-pal 桌面端，或切换到「速记」保存链接。",
      url,
      title,
      html: "",
      text: "",
    };
  }

  try {
    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll("script, style, noscript, template, iframe, #rp-clip-host")
      .forEach((n) => n.remove());

    clone.querySelectorAll("svg").forEach((svg) => {
      if (svg.outerHTML.length > 500) {
        svg.remove();
      }
    });

    clone.querySelectorAll("img[srcset]").forEach((img) => {
      img.removeAttribute("srcset");
    });

    absolutizeLinks(clone, url);

    let html = clone.outerHTML || "";
    if (html.length > MAX_HTML_CHARS) {
      html = html.slice(0, MAX_HTML_CHARS);
    }

    const text = (document.body?.innerText || "").trim();
    if (!text && !html.trim()) {
      return {
        ok: false,
        code: "EMPTY",
        error: "当前页面没有可提取的正文内容。",
        url,
        title,
        html: "",
        text: "",
      };
    }

    return {
      ok: true,
      url,
      title,
      html,
      text,
    };
  } catch (e) {
    return {
      ok: false,
      code: "EMPTY",
      error: `采集页面失败：${e}`,
      url,
      title,
      html: "",
      text: "",
    };
  }
}
