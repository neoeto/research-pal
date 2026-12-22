import { normalizeBridgeUrl } from "./storage";
import type {
  BridgeResult,
  ClipPayload,
  ExtensionConfig,
  NotePayload,
  PagePayload,
  SourceSummary,
  Space,
  UrlCheckResult,
  UrlMatchSummary,
  UrlPayload,
} from "./types";

async function requestJson<T>(
  baseUrl: string,
  token: string,
  path: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<BridgeResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${normalizeBridgeUrl(baseUrl)}${path}`;
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  try {
    const resp = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });
    const text = await resp.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      json = {};
    }
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        code: typeof json.code === "string" ? json.code : undefined,
        error:
          typeof json.error === "string"
            ? json.error
            : `请求失败 (${resp.status})`,
        existing: json.existing as UrlMatchSummary | undefined,
      };
    }
    return {
      ok: true,
      status: resp.status,
      data: json as T,
    };
  } catch (err) {
    const msg =
      err instanceof DOMException && err.name === "AbortError"
        ? "连接桌面端超时"
        : "无法连接 research-pal 桌面端，请确认应用已启动且桥接服务已开启";
    return {
      ok: false,
      status: 0,
      code: "OFFLINE",
      error: msg,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function healthCheck(
  bridgeUrl: string
): Promise<BridgeResult<{ ok: boolean; app: string; version: string }>> {
  return requestJson(bridgeUrl, "", "/api/v1/health", { method: "GET" }, 3500);
}

export async function fetchSpaces(
  cfg: ExtensionConfig
): Promise<BridgeResult<{ spaces: Space[] }>> {
  return requestJson(cfg.bridgeUrl, cfg.token, "/api/v1/spaces", {
    method: "GET",
  });
}

export async function createSpace(
  cfg: ExtensionConfig,
  name: string,
  description = ""
): Promise<BridgeResult<{ space: Space }>> {
  return requestJson(cfg.bridgeUrl, cfg.token, "/api/v1/spaces", {
    method: "POST",
    body: JSON.stringify({ name, description }),
  });
}

export async function checkUrl(
  cfg: ExtensionConfig,
  spaceId: string,
  targetUrl: string
): Promise<BridgeResult<{ result: UrlCheckResult }>> {
  const qs = new URLSearchParams({ url: targetUrl }).toString();
  return requestJson(
    cfg.bridgeUrl,
    cfg.token,
    `/api/v1/spaces/${encodeURIComponent(spaceId)}/check-url?${qs}`,
    { method: "GET" }
  );
}

export async function fetchSpaceSources(
  cfg: ExtensionConfig,
  spaceId: string,
  limit = 6
): Promise<BridgeResult<{ sources: SourceSummary[] }>> {
  return requestJson(
    cfg.bridgeUrl,
    cfg.token,
    `/api/v1/spaces/${encodeURIComponent(spaceId)}/sources?limit=${limit}`,
    { method: "GET" }
  );
}

export async function ingestClip(
  cfg: ExtensionConfig,
  payload: ClipPayload
): Promise<BridgeResult<{ source: SourceSummary; appended: boolean }>> {
  return requestJson(
    cfg.bridgeUrl,
    cfg.token,
    "/api/v1/ingest/clip",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    30000
  );
}

export async function ingestPage(
  cfg: ExtensionConfig,
  payload: PagePayload
): Promise<BridgeResult<{ source: SourceSummary }>> {
  return requestJson(
    cfg.bridgeUrl,
    cfg.token,
    "/api/v1/ingest/page",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    45000
  );
}

export async function ingestUrl(
  cfg: ExtensionConfig,
  payload: UrlPayload
): Promise<BridgeResult<{ source: SourceSummary }>> {
  return requestJson(
    cfg.bridgeUrl,
    cfg.token,
    "/api/v1/ingest/url",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    35000
  );
}

export async function ingestNote(
  cfg: ExtensionConfig,
  payload: NotePayload
): Promise<BridgeResult<{ source: SourceSummary }>> {
  return requestJson(
    cfg.bridgeUrl,
    cfg.token,
    "/api/v1/ingest/note",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    30000
  );
}

export async function showDesktopWindow(
  cfg: ExtensionConfig,
  spaceId?: string,
  sourceId?: string
): Promise<BridgeResult<{ ok: boolean }>> {
  return requestJson(cfg.bridgeUrl, cfg.token, "/api/v1/window/show", {
    method: "POST",
    body: JSON.stringify({ spaceId, sourceId }),
  });
}
