import { useCallback, useEffect, useState } from "react";
import { getConfig, saveConfig } from "../shared/storage";
import type {
  BgMessage,
  BridgeResult,
  ExtensionConfig,
  OfflineQueueItem,
  Space,
} from "../shared/types";

function sendBg<T = Record<string, unknown>>(
  msg: BgMessage
): Promise<BridgeResult<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          status: 0,
          error: chrome.runtime.lastError.message,
        });
        return;
      }
      resolve(
        (resp ?? { ok: false, status: 0, error: "无响应" }) as BridgeResult<T>
      );
    });
  });
}

export default function OptionsApp() {
  const [cfg, setCfg] = useState<ExtensionConfig | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [newDomain, setNewDomain] = useState("");
  const [queue, setQueue] = useState<OfflineQueueItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{
    kind: "ok" | "warn" | "err";
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    const [c, qRes] = await Promise.all([
      getConfig(),
      sendBg<{ queue: OfflineQueueItem[] }>({ type: "GET_QUEUE" }),
    ]);
    setCfg(c);
    setQueue(qRes.data?.queue || []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!cfg) return null;

  const handleSaveAndTest = async () => {
    setBusy(true);
    setStatus(null);
    const saved = await saveConfig(cfg);
    setCfg(saved);
    const health = await sendBg<{ version?: string }>({
      type: "HEALTH_CHECK",
      bridgeUrl: saved.bridgeUrl,
    });
    if (!health.ok) {
      setBusy(false);
      setStatus({
        kind: "err",
        text: "无法连接桌面端桥接服务，请确认 research-pal 已启动且端口一致",
      });
      return;
    }
    const spRes = await sendBg<{ spaces: Space[] }>({ type: "CONFIG_UPDATED" });
    setBusy(false);
    if (spRes.ok) {
      const count = spRes.data?.spaces?.length ?? 0;
      setStatus({
        kind: "ok",
        text: `连接成功！已同步 ${count} 个本地专题（右键菜单已刷新）`,
      });
    } else {
      setStatus({
        kind: "err",
        text: spRes.error || "令牌验证失败，请在桌面端「设置 → 浏览器插件」重新复制",
      });
    }
  };

  const handleAddDomain = async () => {
    const clean = newDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (!clean) return;
    if (!cfg.blacklistDomains.includes(clean)) {
      const next = await saveConfig({
        blacklistDomains: [...cfg.blacklistDomains, clean],
      });
      setCfg(next);
    }
    setNewDomain("");
  };

  const handleRemoveDomain = async (domain: string) => {
    const next = await saveConfig({
      blacklistDomains: cfg.blacklistDomains.filter((d) => d !== domain),
    });
    setCfg(next);
  };

  const handleSyncQueue = async () => {
    setBusy(true);
    const res = await sendBg<{
      synced: number;
      failed: number;
      remaining: OfflineQueueItem[];
    }>({ type: "SYNC_QUEUE" });
    setBusy(false);
    setQueue(res.data?.remaining || []);
    if (res.data) {
      setStatus({
        kind: res.data.failed > 0 ? "warn" : "ok",
        text:
          res.data.failed > 0
            ? `已同步 ${res.data.synced} 条，仍有 ${res.data.failed} 条待重试`
            : `已全部同步 ${res.data.synced} 条资料`,
      });
    }
  };

  const handleClearQueue = async () => {
    await sendBg({ type: "CLEAR_QUEUE" });
    setQueue([]);
    setStatus({ kind: "ok", text: "已清空离线待同步队列" });
  };

  return (
    <div
      className="min-h-screen py-10 px-4"
      style={{ background: "var(--rp-chrome)", color: "var(--rp-text)" }}
    >
      <div className="max-w-xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{
              background: "var(--rp-accent)",
              color: "var(--rp-accent-fg)",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M3 2.5h6.5L13 6v7.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path
                d="M5 7.5h6M5 10.5h4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div>
            <h1 className="text-[17px] font-semibold leading-tight">
              research-pal 浏览器插件设置
            </h1>
            <p
              className="text-[12px]"
              style={{ color: "var(--rp-text-secondary)" }}
            >
              配置与本地桌面应用的连接令牌、划线悬浮球与快捷键
            </p>
          </div>
        </div>

        {/* Connection card */}
        <section
          className="rounded-2xl border p-5 space-y-3.5"
          style={{
            background: "var(--rp-surface)",
            borderColor: "var(--rp-border-strong)",
          }}
        >
          <h2 className="text-[14px] font-semibold">桌面端桥接连接</h2>
          <div className="space-y-1.5">
            <label
              className="block text-[11.5px] font-medium"
              style={{ color: "var(--rp-text-secondary)" }}
            >
              本地桥接地址（默认 http://127.0.0.1:47832）
            </label>
            <input
              value={cfg.bridgeUrl}
              onChange={(e) => setCfg({ ...cfg, bridgeUrl: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border font-mono-ed text-[12px] outline-none"
              style={{
                background: "var(--rp-canvas)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label
              className="block text-[11.5px] font-medium"
              style={{ color: "var(--rp-text-secondary)" }}
            >
              配对令牌（从桌面端「设置 → 浏览器插件」复制）
            </label>
            <div className="flex gap-2">
              <input
                type={showToken ? "text" : "password"}
                value={cfg.token}
                onChange={(e) => setCfg({ ...cfg, token: e.target.value })}
                placeholder="粘贴 64 位 Bearer Token..."
                className="flex-1 min-w-0 h-9 px-3 rounded-lg border font-mono-ed text-[12px] outline-none"
                style={{
                  background: "var(--rp-canvas)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="h-9 px-3 rounded-lg border text-[12px] cursor-pointer"
                style={{
                  borderColor: "var(--rp-border-strong)",
                  color: "var(--rp-text-secondary)",
                }}
              >
                {showToken ? "隐藏" : "显示"}
              </button>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSaveAndTest()}
              className="h-9 px-4 rounded-lg text-[12.5px] font-medium disabled:opacity-50 cursor-pointer"
              style={{
                background: "var(--rp-accent)",
                color: "var(--rp-accent-fg)",
              }}
            >
              {busy ? "检测中..." : "保存并测试连接"}
            </button>
          </div>

          {status && (
            <div
              className="rounded-lg border px-3 py-2 text-[12px]"
              style={{
                background:
                  status.kind === "ok"
                    ? "var(--rp-ok-bg)"
                    : status.kind === "warn"
                    ? "var(--rp-warn-bg)"
                    : "var(--rp-danger-bg)",
                borderColor:
                  status.kind === "ok"
                    ? "var(--rp-ok-border)"
                    : status.kind === "warn"
                    ? "var(--rp-warn-border)"
                    : "var(--rp-danger-border)",
                color:
                  status.kind === "ok"
                    ? "var(--rp-ok-fg)"
                    : status.kind === "warn"
                    ? "var(--rp-warn-fg)"
                    : "var(--rp-danger-fg)",
              }}
            >
              {status.text}
            </div>
          )}
        </section>

        {/* Selection Bubble & Blacklist */}
        <section
          className="rounded-2xl border p-5 space-y-3.5"
          style={{
            background: "var(--rp-surface)",
            borderColor: "var(--rp-border-strong)",
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold">网页划线悬浮球</h2>
              <p
                className="text-[11.5px] mt-0.5"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                选中网页文字（≥4 字符）后自动浮现快捷摘录按钮（输入框与编辑器内自动跳过）
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={cfg.bubbleEnabled}
              data-on={cfg.bubbleEnabled ? "true" : "false"}
              className="rp-switch"
              onClick={async () => {
                const next = await saveConfig({
                  bubbleEnabled: !cfg.bubbleEnabled,
                });
                setCfg(next);
              }}
            />
          </div>

          <div
            className="pt-3 border-t space-y-2.5"
            style={{ borderColor: "var(--rp-border)" }}
          >
            <div
              className="text-[12px] font-medium"
              style={{ color: "var(--rp-text)" }}
            >
              域名黑名单（这些站点不显示悬浮球）
            </div>
            <div className="flex gap-2">
              <input
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddDomain();
                }}
                placeholder="例如：docs.google.com 或 mail.google.com"
                className="flex-1 h-8 px-3 rounded-lg border text-[12px] outline-none"
                style={{
                  background: "var(--rp-canvas)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />
              <button
                type="button"
                onClick={() => void handleAddDomain()}
                className="h-8 px-3 rounded-lg border text-[12px] font-medium cursor-pointer"
                style={{
                  borderColor: "var(--rp-border-strong)",
                  color: "var(--rp-text)",
                }}
              >
                添加
              </button>
            </div>
            {cfg.blacklistDomains.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {cfg.blacklistDomains.map((d) => (
                  <span
                    key={d}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11.5px] font-mono-ed border"
                    style={{
                      background: "var(--rp-surface-subtle)",
                      borderColor: "var(--rp-border)",
                      color: "var(--rp-text-secondary)",
                    }}
                  >
                    {d}
                    <button
                      type="button"
                      onClick={() => void handleRemoveDomain(d)}
                      className="cursor-pointer hover:text-[var(--rp-text)]"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div
                className="text-[11.5px]"
                style={{ color: "var(--rp-text-muted)" }}
              >
                暂无禁用域名
              </div>
            )}
          </div>
        </section>

        {/* Shortcuts */}
        <section
          className="rounded-2xl border p-5 space-y-2.5"
          style={{
            background: "var(--rp-surface)",
            borderColor: "var(--rp-border-strong)",
          }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold">快捷键</h2>
            <span
              className="text-[11px] font-mono-ed"
              style={{ color: "var(--rp-text-muted)" }}
            >
              chrome://extensions/shortcuts
            </span>
          </div>
          <div className="space-y-1.5 text-[12.5px]">
            <div className="flex items-center justify-between">
              <span style={{ color: "var(--rp-text-secondary)" }}>
                将选中文本添加到默认专题
              </span>
              <kbd className="px-2 py-0.5 rounded border font-mono-ed text-[11px]" style={{ borderColor: "var(--rp-border-strong)", background: "var(--rp-surface-subtle)" }}>
                Alt + Shift + S
              </kbd>
            </div>
            <div className="flex items-center justify-between">
              <span style={{ color: "var(--rp-text-secondary)" }}>
                将整个网页保存到默认专题
              </span>
              <kbd className="px-2 py-0.5 rounded border font-mono-ed text-[11px]" style={{ borderColor: "var(--rp-border-strong)", background: "var(--rp-surface-subtle)" }}>
                Alt + Shift + P
              </kbd>
            </div>
          </div>
        </section>

        {/* Offline Queue */}
        <section
          className="rounded-2xl border p-5 space-y-3"
          style={{
            background: "var(--rp-surface)",
            borderColor: "var(--rp-border-strong)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold">离线待同步队列</h2>
              <p
                className="text-[11.5px]"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                当前暂存 {queue.length} 条未上传的摘录或网页快照
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy || queue.length === 0}
                onClick={() => void handleClearQueue()}
                className="h-8 px-3 rounded-lg border text-[12px] disabled:opacity-45 cursor-pointer"
                style={{
                  borderColor: "var(--rp-border-strong)",
                  color: "var(--rp-text-secondary)",
                }}
              >
                清空
              </button>
              <button
                type="button"
                disabled={busy || queue.length === 0}
                onClick={() => void handleSyncQueue()}
                className="h-8 px-3 rounded-lg text-[12px] font-medium disabled:opacity-45 cursor-pointer"
                style={{
                  background: "var(--rp-accent)",
                  color: "var(--rp-accent-fg)",
                }}
              >
                立即同步
              </button>
            </div>
          </div>
          {queue.length > 0 && (
            <div className="space-y-1.5 max-h-48 rp-scroll">
              {queue.map((item) => (
                <div
                  key={item.id}
                  className="px-3 py-1.5 rounded-lg border text-[12px] flex items-center justify-between gap-2"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                  }}
                >
                  <span className="truncate">{item.label}</span>
                  <span
                    className="text-[10.5px] font-mono-ed uppercase shrink-0"
                    style={{ color: "var(--rp-text-muted)" }}
                  >
                    {item.kind}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
