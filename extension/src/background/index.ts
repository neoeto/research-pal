import * as api from "../shared/api";
import {
  enqueueOfflineItem,
  getCachedSpaces,
  getConfig,
  getOfflineQueue,
  saveConfig,
  setCachedSpaces,
  setOfflineQueue,
} from "../shared/storage";
import type {
  BgMessage,
  BridgeResult,
  ClipPayload,
  NotePayload,
  OfflineQueueItem,
  PageExtractResult,
  PagePayload,
  SelectionExtractResult,
  Space,
  UrlPayload,
} from "../shared/types";

const MENU_ROOT = "rp-root";
const MENU_CLIP_PREFIX = "rp-clip:";
const MENU_PAGE_PREFIX = "rp-page:";
const MENU_LINK_PREFIX = "rp-link:";

let menuRebuildTimer: number | null = null;

async function updateQueueBadge() {
  const queue = await getOfflineQueue();
  if (queue.length > 0) {
    await chrome.action.setBadgeBackgroundColor({ color: "#B87A14" });
    await chrome.action.setBadgeText({ text: String(queue.length) });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}

async function flashBadge(text: string, color: string) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  setTimeout(() => {
    void updateQueueBadge();
  }, 2200);
}

async function sendTabMessage<T>(
  tabId: number,
  message: Record<string, unknown>
): Promise<T | null> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content.js"],
      });
      return (await chrome.tabs.sendMessage(tabId, message)) as T;
    } catch {
      return null;
    }
  }
}

async function notifyUser(
  tabId: number | undefined,
  text: string,
  kind: "ok" | "warn" | "err" = "ok"
) {
  if (tabId) {
    const res = await sendTabMessage<{ ok: boolean }>(tabId, {
      type: "RP_TOAST",
      text,
      kind,
    });
    if (res?.ok) return;
  }
  try {
    chrome.notifications.create({
      type: "basic",
      iconUrl: "icons/128.png",
      title: "research-pal",
      message: text,
    });
  } catch {
    // ignore notification permission edge cases
  }
}

function scheduleRebuildMenus(spaces?: Space[]) {
  if (menuRebuildTimer) clearTimeout(menuRebuildTimer);
  menuRebuildTimer = setTimeout(() => {
    void rebuildContextMenus(spaces);
  }, 150) as unknown as number;
}

async function rebuildContextMenus(providedSpaces?: Space[]) {
  const spaces = providedSpaces ?? (await getCachedSpaces());
  await chrome.contextMenus.removeAll();

  chrome.contextMenus.create({
    id: MENU_ROOT,
    title: "research-pal",
    contexts: ["selection", "page", "link"],
  });

  const groups: Array<{
    id: string;
    title: string;
    prefix: string;
    contexts: chrome.contextMenus.ContextType[];
  }> = [
    {
      id: "rp-clip-group",
      title: "收录选中文本到专题",
      prefix: MENU_CLIP_PREFIX,
      contexts: ["selection"],
    },
    {
      id: "rp-page-group",
      title: "收录整个网页到专题",
      prefix: MENU_PAGE_PREFIX,
      contexts: ["page"],
    },
    {
      id: "rp-link-group",
      title: "收录此链接到专题",
      prefix: MENU_LINK_PREFIX,
      contexts: ["link"],
    },
  ];

  for (const g of groups) {
    chrome.contextMenus.create({
      id: g.id,
      parentId: MENU_ROOT,
      title: g.title,
      contexts: g.contexts,
    });
    if (spaces.length === 0) {
      chrome.contextMenus.create({
        id: `${g.prefix}__none__`,
        parentId: g.id,
        title: "请先在设置中连接桌面端",
        contexts: g.contexts,
        enabled: false,
      });
    } else {
      for (const sp of spaces.slice(0, 12)) {
        chrome.contextMenus.create({
          id: `${g.prefix}${sp.id}`,
          parentId: g.id,
          title: sp.name,
          contexts: g.contexts,
        });
      }
    }
  }
}

