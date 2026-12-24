import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { SOLID_SWATCHES, WALLPAPERS, isHexDark } from "../appearance";
import type { AppSettings, ExtensionBridgeStatus, Space } from "../types";
import { BackupSettings } from "./BackupSettings";
import { Select } from "./Select";

const SETTINGS_TABS = [
  { id: "appearance", title: "外观与背景", description: "调整界面质感、配色与背景。", icon: "M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 0-5H13a1.5 1.5 0 0 1 0-3h2a6 6 0 0 0 0-12h-3Z M7.5 9h.01 M10.5 6h.01 M15 6h.01" },
  { id: "models", title: "模型与存储", description: "配置对话、归纳与检索模型，管理本地索引。", icon: "M4 7h16M4 17h16M8 4v6M16 14v6 M4 12h16" },
  { id: "extension", title: "浏览器插件", description: "连接 Chrome 插件，将网页资料收录到专题。", icon: "M9 4H4v6h2a2 2 0 1 1 0 4H4v6h6v-2a2 2 0 1 1 4 0v2h6v-6h-2a2 2 0 1 1 0-4h2V4h-6V3a2.5 2.5 0 1 0-5 0v1Z" },
  { id: "backup", title: "云端备份", description: "配置 WebDAV 存储，备份与恢复整个资料库。", icon: "M7 18H6a4 4 0 0 1-.8-7.9 7 7 0 0 1 13.6 0A4 4 0 0 1 18 18h-1 M12 12v9m-3-3 3 3 3-3" },
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

interface SettingsModalProps {
  initialTab: SettingsTab;
  settings: AppSettings;
  activeSpace: Space | null;
  onChangeAppearance: (next: AppSettings["appearance"]) => void;
  onSaveSettings: (
    next: AppSettings,
    chatApiKey?: string,
    embeddingApiKey?: string
  ) => Promise<void>;
  onRebuildIndex: () => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  initialTab,
  settings,
  activeSpace,
  onChangeAppearance,
  onSaveSettings,
  onRebuildIndex,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const category = SETTINGS_TABS.find(item => item.id === tab)!;
  const handleCategoryKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === "ArrowDown") next = (index + 1) % SETTINGS_TABS.length;
    else if (event.key === "ArrowUp") next = (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = SETTINGS_TABS.length - 1;
    else return;
    event.preventDefault();
    setTab(SETTINGS_TABS[next].id);
    document.getElementById(`settings-tab-${SETTINGS_TABS[next].id}`)?.focus();
  };
  const [llm, setLlm] = useState(settings.llm);
  const [chatKeyInput, setChatKeyInput] = useState("");
  const [embedKeyInput, setEmbedKeyInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  // Extension bridge state
  const [ext, setExt] = useState(
    settings.extension ?? {
      enabled: true,
      port: 47832,
      hasToken: false,
      autoNotify: true,
    }
  );
  const [extStatus, setExtStatus] = useState<ExtensionBridgeStatus | null>(null);
  const [extToken, setExtToken] = useState<string>("");
  const [showToken, setShowToken] = useState(false);
  const [extBusy, setExtBusy] = useState(false);
  const [extFeedback, setExtFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const loadExtensionMeta = useCallback(async () => {
    try {
      const [st, tok] = await Promise.all([
        api.getExtensionStatus(),
        api.getExtensionToken(),
      ]);
      setExtStatus(st);
      setExtToken(tok);
    } catch (e) {
      setExtFeedback({ kind: "err", text: `读取插件桥接状态失败：${e}` });
    }
  }, []);

  useEffect(() => {
    if (tab === "extension") {
      loadExtensionMeta();
    }
  }, [tab, loadExtensionMeta]);

  const handleApplyExtension = async (nextExt = ext) => {
    setExtBusy(true);
    setExtFeedback(null);
    try {
      const port = Math.min(65535, Math.max(1024, Number(nextExt.port) || 47832));
      const normalized = { ...nextExt, port };
      setExt(normalized);
      await onSaveSettings({ ...settings, extension: normalized });
      const st = await api.restartExtensionBridge();
      setExtStatus(st);
      if (st.error) {
        setExtFeedback({ kind: "err", text: st.error });
      } else if (st.running) {
        setExtFeedback({
          kind: "ok",
          text: `桥接服务已就绪：http://${st.host}:${st.port}`,
        });
      } else {
        setExtFeedback({ kind: "ok", text: "已停用本地桥接服务" });
      }
    } catch (e) {
      setExtFeedback({ kind: "err", text: String(e) });
    } finally {
      setExtBusy(false);
    }
  };

  const handleCopyToken = async () => {
    if (!extToken) return;
    try {
      await navigator.clipboard.writeText(extToken);
      setExtFeedback({ kind: "ok", text: "已复制配对令牌，请粘贴到 Chrome 插件设置中" });
    } catch {
      setShowToken(true);
      setExtFeedback({ kind: "err", text: "自动复制失败，已明文显示供手动复制" });
    }
  };

  const handleRegenerateToken = async () => {
    setExtBusy(true);
    setExtFeedback(null);
    try {
      const fresh = await api.regenerateExtensionToken();
      setExtToken(fresh);
      setShowToken(true);
      const st = await api.getExtensionStatus();
      setExtStatus(st);
      setExtFeedback({
        kind: "ok",
        text: "已生成新令牌并立即生效，请在 Chrome 插件中更新",
      });
    } catch (e) {
      setExtFeedback({ kind: "err", text: String(e) });
    } finally {
      setExtBusy(false);
    }
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);
  const ap = settings.appearance;

  const updateAp = (patch: Partial<typeof ap>) => {
    onChangeAppearance({ ...ap, ...patch });
  };

  const handleLocalImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = String(ev.target?.result || "");
      if (dataUrl) {
        updateAp({ bgType: "custom-img", bgValue: dataUrl });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveModels = async () => {
    setSaving(true);
    try {
      await onSaveSettings(
        { ...settings, llm },
        chatKeyInput.trim() ? chatKeyInput.trim() : undefined,
        embedKeyInput.trim() ? embedKeyInput.trim() : undefined
      );
      setChatKeyInput("");
      setEmbedKeyInput("");
    } finally {
      setSaving(false);
    }
  };

  const handleRebuild = async () => {
    setRebuilding(true);
    try {
      await onRebuildIndex();
    } finally {
      setRebuilding(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      style={{ background: "rgba(20, 19, 16, 0.14)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="rp-glass-modal w-full max-w-[680px] h-[min(760px,90dvh)] rounded-2xl border flex overflow-hidden animate-in"
        style={{
          background: "var(--rp-surface)",
          borderColor: "var(--rp-border-strong)",
          boxShadow: "var(--rp-popover-shadow)",
        }}
      >
        <aside
          className="w-[148px] max-sm:w-[132px] shrink-0 border-r flex flex-col min-h-0"
          style={{ background: "var(--rp-surface-subtle)", borderColor: "var(--rp-border)" }}
        >
          <h1 id="settings-title" className="px-5 pt-6 pb-5 text-[15px] font-semibold" style={{ color: "var(--rp-text)" }}>设置</h1>
          <nav role="tablist" aria-label="设置分类" aria-orientation="vertical" className="min-h-0 overflow-y-auto px-2 space-y-1">
            {SETTINGS_TABS.map(({ id, title, icon }, index) => (
              <button
                type="button"
                role="tab"
                id={`settings-tab-${id}`}
                aria-controls="settings-panel"
                aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1}
                key={id}
                onClick={() => setTab(id)}
                onKeyDown={event => handleCategoryKey(event, index)}
                className="w-full flex items-center gap-2.5 px-3 max-sm:px-2 py-2.5 rounded-lg text-[12.5px] font-medium text-left transition-colors hover:bg-[var(--rp-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rp-accent)] focus-visible:ring-inset"
                style={{
                  background: tab === id ? "var(--rp-surface)" : undefined,
                  color: tab === id ? "var(--rp-text)" : "var(--rp-text-secondary)",
                  boxShadow: tab === id ? "0 1px 3px rgba(0,0,0,0.06), inset 0 0 0 1px var(--rp-border)" : undefined,
                }}
              >
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d={icon} /></svg>
                <span className="whitespace-nowrap">{title}</span>
              </button>
            ))}
          </nav>
        </aside>
        <div className="min-w-0 flex-1 flex flex-col min-h-0">
          <header className="px-5 pt-5 pb-4 border-b flex items-start justify-between gap-3 shrink-0" style={{ borderColor: "var(--rp-border)" }}>
            <div className="min-w-0">
              <h2 id={`settings-heading-${tab}`} className="text-[15px] font-semibold leading-6" style={{ color: "var(--rp-text)" }}>{category.title}</h2>
              <p className="mt-1 text-[12px] leading-5" style={{ color: "var(--rp-text-secondary)" }}>{category.description}</p>
            </div>
            <button type="button" aria-label="关闭设置" onClick={onClose} className="w-7 h-7 -mr-1 -mt-1 shrink-0 rounded-md flex items-center justify-center transition-colors hover:bg-[var(--rp-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rp-accent)]" style={{ color: "var(--rp-text-muted)" }}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="m4 4 8 8M12 4l-8 8" /></svg>
            </button>
          </header>
          <section key={tab} id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${tab}`} tabIndex={0} className="min-h-0 flex-1 min-w-0 rp-scroll overscroll-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--rp-accent)]">
        {tab === "backup" ? <BackupSettings /> : tab === "appearance" ? (
          <div className="p-5 space-y-5 text-[12.5px]">
            {/* Liquid Glass Card */}
            <div
              className="rounded-xl border p-4 space-y-3"
              style={{
                background: "var(--rp-surface-subtle)",
                borderColor: "var(--rp-border)",
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className="text-[13.5px] font-semibold"
                      style={{ color: "var(--rp-text)" }}
                    >
                      液态玻璃特效
                    </span>
                    <span
                      className="text-[10.5px] px-1.5 py-0.5 rounded font-mono-ed"
                      style={{
                        background: "var(--rp-info-bg)",
                        color: "var(--rp-info-fg)",
                      }}
                    >
                      Liquid Glass
                    </span>
                  </div>
                  <p
                    className="text-[12px] mt-0.5"
                    style={{ color: "var(--rp-text-secondary)" }}
                  >
                    启用浮层毛玻璃折射、高光边缘与面板间距，让全局背景柔和透出
                  </p>
                </div>
                <button
                  role="switch"
                  aria-checked={ap.liquidGlass}
                  data-on={String(ap.liquidGlass)}
                  onClick={() => updateAp({ liquidGlass: !ap.liquidGlass })}
                  className="rp-switch"
                />
              </div>

              <div
                className="flex items-center gap-3 pt-1"
                style={{ opacity: ap.liquidGlass ? 1 : 0.45 }}
              >
                <span
                  className="text-[12px] shrink-0 w-16"
                  style={{ color: "var(--rp-text-secondary)" }}
                >
                  玻璃通透度
                </span>
                <input
                  type="range"
                  min={30}
                  max={88}
                  value={ap.glassOpacity}
                  onChange={(e) =>
                    updateAp({ glassOpacity: Number(e.target.value) })
                  }
                  className="rp-range flex-1"
                />
                <span
                  className="font-mono-ed text-[12px] w-10 text-right tabular-nums"
                  style={{ color: "var(--rp-text-secondary)" }}
                >
                  {ap.glassOpacity}%
                </span>
              </div>
            </div>

            {/* Wallpapers */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="text-[13px] font-semibold"
                  style={{ color: "var(--rp-text)" }}
                >
                  应用背景
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="h-7 px-3 rounded-lg border text-[12px] font-medium"
                    style={{
                      background: "var(--rp-surface)",
                      borderColor: "var(--rp-border-strong)",
                      color: "var(--rp-text)",
                    }}
                  >
                    选择本地图片
                  </button>
                  <button
                    onClick={() =>
                      updateAp({
                        bgType: "solid",
                        bgId: "solid-sage",
                        isDark: false,
                        bgIntensity: 65,
                      })
                    }
                    className="h-7 px-3 rounded-lg border text-[12px] font-medium"
                    style={{
                      background: "var(--rp-surface)",
                      borderColor: "var(--rp-border-strong)",
                      color: "var(--rp-text-secondary)",
                    }}
                  >
                    恢复默认
                  </button>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleLocalImage}
                className="hidden"
              />

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {WALLPAPERS.map((wp) => {
                  const active = ap.bgType === "preset" && ap.bgId === wp.id;
                  return (
                    <button
                      key={wp.id}
                      onClick={() =>
                        updateAp({
                          bgType: "preset",
                          bgId: wp.id,
                          isDark: wp.dark,
                        })
                      }
                      className={`wp-card text-left ${active ? "active" : ""}`}
                    >
                      <div
                        className="wp-thumb"
                        style={{
                          background: wp.bg,
                          backgroundSize: "cover",
                          backgroundPosition: "center",
                        }}
                      />
                      <div
                        className="mt-2 px-1 text-[12px] font-medium truncate"
                        style={{ color: "var(--rp-text)" }}
                      >
                        {wp.name}
                      </div>
                    </button>
                  );
                })}

                <button
                  onClick={() => fileInputRef.current?.click()}
                  className={`wp-card flex flex-col items-center justify-center min-h-[94px] gap-1.5 ${
                    ap.bgType === "custom-img" ? "active" : ""
                  }`}
                >
                  {ap.bgType === "custom-img" && ap.bgValue ? (
                    <>
                      <div
                        className="wp-thumb"
                        style={{ backgroundImage: `url("${ap.bgValue}")` }}
                      />
                      <span
                        className="text-[12px] font-medium"
                        style={{ color: "var(--rp-text)" }}
                      >
                        已选图片
                      </span>
                    </>
                  ) : (
                    <>
                      <svg
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        style={{ color: "var(--rp-text-secondary)" }}
                      >
                        <rect
                          x="3"
                          y="4"
                          width="14"
                          height="14"
                          rx="2.5"
                          stroke="currentColor"
                          strokeWidth="1.6"
                        />
                        <path
                          d="M5.5 14.5l3.5-3.5 3 3 2-2 2.5 2.5"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M19 14v6M16 17h6"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span
                        className="text-[12px] font-medium"
                        style={{ color: "var(--rp-text-secondary)" }}
                      >
                        自定义图片
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Solid Swatches */}
            <div className="space-y-2.5">
              <div
                className="text-[12.5px] font-semibold"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                纯色背景
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {SOLID_SWATCHES.map((sw) => {
                  const active = ap.bgType === "solid" && ap.bgId === sw.id;
                  return (
                    <button
                      key={sw.id}
                      onClick={() =>
                        updateAp({
                          bgType: "solid",
                          bgId: sw.id,
                          isDark: sw.dark,
                        })
                      }
                      title={`${sw.label} (${sw.color})`}
                      className={`swatch-dot ${active ? "active" : ""}`}
                      style={{ background: sw.color }}
                    >
                      {active && (
                        <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                          <path
                            d="M3.5 8.2 6.6 11.2 12.6 4.8"
                            stroke={sw.dark ? "#FFFFFF" : "#262421"}
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                    </button>
                  );
                })}
                <button
                  onClick={() => colorInputRef.current?.click()}
                  title="自定义纯色"
                  className={`swatch-dot ${
                    ap.bgType === "custom-solid" ? "active" : ""
                  }`}
                  style={{
                    background:
                      "conic-gradient(#f87171,#fbbf24,#34d399,#60a5fa,#a78bfa,#f472b6,#f87171)",
                  }}
                />
                <input
                  ref={colorInputRef}
                  type="color"
                  value={ap.bgType === "custom-solid" ? ap.bgValue : "#E8E4DC"}
                  onChange={(e) =>
                    updateAp({
                      bgType: "custom-solid",
                      bgValue: e.target.value,
                      isDark: isHexDark(e.target.value),
                    })
                  }
                  className="hidden"
                />
              </div>
            </div>

            {/* Background Intensity */}
            <div
              className="rounded-xl border px-4 py-3 flex items-center gap-4"
              style={{
                background: "var(--rp-surface-subtle)",
                borderColor: "var(--rp-border)",
              }}
            >
              <span
                className="text-[12.5px] font-medium shrink-0"
                style={{ color: "var(--rp-text)" }}
              >
                背景强度
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={ap.bgIntensity}
                onChange={(e) =>
                  updateAp({ bgIntensity: Number(e.target.value) })
                }
                className="rp-range flex-1"
              />
              <span
                className="font-mono-ed text-[12.5px] w-10 text-right tabular-nums"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                {ap.bgIntensity}%
              </span>
            </div>
          </div>
        ) : tab === "models" ? (
          <div className="p-5 space-y-4 text-[12.5px]">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold" style={{ color: "var(--rp-text)" }}>
                  对话与归纳模型
                </span>
                <span
                  className="text-[11px] px-1.5 py-0.5 rounded"
                  style={{
                    background: "var(--rp-ok-bg)",
                    color: "var(--rp-ok-fg)",
                  }}
                >
                  API Key 存 macOS Keychain
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <Select
                  value={llm.chatProvider}
                  onChange={(p) => {
                    const defaultUrl =
                      p === "ollama"
                        ? "http://127.0.0.1:11434/v1"
                        : p === "anthropic"
                        ? "https://api.anthropic.com/v1"
                        : "https://api.openai.com/v1";
                    const defaultModel =
                      p === "ollama"
                        ? "qwen2.5:14b"
                        : p === "anthropic"
                        ? "claude-sonnet-4-20250514"
                        : "gpt-4o-mini";
                    setLlm({
                      ...llm,
                      chatProvider: p,
                      chatBaseUrl: defaultUrl,
                      chatModel: defaultModel,
                    });
                  }}
                  options={[
                    { value: "openai", label: "OpenAI 兼容" },
                    { value: "anthropic", label: "Anthropic" },
                    { value: "ollama", label: "Ollama 本地" },
                  ]}
                />
                <input
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  value={llm.chatModel}
                  onChange={(e) => setLlm({ ...llm, chatModel: e.target.value })}
                  placeholder="模型名称"
                  className="col-span-2 h-8 px-2.5 rounded-md border outline-none font-mono-ed text-[12px]"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                    color: "var(--rp-text)",
                  }}
                />
              </div>

              <input
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                value={llm.chatBaseUrl}
                onChange={(e) => setLlm({ ...llm, chatBaseUrl: e.target.value })}
                placeholder="Base URL（兼容 DeepSeek / Gemini / OpenRouter / LM Studio）"
                className="w-full h-8 px-2.5 rounded-md border outline-none font-mono-ed text-[12px]"
                style={{
                  background: "var(--rp-canvas)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />

              {llm.chatProvider !== "ollama" && (
                <input
                  type="password"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  value={chatKeyInput}
                  onChange={(e) => setChatKeyInput(e.target.value)}
                  placeholder={
                    llm.hasChatApiKey
                      ? "已保存到 Keychain（留空保持不变，输入可覆盖）"
                      : "输入 API Key（安全写入 macOS Keychain）"
                  }
                  className="w-full h-8 px-2.5 rounded-md border outline-none font-mono-ed text-[12px]"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                    color: "var(--rp-text)",
                  }}
                />
              )}
            </div>

            <div
              className="pt-3 border-t space-y-2"
              style={{ borderColor: "var(--rp-border)" }}
            >
              <span className="font-semibold" style={{ color: "var(--rp-text)" }}>
                多语言 Embedding 模型（支持中文问英文）
              </span>
              <div className="grid grid-cols-3 gap-2">
                <Select
                  value={llm.embeddingProvider}
                  onChange={(p) =>
                    setLlm({ ...llm, embeddingProvider: p })
                  }
                  options={[
                    { value: "none", label: "仅 FTS5 全文" },
                    { value: "ollama", label: "Ollama 本地" },
                    { value: "openai", label: "OpenAI 兼容" },
                  ]}
                />
                <input
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  value={llm.embeddingModel}
                  onChange={(e) =>
                    setLlm({ ...llm, embeddingModel: e.target.value })
                  }
                  placeholder="bge-m3"
                  className="col-span-2 h-8 px-2.5 rounded-md border outline-none font-mono-ed text-[12px]"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                    color: "var(--rp-text)",
                  }}
                />
              </div>
              {llm.embeddingProvider !== "none" && (
                <input
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  value={llm.embeddingBaseUrl}
                  onChange={(e) =>
                    setLlm({ ...llm, embeddingBaseUrl: e.target.value })
                  }
                  placeholder="Embedding Base URL"
                  className="w-full h-8 px-2.5 rounded-md border outline-none font-mono-ed text-[12px]"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                    color: "var(--rp-text)",
                  }}
                />
              )}
              {llm.embeddingProvider === "openai" && (
                <input
                  type="password"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  autoComplete="off"
                  value={embedKeyInput}
                  onChange={(e) => setEmbedKeyInput(e.target.value)}
                  placeholder={
                    llm.hasEmbeddingApiKey
                      ? "已保存到 Keychain（留空复用或保持）"
                      : "可选：独立 Embedding API Key（留空复用对话 Key）"
                  }
                  className="w-full h-8 px-2.5 rounded-md border outline-none font-mono-ed text-[12px]"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                    color: "var(--rp-text)",
                  }}
                />
              )}
            </div>

            <div className="flex justify-end">
              <button
                disabled={saving}
                onClick={handleSaveModels}
                className="h-8 px-4 rounded-md text-[12.5px] font-medium disabled:opacity-50"
                style={{
                  background: "var(--rp-accent)",
                  color: "var(--rp-accent-fg)",
                }}
              >
                {saving ? "保存中..." : "保存模型配置"}
              </button>
            </div>

            <div
              className="pt-3 border-t flex flex-wrap items-center justify-between gap-2"
              style={{ borderColor: "var(--rp-border)" }}
            >
              <div className="min-w-0">
                <div className="font-semibold" style={{ color: "var(--rp-text)" }}>
                  当前专题本地目录
                </div>
                <div
                  className="font-mono-ed text-[11px] truncate mt-0.5"
                  style={{ color: "var(--rp-text-muted)" }}
                >
                  {activeSpace?.path || settings.dataRoot}
                </div>
              </div>
              <button
                disabled={rebuilding}
                onClick={handleRebuild}
                className="px-3 py-1.5 rounded-md border text-[12px] font-medium disabled:opacity-50"
                style={{
                  borderColor: "var(--rp-border-strong)",
                  color: "var(--rp-text)",
                }}
              >
                {rebuilding ? "重建中..." : "重建 SQLite 索引"}
              </button>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-4 text-[12.5px]">
            {/* Bridge status card */}
            <div
              className="rounded-xl border p-4 space-y-3"
              style={{
                background: "var(--rp-surface-subtle)",
                borderColor: "var(--rp-border)",
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        background: extStatus?.running
                          ? "#2E8A4A"
                          : extStatus?.error
                          ? "#C0392B"
                          : "var(--rp-text-muted)",
                      }}
                    />
                    <span
                      className="text-[13.5px] font-semibold"
                      style={{ color: "var(--rp-text)" }}
                    >
                      Chrome 插件本地桥接
                    </span>
                  </div>
                  <div
                    className="text-[11.5px] font-mono-ed pl-4"
                    style={{ color: "var(--rp-text-secondary)" }}
                  >
                    {extStatus?.running
                      ? `运行中 · http://${extStatus.host}:${extStatus.port}`
                      : extStatus?.error
                      ? extStatus.error
                      : "已停用（仅监听 127.0.0.1 本机回环）"}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={ext.enabled}
                  data-on={ext.enabled ? "true" : "false"}
                  className="rp-switch"
                  disabled={extBusy}
                  onClick={() => {
                    const next = { ...ext, enabled: !ext.enabled };
                    setExt(next);
                    handleApplyExtension(next);
                  }}
                />
              </div>

              <div
                className="pt-2.5 border-t flex items-center justify-between gap-3"
                style={{ borderColor: "var(--rp-border)" }}
              >
                <div>
                  <div className="font-medium" style={{ color: "var(--rp-text)" }}>
                    收录时显示桌面端通知
                  </div>
                  <div
                    className="text-[11px]"
                    style={{ color: "var(--rp-text-muted)" }}
                  >
                    从 Chrome 摘录或保存网页时在主窗口底部提示
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={ext.autoNotify}
                  data-on={ext.autoNotify ? "true" : "false"}
                  className="rp-switch"
                  disabled={extBusy}
                  onClick={() => {
                    const next = { ...ext, autoNotify: !ext.autoNotify };
                    setExt(next);
                    onSaveSettings({ ...settings, extension: next });
                  }}
                />
              </div>

              <div
                className="pt-2.5 border-t flex items-center gap-2.5"
                style={{ borderColor: "var(--rp-border)" }}
              >
                <span
                  className="text-[12px] shrink-0"
                  style={{ color: "var(--rp-text-secondary)" }}
                >
                  监听端口
                </span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={ext.port}
                  onChange={(e) =>
                    setExt({ ...ext, port: Number(e.target.value) || 47832 })
                  }
                  className="w-28 h-8 px-2.5 rounded-md border font-mono-ed text-[12px] outline-none"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                    color: "var(--rp-text)",
                  }}
                />
                <button
                  type="button"
                  disabled={extBusy}
                  onClick={() => handleApplyExtension(ext)}
                  className="h-8 px-3 rounded-md text-[12px] font-medium disabled:opacity-50 cursor-pointer"
                  style={{
                    background: "var(--rp-accent)",
                    color: "var(--rp-accent-fg)",
                  }}
                >
                  应用并重启
                </button>
              </div>
            </div>

            {/* Pairing Token Card */}
            <div
              className="rounded-xl border p-4 space-y-2.5"
              style={{
                background: "var(--rp-surface-subtle)",
                borderColor: "var(--rp-border)",
              }}
            >
              <div className="flex items-center justify-between">
                <span
                  className="font-semibold"
                  style={{ color: "var(--rp-text)" }}
                >
                  配对令牌（Bearer Token）
                </span>
                <span
                  className="text-[10.5px] px-1.5 py-0.5 rounded font-mono-ed"
                  style={{
                    background: "var(--rp-ok-bg)",
                    color: "var(--rp-ok-fg)",
                  }}
                >
                  存 Keychain
                </span>
              </div>
              <div
                className="text-[11.5px]"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                所有业务接口校验此令牌与扩展 Origin，防止任意网页访问你的本地专题数据。
              </div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  type={showToken ? "text" : "password"}
                  value={extToken}
                  placeholder="正在读取令牌..."
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-md border font-mono-ed text-[11.5px] outline-none"
                  style={{
                    background: "var(--rp-canvas)",
                    borderColor: "var(--rp-border)",
                    color: "var(--rp-text)",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="h-8 px-2.5 rounded-md border text-[11.5px] cursor-pointer"
                  style={{
                    borderColor: "var(--rp-border-strong)",
                    color: "var(--rp-text-secondary)",
                    background: "var(--rp-surface)",
                  }}
                >
                  {showToken ? "隐藏" : "显示"}
                </button>
                <button
                  type="button"
                  onClick={handleCopyToken}
                  className="h-8 px-3 rounded-md text-[11.5px] font-medium cursor-pointer"
                  style={{
                    background: "var(--rp-accent)",
                    color: "var(--rp-accent-fg)",
                  }}
                >
                  复制令牌
                </button>
                <button
                  type="button"
                  disabled={extBusy}
                  onClick={handleRegenerateToken}
                  className="h-8 px-2.5 rounded-md border text-[11.5px] disabled:opacity-50 cursor-pointer"
                  style={{
                    borderColor: "var(--rp-border-strong)",
                    color: "var(--rp-text)",
                    background: "var(--rp-surface)",
                  }}
                >
                  重置
                </button>
              </div>
            </div>

            {extFeedback && (
              <div
                className="rounded-lg border px-3 py-2 text-[12px]"
                style={{
                  background:
                    extFeedback.kind === "ok"
                      ? "var(--rp-ok-bg)"
                      : "var(--rp-danger-bg)",
                  borderColor:
                    extFeedback.kind === "ok"
                      ? "var(--rp-ok-border)"
                      : "var(--rp-danger-border)",
                  color:
                    extFeedback.kind === "ok"
                      ? "var(--rp-ok-fg)"
                      : "var(--rp-danger-fg)",
                }}
              >
                {extFeedback.text}
              </div>
            )}

            {/* Install guide */}
            <div
              className="rounded-xl border p-4 space-y-2"
              style={{
                borderColor: "var(--rp-border)",
                background: "var(--rp-canvas)",
              }}
            >
              <div className="font-semibold" style={{ color: "var(--rp-text)" }}>
                加载 Chrome 扩展指引
              </div>
              <ol
                className="list-decimal pl-5 space-y-1 text-[12px]"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                <li>
                  在项目目录构建插件：
                  <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono-ed text-[11px]">
                    cd extension &amp;&amp; pnpm build
                  </code>
                </li>
                <li>
                  打开 Chrome 地址栏访问{" "}
                  <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono-ed text-[11px]">
                    chrome://extensions
                  </code>
                  ，开启右上角「开发者模式」。
                </li>
                <li>
                  点击「加载已解压的扩展程序」，选择仓库中的{" "}
                  <code className="px-1 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono-ed text-[11px]">
                    extension/dist
                  </code>{" "}
                  目录。
                </li>
                <li>
                  打开插件设置页，粘贴上方复制的配对令牌并点击「测试连接」。
                </li>
              </ol>
            </div>
          </div>
        )}
          </section>
        </div>
      </div>
    </div>
  );
};
