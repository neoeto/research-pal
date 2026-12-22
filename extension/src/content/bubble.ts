import {
  getCachedSpaces,
  getConfig,
  isDomainBlacklisted,
  parseTagsInput,
  saveConfig,
} from "../shared/storage";
import type {
  BgMessage,
  BridgeResult,
  ExtensionConfig,
  SelectionExtractResult,
  Space,
  UrlCheckResult,
  UrlMatchSummary,
} from "../shared/types";
import { extractSelection, isEditableTarget } from "./extract";

const HOST_ID = "rp-clip-host";

const SHADOW_CSS = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
  font-size: 13px;
  line-height: 1.45;
  color: #272522;
  --bg: #FFFFFF;
  --bg-subtle: #F7F5F0;
  --border: #E5E0D7;
  --border-strong: #D4CEC2;
  --text: #272522;
  --muted: #68635B;
  --accent: #2C2925;
  --accent-fg: #FAF9F6;
  --ok-bg: #EDF3EC;
  --ok-fg: #2F5D34;
  --warn-bg: #FBF2DC;
  --warn-fg: #875C10;
  --err-bg: #FBECEB;
  --err-fg: #99322F;
  --shadow: 0 12px 32px rgba(20, 18, 15, 0.16), 0 2px 6px rgba(20, 18, 15, 0.08);
}
@media (prefers-color-scheme: dark) {
  :host {
    --bg: #262522;
    --bg-subtle: #1E1D1A;
    --border: #3B3832;
    --border-strong: #4D4942;
    --text: #EBE7E0;
    --muted: #ACA69C;
    --accent: #E9E4DB;
    --accent-fg: #1C1B18;
    --ok-bg: rgba(88, 152, 95, 0.22);
    --ok-fg: #A3D6A8;
    --warn-bg: rgba(214, 162, 60, 0.22);
    --warn-fg: #E9C474;
    --err-bg: rgba(206, 92, 88, 0.22);
    --err-fg: #EDABA8;
    --shadow: 0 14px 36px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.28);
  }
}
* { box-sizing: border-box; }
.pill {
  position: fixed;
  z-index: 2147483646;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  color: var(--text);
  box-shadow: var(--shadow);
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  transition: transform 120ms ease, opacity 120ms ease;
  user-select: none;
}
.pill:hover { transform: translateY(-1px); }
.dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  background: var(--accent);
}
.card {
  position: fixed;
  z-index: 2147483647;
  width: 316px;
  border-radius: 14px;
  border: 1px solid var(--border-strong);
  background: var(--bg);
  color: var(--text);
  box-shadow: var(--shadow);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.title {
  font-size: 12.5px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
}
.icon-btn {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.icon-btn:hover { background: var(--bg-subtle); color: var(--text); }
.preview {
  max-height: 78px;
  overflow-y: auto;
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border-left: 2.5px solid var(--border-strong);
  font-size: 11.5px;
  color: var(--muted);
  white-space: pre-wrap;
  word-break: break-word;
}
label.field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11px;
  color: var(--muted);
}
select, input, textarea {
  width: 100%;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  padding: 6px 8px;
  outline: none;
}
select:focus, input:focus, textarea:focus {
  border-color: var(--accent);
}
textarea { resize: vertical; min-height: 44px; }
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.primary {
  height: 30px;
  padding: 0 13px;
  border-radius: 7px;
  border: none;
  background: var(--accent);
  color: var(--accent-fg);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.primary:disabled { opacity: 0.55; cursor: not-allowed; }
.link-btn {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.link-btn:hover { color: var(--text); }
.append-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text);
  cursor: pointer;
}
.append-toggle input { width: auto; margin: 0; }
.status {
  font-size: 11.5px;
  padding: 6px 8px;
  border-radius: 7px;
}
.status.ok { background: var(--ok-bg); color: var(--ok-fg); }
.status.warn { background: var(--warn-bg); color: var(--warn-fg); }
.status.err { background: var(--err-bg); color: var(--err-fg); }
.toast {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 2147483647;
  max-width: 320px;
  padding: 9px 13px;
  border-radius: 10px;
  background: var(--accent);
  color: var(--accent-fg);
  box-shadow: var(--shadow);
  font-size: 12px;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
}
.toast-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #8AD193;
  flex-shrink: 0;
}
.toast.err .toast-dot { background: #F1948A; }
.toast.warn .toast-dot { background: #F8C471; }
`;

let shadowRoot: ShadowRoot | null = null;
let uiLayer: HTMLDivElement | null = null;
let toastTimer: number | null = null;
let selectionTimer: number | null = null;
let activeConfig: ExtensionConfig | null = null;
let isExpanded = false;
let currentSelection: SelectionExtractResult | null = null;
let lastRect: DOMRect | null = null;

function ensureShadow(): ShadowRoot {
  if (shadowRoot && document.getElementById(HOST_ID)) return shadowRoot;
  const host = document.createElement("div");
  host.id = HOST_ID;
  document.documentElement.appendChild(host);
  shadowRoot = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = SHADOW_CSS;
  shadowRoot.appendChild(style);
  uiLayer = document.createElement("div");
  shadowRoot.appendChild(uiLayer);
  return shadowRoot;
}

function clearUi() {
  isExpanded = false;
  if (uiLayer) {
    uiLayer.querySelectorAll(".pill, .card").forEach((el) => el.remove());
  }
}

export function showInPageToast(
  message: string,
  kind: "ok" | "warn" | "err" = "ok"
) {
  ensureShadow();
  if (!uiLayer) return;
  uiLayer.querySelectorAll(".toast").forEach((el) => el.remove());
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  const dot = document.createElement("span");
  dot.className = "toast-dot";
  const text = document.createElement("span");
  text.textContent = message;
  el.append(dot, text);
  uiLayer.appendChild(el);
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), 3000);
}

function clampPos(x: number, y: number, w: number, h: number) {
  const pad = 12;
  return {
    left: Math.min(Math.max(pad, x), Math.max(pad, window.innerWidth - w - pad)),
    top: Math.min(Math.max(pad, y), Math.max(pad, window.innerHeight - h - pad)),
  };
}

function sendBg<T>(msg: BgMessage): Promise<BridgeResult<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            status: 0,
            error: chrome.runtime.lastError.message,
          });
          return;
        }
        resolve((resp ?? { ok: false, status: 0, error: "无响应" }) as BridgeResult<T>);
      });
    } catch (e) {
      resolve({ ok: false, status: 0, error: String(e) });
    }
  });
}

function renderPill(sel: SelectionExtractResult, rect: DOMRect) {
  ensureShadow();
  if (!uiLayer) return;
  clearUi();
  currentSelection = sel;
  lastRect = rect;

  const pill = document.createElement("button");
  pill.type = "button";
  pill.className = "pill";
  const pos = clampPos(rect.right - 20, rect.bottom + 8, 138, 32);
  pill.style.left = `${pos.left}px`;
  pill.style.top = `${pos.top}px`;

  const dot = document.createElement("span");
  dot.className = "dot";
  const label = document.createElement("span");
  label.textContent = "收录摘录";
  pill.append(dot, label);

  pill.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  pill.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    renderExpandedCard(sel, rect);
  });

  uiLayer.appendChild(pill);
}

async function renderExpandedCard(sel: SelectionExtractResult, rect: DOMRect) {
  ensureShadow();
  if (!uiLayer) return;
  clearUi();
  isExpanded = true;

  const card = document.createElement("div");
  card.className = "card";
  const pos = clampPos(rect.left, rect.bottom + 10, 316, 320);
  card.style.left = `${pos.left}px`;
  card.style.top = `${pos.top}px`;
  card.addEventListener("mousedown", (e) => e.stopPropagation());
  card.addEventListener("mouseup", (e) => e.stopPropagation());

  // Header
  const head = document.createElement("div");
  head.className = "head";
  const title = document.createElement("div");
  title.className = "title";
  const dot = document.createElement("span");
  dot.className = "dot";
  title.append(dot, document.createTextNode("添加到 research-pal"));
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "icon-btn";
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", clearUi);
  head.append(title, closeBtn);

  // Preview
  const preview = document.createElement("div");
  preview.className = "preview";
  preview.textContent =
    sel.selection.length > 260 ? `${sel.selection.slice(0, 260)}...` : sel.selection;

  // Space selector
  const spaceLabel = document.createElement("label");
  spaceLabel.className = "field";
  spaceLabel.textContent = "目标专题";
  const spaceSelect = document.createElement("select");
  spaceLabel.appendChild(spaceSelect);

  // Note input
  const noteLabel = document.createElement("label");
  noteLabel.className = "field";
  noteLabel.textContent = "备注（可选）";
  const noteInput = document.createElement("textarea");
  noteInput.rows = 2;
  noteInput.placeholder = "记录为什么摘录这段话...";
  noteLabel.appendChild(noteInput);

  // Tags input
  const tagsLabel = document.createElement("label");
  tagsLabel.className = "field";
  tagsLabel.textContent = "标签（逗号或空格分隔）";
  const tagsInput = document.createElement("input");
  tagsInput.type = "text";
  tagsInput.placeholder = "例如：核心论点, 待核实";
  tagsLabel.appendChild(tagsInput);

  // Optional append checkbox container
  const appendWrap = document.createElement("div");
  let existingClip: UrlMatchSummary | null = null;
  let appendCheckbox: HTMLInputElement | null = null;

  // Status area
  const statusEl = document.createElement("div");
  statusEl.style.display = "none";

  // Footer
  const footer = document.createElement("div");
  footer.className = "row";
  const disableBtn = document.createElement("button");
  disableBtn.type = "button";
  disableBtn.className = "link-btn";
  disableBtn.textContent = "本站点停用悬浮球";
  disableBtn.addEventListener("click", async () => {
    const cfg = await getConfig();
    const host = window.location.hostname.toLowerCase();
    if (!cfg.blacklistDomains.includes(host)) {
      await saveConfig({ blacklistDomains: [...cfg.blacklistDomains, host] });
    }
    clearUi();
    showInPageToast(`已在 ${host} 停用悬浮球（可在插件设置恢复）`, "warn");
  });

  const submitBtn = document.createElement("button");
  submitBtn.type = "button";
  submitBtn.className = "primary";
  submitBtn.textContent = "添加摘录";
  footer.append(disableBtn, submitBtn);

  card.append(head, preview, spaceLabel, appendWrap, noteLabel, tagsLabel, statusEl, footer);
  uiLayer.appendChild(card);

  const showStatus = (text: string, kind: "ok" | "warn" | "err") => {
    statusEl.className = `status ${kind}`;
    statusEl.textContent = text;
    statusEl.style.display = "block";
  };

  const populateSpaces = (spaces: Space[], defaultId: string) => {
    spaceSelect.innerHTML = "";
    if (spaces.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "暂无专题（请先连接桌面端）";
      spaceSelect.appendChild(opt);
      return;
    }
    for (const sp of spaces) {
      const opt = document.createElement("option");
      opt.value = sp.id;
      opt.textContent = `${sp.name} (${sp.sourceCount})`;
      if (sp.id === defaultId) opt.selected = true;
      spaceSelect.appendChild(opt);
    }
  };

  const checkExistingForSpace = async (spaceId: string) => {
    appendWrap.innerHTML = "";
    existingClip = null;
    appendCheckbox = null;
    if (!spaceId) return;
    const res = await sendBg<{ result: UrlCheckResult }>({
      type: "CHECK_URL",
      spaceId,
      url: sel.url,
    });
    const firstClip = res.data?.result?.clips?.[0] ?? null;
    if (firstClip) {
      existingClip = firstClip;
      const lbl = document.createElement("label");
      lbl.className = "append-toggle";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = true;
      appendCheckbox = cb;
      lbl.append(cb, document.createTextNode(`追加到已有摘录 [${firstClip.seqNum}] ${firstClip.title}`));
      appendWrap.appendChild(lbl);
    }
  };

  const cfg = await getConfig();
  const cached = await getCachedSpaces();
  populateSpaces(cached, cfg.defaultSpaceId);
  if (spaceSelect.value) {
    void checkExistingForSpace(spaceSelect.value);
  }

  // Refresh live spaces from desktop bridge
  sendBg<{ spaces: Space[] }>({ type: "LIST_SPACES" }).then((res) => {
    if (res.ok && res.data?.spaces) {
      const targetId =
        res.data.spaces.some((s) => s.id === spaceSelect.value)
          ? spaceSelect.value
          : cfg.defaultSpaceId || res.data.spaces[0]?.id || "";
      populateSpaces(res.data.spaces, targetId);
      if (targetId) void checkExistingForSpace(targetId);
    }
  });

  spaceSelect.addEventListener("change", () => {
    void sendBg({ type: "SET_DEFAULT_SPACE", spaceId: spaceSelect.value });
    void checkExistingForSpace(spaceSelect.value);
  });

  submitBtn.addEventListener("click", async () => {
    const spaceId = spaceSelect.value;
    if (!spaceId) {
      showStatus("请先在插件设置中连接桌面端并选择专题", "err");
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = "收录中...";
    const res = await sendBg({
      type: "INGEST_CLIP",
      allowQueue: true,
      payload: {
        spaceId,
        url: sel.url,
        pageTitle: sel.pageTitle,
        selection: sel.selection,
        selectionMd: sel.selectionMd,
        note: noteInput.value.trim() || undefined,
        tags: parseTagsInput(tagsInput.value),
        appendToSourceId:
          appendCheckbox?.checked && existingClip ? existingClip.id : undefined,
      },
    });
    submitBtn.disabled = false;
    submitBtn.textContent = "添加摘录";

    if (res.ok) {
      clearUi();
      showInPageToast(
        appendCheckbox?.checked && existingClip
          ? "已追加到已有摘录笔记"
          : "已收录摘录到 research-pal",
        "ok"
      );
    } else if (res.queued) {
      clearUi();
      showInPageToast("桌面端未连接，已暂存到待同步队列", "warn");
    } else {
      showStatus(res.error || "收录失败", "err");
    }
  });
}

function handleSelectionCheck(target: EventTarget | null) {
  if (isExpanded) return;
  if (!activeConfig?.bubbleEnabled) {
    clearUi();
    return;
  }
  if (isDomainBlacklisted(window.location.hostname, activeConfig.blacklistDomains)) {
    clearUi();
    return;
  }
  if (isEditableTarget(target)) return;

  const sel = extractSelection();
  if (!sel || sel.selection.length < 4) {
    clearUi();
    return;
  }
  const winSel = window.getSelection();
  if (!winSel || winSel.rangeCount === 0) return;
  const rect = winSel.getRangeAt(0).getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;

  renderPill(sel, rect);
}

export async function initSelectionBubble() {
  activeConfig = await getConfig();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.rp_ext_config) {
      activeConfig = changes.rp_ext_config.newValue as ExtensionConfig;
      if (
        !activeConfig?.bubbleEnabled ||
        isDomainBlacklisted(window.location.hostname, activeConfig.blacklistDomains)
      ) {
        clearUi();
      }
    }
  });

  document.addEventListener("mouseup", (e) => {
    if (isEditableTarget(e.target)) return;
    if (selectionTimer) window.clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(() => handleSelectionCheck(e.target), 120);
  });

  document.addEventListener("keyup", (e) => {
    if (e.key === "Escape") {
      clearUi();
      return;
    }
    if (e.shiftKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      if (selectionTimer) window.clearTimeout(selectionTimer);
      selectionTimer = window.setTimeout(() => handleSelectionCheck(e.target), 160);
    }
  });

  document.addEventListener("mousedown", (e) => {
    if (e.target instanceof Node && document.getElementById(HOST_ID)?.contains(e.target)) {
      return;
    }
    if (!isExpanded) {
      clearUi();
    } else if (
      currentSelection &&
      lastRect &&
      !(e.composedPath?.().some((n) => (n as HTMLElement)?.id === HOST_ID))
    ) {
      clearUi();
    }
  });

  window.addEventListener("scroll", () => {
    if (!isExpanded) clearUi();
  }, { passive: true });
}