async function refreshSpaces(force = false): Promise<BridgeResult<{ spaces: Space[] }>> {
  const cfg = await getConfig();
  if (!cfg.token) {
    const cached = await getCachedSpaces();
    if (!force && cached.length > 0) {
      return { ok: false, status: 401, code: "TOKEN_MISSING", error: "尚未配置配对令牌", data: { spaces: cached } };
    }
    return { ok: false, status: 401, code: "TOKEN_MISSING", error: "尚未配置配对令牌，请打开插件设置粘贴令牌" };
  }
  const res = await api.fetchSpaces(cfg);
  if (res.ok && res.data?.spaces) {
    await setCachedSpaces(res.data.spaces);
    if (!cfg.defaultSpaceId && res.data.spaces.length > 0) {
      await saveConfig({ defaultSpaceId: res.data.spaces[0].id });
    } else if (
      cfg.defaultSpaceId &&
      !res.data.spaces.some((s) => s.id === cfg.defaultSpaceId) &&
      res.data.spaces.length > 0
    ) {
      await saveConfig({ defaultSpaceId: res.data.spaces[0].id });
    }
    scheduleRebuildMenus(res.data.spaces);
  }
  return res;
}

async function executeClip(
  payload: ClipPayload,
  allowQueue = true
): Promise<BridgeResult> {
  const cfg = await getConfig();
  const res = await api.ingestClip(cfg, payload);
  if (res.ok) {
    void flashBadge("✓", "#2E8A4A");
    return res;
  }
  if (res.code === "OFFLINE" && allowQueue) {
    await enqueueOfflineItem({
      kind: "clip",
      label: payload.title || `摘录 · ${payload.pageTitle || payload.selection.slice(0, 24)}`,
      payload,
    });
    await updateQueueBadge();
    return { ...res, queued: true };
  }
  if (res.status !== 409) {
    void flashBadge("!", "#B03A2E");
  }
  return res;
}

async function executePage(
  payload: PagePayload,
  allowQueue = true
): Promise<BridgeResult> {
  const cfg = await getConfig();
  const res = await api.ingestPage(cfg, payload);
  if (res.ok) {
    void flashBadge("✓", "#2E8A4A");
    return res;
  }
  if (res.code === "OFFLINE" && allowQueue) {
    await enqueueOfflineItem({
      kind: "page",
      label: payload.title || payload.url,
      payload,
    });
    await updateQueueBadge();
    return { ...res, queued: true };
  }
  if (res.status !== 409) {
    void flashBadge("!", "#B03A2E");
  }
  return res;
}

async function executeUrl(
  payload: UrlPayload,
  allowQueue = true
): Promise<BridgeResult> {
  const cfg = await getConfig();
  const res = await api.ingestUrl(cfg, payload);
  if (res.ok) {
    void flashBadge("✓", "#2E8A4A");
    return res;
  }
  if (res.code === "OFFLINE" && allowQueue) {
    await enqueueOfflineItem({
      kind: "url",
      label: payload.title || payload.url,
      payload,
    });
    await updateQueueBadge();
    return { ...res, queued: true };
  }
  return res;
}

async function executeNote(
  payload: NotePayload,
  allowQueue = true
): Promise<BridgeResult> {
  const cfg = await getConfig();
  const res = await api.ingestNote(cfg, payload);
  if (res.ok) {
    void flashBadge("✓", "#2E8A4A");
    return res;
  }
  if (res.code === "OFFLINE" && allowQueue) {
    await enqueueOfflineItem({
      kind: "note",
      label: payload.title || payload.content.slice(0, 28),
      payload,
    });
    await updateQueueBadge();
    return { ...res, queued: true };
  }
  return res;
}

async function syncOfflineQueue(): Promise<{ synced: number; failed: number; remaining: OfflineQueueItem[] }> {
  const queue = await getOfflineQueue();
  if (queue.length === 0) return { synced: 0, failed: 0, remaining: [] };
  const remaining: OfflineQueueItem[] = [];
  let synced = 0;
  let failed = 0;

  for (const item of queue) {
    let res: BridgeResult;
    if (item.kind === "clip") res = await executeClip(item.payload, false);
    else if (item.kind === "page") res = await executePage(item.payload, false);
    else if (item.kind === "url") res = await executeUrl(item.payload, false);
    else res = await executeNote(item.payload, false);

    if (res.ok || res.status === 409) {
      synced++;
    } else {
      failed++;
      remaining.push(item);
    }
  }
  await setOfflineQueue(remaining);
  await updateQueueBadge();
  return { synced, failed, remaining };
}

