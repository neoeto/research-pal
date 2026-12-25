import { useEffect, useState } from "react";
import { api } from "../api";
import type { BackupConfig, BackupRecord, BackupStatus, RestorePreview } from "../types";

const date = (s: string) => new Date(s).toLocaleString();
const size = (n: number) => n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(1)} MiB`;
const field = "w-full rounded-lg border px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-blue-400";
const surface = { background: "var(--rp-surface)", borderColor: "var(--rp-border)", color: "var(--rp-text)" };
const button = "rounded-lg border px-3 py-2 text-[12px] font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-80";

export function BackupSettings() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [config, setConfig] = useState<BackupConfig | null>(null);
  const [webdavPassword, setWebdavPassword] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [remember, setRemember] = useState(true);
  const [allowPlaintext, setAllowPlaintext] = useState(false);
  const [working, setWorking] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [records, setRecords] = useState<BackupRecord[] | null>(null);
  const [restorePassword, setRestorePassword] = useState("");
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [acknowledge, setAcknowledge] = useState(false);
  const [rollbackConfirm, setRollbackConfirm] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const st = await api.getBackupStatus();
        if (active) { setStatus(st); setConfig(prev => prev ?? st.config); }
      } catch (e) { if (active) setFeedback({ error: true, text: String(e) }); }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => { active = false; window.clearInterval(timer); void api.discardRestore().catch(() => {}); };
  }, []);

  const execute = async (fn: () => Promise<void>) => {
    setWorking(true); setFeedback(null);
    try { await fn(); } catch (e) { setFeedback({ error: true, text: String(e) }); }
    finally { setWorking(false); try { setStatus(await api.getBackupStatus()); } catch { /* original error remains visible */ } }
  };
  if (!config || !status) return <div className="p-5 text-[13px]" role="status">{feedback?.text ?? "正在读取备份设置…"}</div>;
  const busy = working || status.busy;
  const dirty = JSON.stringify(config) !== JSON.stringify(status.config) || !!webdavPassword || !!password;
  const update = (p: Partial<BackupConfig>) => setConfig({ ...config, ...p });
  const requireSaved = busy || dirty || !status.config.url;
  const checkEditors = () => {
    if (document.body.dataset.rpEditorOpen === "true") throw new Error("请先保存或退出当前资料、总览的编辑，再进行整库恢复。");
  };
  const save = () => execute(async () => {
    if (!config.folderName.trim()) throw new Error("请输入备份文件夹名称");
    if (password && password !== repeat) throw new Error("两次输入的备份密码不一致");
    const st = await api.saveBackupConfig(config, webdavPassword || null, password || null, remember, config.encrypted || allowPlaintext);
    setStatus(st); setConfig(st.config); setWebdavPassword(""); setPassword(""); setRepeat(""); setRecords(null);
    setFeedback({ error: false, text: "设置已保存。请测试连接后开始备份。" });
  });

  return <div className="px-5 py-5 space-y-5 text-[13px]" style={{ color: "var(--rp-text)" }}>
    <div><h3 className="font-semibold text-[15px]">将资料备份到自己的云端</h3>
      <p className="mt-1 leading-relaxed" style={{ color: "var(--rp-text-secondary)" }}>完整备份全部专题、原始文件、笔记、聊天和普通设置。API Key、登录凭据及扩展令牌始终排除，换机后需重新配置。</p></div>
    <fieldset disabled={busy} className="space-y-3 disabled:opacity-60">
      <label className="block space-y-1"><span>WebDAV 地址 · HTTPS</span><input className={field} style={surface} type="url" placeholder="https://dav.example.com/" value={config.url} onChange={e => update({ url: e.target.value })} autoComplete="off" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1"><span>用户名</span><input className={field} style={surface} value={config.username} onChange={e => update({ username: e.target.value })} autoComplete="off" /></label>
        <label className="block space-y-1"><span>WebDAV 密码</span><input className={field} style={surface} type="password" value={webdavPassword} onChange={e => setWebdavPassword(e.target.value)} placeholder={status.hasWebdavPassword ? "已设置，留空保持" : "输入服务登录密码"} autoComplete="new-password" /></label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1"><span>远端目录</span><input className={field} style={surface} value={config.directory} onChange={e => update({ directory: e.target.value })} /></label>
        <label className="block space-y-1"><span>备份文件夹名称</span><input className={field} style={surface} value={config.folderName} onChange={e => update({ folderName: e.target.value })} placeholder="research-pal-v1" /></label>
      </div>
      <p className="text-[12px] leading-relaxed" style={{ color: "var(--rp-text-muted)" }}>备份位置：<span className="break-all">{[config.directory.replace(/^\/+|\/+$/g, ""), config.folderName].filter(Boolean).join("/")}/</span>。修改文件夹名称会切换备份位置，不会移动或删除原文件夹中的备份。要求有效的 HTTPS 证书。</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={config.encrypted} onChange={e => { update({ encrypted: e.target.checked }); setAllowPlaintext(false); }} />上传前加密备份（推荐）</label>
      {config.encrypted ? <div className="space-y-2">
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1"><span>独立备份密码</span><input className={field} style={surface} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} placeholder={status.hasBackupPassword ? "已设置，留空保持" : "至少 12 个字符"} /></label>
          <label className="block space-y-1"><span>再次输入密码</span><input className={field} style={surface} type="password" autoComplete="new-password" value={repeat} onChange={e => setRepeat(e.target.value)} placeholder="更改密码时填写" /></label>
        </div>
        <p className="text-[12px] leading-relaxed" style={{ color: "var(--rp-text-secondary)" }}>请在应用之外妥善保管密码。遗失后无法找回加密数据；改密码只影响新备份，旧备份仍需原密码。</p>
      </div> : <div className="rounded-lg border border-amber-400 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300">
        <p>加密已关闭，云端服务可以读取所有备份内容。</p><label className="mt-2 flex items-start gap-2"><input className="mt-1" type="checkbox" checked={allowPlaintext} onChange={e => setAllowPlaintext(e.target.checked)} />我了解并接受明文备份的风险</label>
      </div>}
      <label className="flex items-center gap-2"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />通过系统凭据库记住密码</label>
      <p className="text-[12px]" style={{ color: "var(--rp-text-muted)" }}>取消后仅在本次运行中记住，下次启动需重新输入。凭据库不可用时会提示，不写入明文文件。</p>
      <div className="flex items-center justify-between gap-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={config.automatic} onChange={e => update({ automatic: e.target.checked })} />启用自动备份</label>
        <label className="flex items-center gap-2">保留最近<input aria-label="保留备份数量" type="number" min="1" max="1000" className={`${field} !w-20`} style={surface} value={config.retention} onChange={e => update({ retention: Number(e.target.value) })} />份</label>
      </div>
      <p className="text-[12px] leading-relaxed" style={{ color: "var(--rp-text-muted)" }}>应用运行时，有变更每天备份一次；逾期下次启动补做。关闭应用后不在后台运行。每份为完整备份，上传后会下载校验，占用相应流量与暂存空间。</p>
    </fieldset>
    <div className="flex flex-wrap gap-2">
      <button className={button} style={surface} disabled={busy || !config.url || (!config.encrypted && !allowPlaintext)} onClick={() => void save()}>保存设置 / 解锁</button>
      <button className={button} style={surface} disabled={requireSaved || !status.hasWebdavPassword} onClick={() => void execute(async () => { await api.testBackupConnection(); setFeedback({ error: false, text: "连接成功，上传、读取、列举和清理权限均已验证。" }); })}>测试连接</button>
      <button className={`${button} bg-blue-600 text-white border-blue-600`} disabled={requireSaved || !status.hasWebdavPassword || (config.encrypted && !status.hasBackupPassword)} onClick={() => void execute(async () => { setStatus(await api.runBackup()); setFeedback({ error: false, text: "备份已上传并通过读回校验。" }); setRecords(null); })}>立即备份</button>
    </div>
    {dirty && <p className="text-[12px]" style={{ color: "var(--rp-text-secondary)" }}>请先保存设置，再测试连接或备份。</p>}
    <div className="rounded-lg border p-3 space-y-1" style={surface} aria-live="polite">
      <p>{busy ? status.phase === "就绪" ? "正在处理…" : status.phase : "备份状态"}</p>
      <p className="text-[12px]" style={{ color: "var(--rp-text-secondary)" }}>最近成功：{status.lastSuccess ? date(status.lastSuccess) : "尚未备份"}</p>
      {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-red-600" : "text-green-700 dark:text-green-400"}>{feedback.text}</p>}
      {status.error && !feedback?.error && <p role="alert" className="text-red-600">{status.error}</p>}
      {status.warning && <p className="text-amber-700 dark:text-amber-300">{status.warning}</p>}
    </div>
    <div className="border-t pt-4 space-y-3" style={{ borderColor: "var(--rp-border)" }}>
      <div className="flex items-center justify-between"><h3 className="font-semibold">历史备份与整库恢复</h3><button className={button} style={surface} disabled={requireSaved || !status.hasWebdavPassword} onClick={() => void execute(async () => { setRecords(await api.listBackups()); })}>刷新列表</button></div>
      <p className="text-[12px] leading-relaxed" style={{ color: "var(--rp-text-secondary)" }}>备份仅包含已保存内容，浏览器扩展中尚未提交的离线队列不包含在内。恢复前请保存主窗口和速丢框中的内容。恢复将替换全部专题，并保留恢复前副本。</p>
      <label className="block space-y-1"><span>恢复密码（仅此次使用）</span><input className={field} style={surface} type="password" autoComplete="off" value={restorePassword} onChange={e => setRestorePassword(e.target.value)} placeholder="旧备份可输入原密码；留空尝试当前密码" disabled={busy} /></label>
      {records?.length === 0 && <p className="text-[12px] py-3" style={{ color: "var(--rp-text-muted)" }}>此目录中还没有已完成的备份。</p>}
      {records?.map(record => <div className="flex items-center justify-between gap-3 rounded-lg border p-3" style={surface} key={record.id}>
        <div><p>{date(record.createdAt)}</p><p className="mt-1 text-[12px]" style={{ color: "var(--rp-text-muted)" }}>{size(record.size)} · {record.encrypted ? "已加密" : "未加密"}</p></div>
        <button className={button} style={surface} disabled={requireSaved} onClick={() => void execute(async () => { checkEditors(); setPreview(null); setAcknowledge(false); try { setPreview(await api.prepareRestore(record.id, restorePassword || null)); } finally { setRestorePassword(""); } })}>下载并验证</button>
      </div>)}
      {preview && <div className="rounded-lg border border-amber-400 p-4 space-y-3" role="region" aria-label="确认整库恢复">
        <p className="font-semibold">备份验证通过 · {preview.spaceCount} 个专题</p><p>{date(preview.createdAt)} · {size(preview.size)} · {preview.encrypted ? "已加密" : "未加密"}</p>
        <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={acknowledge} onChange={e => setAcknowledge(e.target.checked)} disabled={busy} />我已保存所有窗口中的编辑内容，同意用此备份替换整个资料库。</label>
        <div className="flex gap-2"><button className={`${button} text-red-600 border-red-400`} disabled={busy || !acknowledge} onClick={() => void execute(async () => { checkEditors(); await api.confirmRestore(preview.token); setPreview(null); window.location.reload(); })}>确认替换并保留本地副本</button><button className={button} style={surface} disabled={busy} onClick={() => void execute(async () => { await api.discardRestore(); setPreview(null); })}>取消</button></div>
      </div>}
      {status.rollbackAvailable && <div className="pt-2 space-y-2">
        <button className={button} style={surface} disabled={busy} onClick={() => setRollbackConfirm(v => !v)}>回退到最近一次恢复前</button>
        {rollbackConfirm && <div className="rounded-lg border border-amber-400 p-3 space-y-2"><p>这会将整个资料库回退到恢复前，同时保留当前资料库副本。请先保存所有窗口中的编辑。</p><button className={`${button} text-red-600 border-red-400`} disabled={busy} onClick={() => void execute(async () => { checkEditors(); await api.rollbackRestore(); window.location.reload(); })}>确认回退</button></div>}
      </div>}
    </div>
  </div>;
}
