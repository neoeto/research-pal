import type { ExtensionConfig, OfflineQueueItem, Space } from "./types";

export const DEFAULT_CONFIG: ExtensionConfig = {
  bridgeUrl: "http://127.0.0.1:47832",
  token: "",
  defaultSpaceId: "",
  bubbleEnabled: true,
  blacklistDomains: [],
};

const KEYS = {
  config: "rp_ext_config",
  queue: "rp_ext_queue",
  spaces: "rp_ext_spaces_cache",
} as const;

export function normalizeBridgeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_CONFIG.bridgeUrl;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export async function getConfig(): Promise<ExtensionConfig> {
  const res = await chrome.storage.local.get(KEYS.config);
  const stored = (res[KEYS.config] ?? {}) as Partial<ExtensionConfig>;
  return {
    bridgeUrl: normalizeBridgeUrl(stored.bridgeUrl || DEFAULT_CONFIG.bridgeUrl),
    token: (stored.token || "").trim(),
    defaultSpaceId: stored.defaultSpaceId || "",
    bubbleEnabled: stored.bubbleEnabled ?? true,
    blacklistDomains: Array.isArray(stored.blacklistDomains)
      ? stored.blacklistDomains
      : [],
  };
}

export async function saveConfig(
  patch: Partial<ExtensionConfig>
): Promise<ExtensionConfig> {
  const prev = await getConfig();
  const next: ExtensionConfig = {
    ...prev,
    ...patch,
    bridgeUrl: normalizeBridgeUrl(patch.bridgeUrl ?? prev.bridgeUrl),
    token: (patch.token ?? prev.token).trim(),
    blacklistDomains: (patch.blacklistDomains ?? prev.blacklistDomains)
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  };
  await chrome.storage.local.set({ [KEYS.config]: next });
  return next;
}

export async function getCachedSpaces(): Promise<Space[]> {
  const res = await chrome.storage.local.get(KEYS.spaces);
  return Array.isArray(res[KEYS.spaces]) ? (res[KEYS.spaces] as Space[]) : [];
}

export async function setCachedSpaces(spaces: Space[]): Promise<void> {
  await chrome.storage.local.set({ [KEYS.spaces]: spaces });
}

export async function getOfflineQueue(): Promise<OfflineQueueItem[]> {
  const res = await chrome.storage.local.get(KEYS.queue);
  return Array.isArray(res[KEYS.queue])
    ? (res[KEYS.queue] as OfflineQueueItem[])
    : [];
}

export async function setOfflineQueue(items: OfflineQueueItem[]): Promise<void> {
  await chrome.storage.local.set({ [KEYS.queue]: items });
}

export async function enqueueOfflineItem(
  item: Omit<OfflineQueueItem, "id" | "createdAt">
): Promise<OfflineQueueItem[]> {
  const current = await getOfflineQueue();
  const full = {
    ...item,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  } as OfflineQueueItem;
  const next = [...current, full].slice(-50); // cap at 50 items to stay within storage quota
  await setOfflineQueue(next);
  return next;
}

export function isDomainBlacklisted(
  hostname: string,
  blacklist: string[]
): boolean {
  const host = hostname.toLowerCase();
  return blacklist.some((raw) => {
    const entry = raw.trim().toLowerCase().replace(/^\*\./, "");
    if (!entry) return false;
    return host === entry || host.endsWith(`.${entry}`);
  });
}

export function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
}