async function clipActiveSelectionToSpace(tab: chrome.tabs.Tab, spaceId: string) {
  if (!tab.id) return;
  const extracted = await sendTabMessage<SelectionExtractResult>(tab.id, {
    type: "RP_EXTRACT_SELECTION",
  });
  if (!extracted || !extracted.selection.trim()) {
    await notifyUser(tab.id, "未检测到选中文本，请先选中网页内容", "warn");
    return;
  }
  const res = await executeClip({
    spaceId,
    url: extracted.url || tab.url || "",
    pageTitle: extracted.pageTitle || tab.title || "",
    selection: extracted.selection,
    selectionMd: extracted.selectionMd,
  });
  if (res.ok) {
    await notifyUser(tab.id, "已将选中文本收录到 research-pal", "ok");
  } else if (res.queued) {
    await notifyUser(tab.id, "桌面端未启动，摘录已暂存待同步队列", "warn");
  } else {
    await notifyUser(tab.id, res.error || "收录失败", "err");
  }
}

async function saveActivePageToSpace(tab: chrome.tabs.Tab, spaceId: string) {
  if (!tab.id) return;
  const extracted = await sendTabMessage<PageExtractResult>(tab.id, {
    type: "RP_EXTRACT_PAGE",
  });
  if (!extracted || !extracted.ok) {
    await notifyUser(
      tab.id,
      extracted?.error || "当前页面不支持采集（如 Chrome 内部页）",
      "warn"
    );
    return;
  }
  const res = await executePage({
    spaceId,
    url: extracted.url,
    title: extracted.title,
    html: extracted.html,
    text: extracted.text,
  });
  if (res.ok) {
    await notifyUser(tab.id, "已将整个网页收录到 research-pal", "ok");
  } else if (res.status === 409) {
    await notifyUser(tab.id, "该网页已存在于目标专题（可在弹窗选择覆盖更新）", "warn");
  } else if (res.queued) {
    await notifyUser(tab.id, "桌面端未启动，网页快照已暂存待同步队列", "warn");
  } else {
    await notifyUser(tab.id, res.error || "收录失败", "err");
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void rebuildContextMenus();
  void refreshSpaces(true);
  void updateQueueBadge();
});

chrome.runtime.onStartup.addListener(() => {
  void rebuildContextMenus();
  void refreshSpaces(true);
  void updateQueueBadge();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const id = String(info.menuItemId || "");
  if (id.startsWith(MENU_CLIP_PREFIX)) {
    const spaceId = id.slice(MENU_CLIP_PREFIX.length);
    if (!tab?.id) return;
    await saveConfig({ defaultSpaceId: spaceId });
    // Prefer rich markdown extraction from content script, fallback to info.selectionText
    const extracted = await sendTabMessage<SelectionExtractResult>(tab.id, {
      type: "RP_EXTRACT_SELECTION",
    });
    const selection = extracted?.selection || info.selectionText || "";
    if (!selection.trim()) {
      await notifyUser(tab.id, "未获取到选中文本", "warn");
      return;
    }
    const res = await executeClip({
      spaceId,
      url: extracted?.url || info.pageUrl || tab.url || "",
      pageTitle: extracted?.pageTitle || tab.title || "",
      selection,
      selectionMd: extracted?.selectionMd,
    });
    if (res.ok) await notifyUser(tab.id, "已将选中文本收录到专题", "ok");
    else if (res.queued) await notifyUser(tab.id, "桌面端未连接，已暂存待同步队列", "warn");
    else await notifyUser(tab.id, res.error || "收录失败", "err");
    return;
  }

  if (id.startsWith(MENU_PAGE_PREFIX)) {
    const spaceId = id.slice(MENU_PAGE_PREFIX.length);
    if (!tab) return;
    await saveConfig({ defaultSpaceId: spaceId });
    await saveActivePageToSpace(tab, spaceId);
    return;
  }

  if (id.startsWith(MENU_LINK_PREFIX)) {
    const spaceId = id.slice(MENU_LINK_PREFIX.length);
    const linkUrl = info.linkUrl;
    if (!linkUrl) return;
    await saveConfig({ defaultSpaceId: spaceId });
    const res = await executeUrl({ spaceId, url: linkUrl });
    if (res.ok) await notifyUser(tab?.id, "已收录链接网页快照", "ok");
    else if (res.status === 409) await notifyUser(tab?.id, "该链接已存在于目标专题", "warn");
    else if (res.queued) await notifyUser(tab?.id, "桌面端未连接，已暂存待同步队列", "warn");
    else await notifyUser(tab?.id, res.error || "收录链接失败", "err");
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  const cfg = await getConfig();
  let spaceId = cfg.defaultSpaceId;
  if (!spaceId) {
    const cached = await getCachedSpaces();
    spaceId = cached[0]?.id || "";
  }
  if (!spaceId) {
    await notifyUser(tab.id, "请先在 research-pal 插件中连接桌面端并选择默认专题", "warn");
    return;
  }
  if (command === "clip-selection") {
    await clipActiveSelectionToSpace(tab, spaceId);
  } else if (command === "save-page") {
    await saveActivePageToSpace(tab, spaceId);
  }
});

chrome.runtime.onMessage.addListener((msg: BgMessage, _sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case "HEALTH_CHECK": {
        const cfg = await getConfig();
        return api.healthCheck(msg.bridgeUrl || cfg.bridgeUrl);
      }
      case "LIST_SPACES":
        return refreshSpaces(Boolean(msg.force));
      case "CREATE_SPACE": {
        const cfg = await getConfig();
        const res = await api.createSpace(cfg, msg.name, msg.description || "");
        if (res.ok && res.data?.space) {
          await saveConfig({ defaultSpaceId: res.data.space.id });
          await refreshSpaces(true);
        }
        return res;
      }
      case "CHECK_URL": {
        const cfg = await getConfig();
        return api.checkUrl(cfg, msg.spaceId, msg.url);
      }
      case "LIST_SOURCES": {
        const cfg = await getConfig();
        return api.fetchSpaceSources(cfg, msg.spaceId, msg.limit ?? 5);
      }
      case "INGEST_CLIP":
        return executeClip(msg.payload, msg.allowQueue ?? true);
      case "INGEST_PAGE":
        return executePage(msg.payload, msg.allowQueue ?? true);
      case "INGEST_URL":
        return executeUrl(msg.payload, msg.allowQueue ?? true);
      case "INGEST_NOTE":
        return executeNote(msg.payload, msg.allowQueue ?? true);
      case "SHOW_WINDOW": {
        const cfg = await getConfig();
        return api.showDesktopWindow(cfg, msg.spaceId, msg.sourceId);
      }
      case "GET_QUEUE":
        return { ok: true, status: 200, data: { queue: await getOfflineQueue() } };
      case "SYNC_QUEUE":
        return { ok: true, status: 200, data: await syncOfflineQueue() };
      case "CLEAR_QUEUE":
        await setOfflineQueue([]);
        await updateQueueBadge();
        return { ok: true, status: 200, data: { queue: [] } };
      case "REMOVE_QUEUE_ITEM": {
        const q = (await getOfflineQueue()).filter((i) => i.id !== msg.id);
        await setOfflineQueue(q);
        await updateQueueBadge();
        return { ok: true, status: 200, data: { queue: q } };
      }
      case "SET_DEFAULT_SPACE":
        await saveConfig({ defaultSpaceId: msg.spaceId });
        return { ok: true, status: 200 };
      case "CONFIG_UPDATED": {
        const res = await refreshSpaces(true);
        await updateQueueBadge();
        return res;
      }
      default:
        return { ok: false, status: 400, error: "未知消息类型" };
    }
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, status: 500, error: String(err) });
    });
  return true;
});
