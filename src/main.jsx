import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  BookmarkX,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  ExternalLink,
  FlaskConical,
  FolderOpen,
  HeartOff,
  History,
  Heart,
  Keyboard,
  Library,
  Loader2,
  LogIn,
  LogOut,
  MessageCircle,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  UserCircle,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import "./styles.css";
import wechatQr from "./assets/wechat-qr.png";

const BROWSER_SETTINGS_KEY = "douyin-lite-browser-settings";
const DEFAULT_SETTINGS = {
  path: "downloads",
  thread: 5,
  rate_limit: 2,
  retry_times: 3,
  video: true,
  cover: true,
  music: true,
  video_quality: "highest",
  mode: ["post"],
  number: { post: 0, like: 0, allmix: 0, mix: 0, music: 0 },
  increase: { post: false, like: false, allmix: false, mix: false, music: false },
  proxy: "",
  cookies: {},
  tikhub: { api_key: "" },
  live_max_duration_seconds: 0,
  live_idle_timeout_seconds: 30,
  live_max_concurrent_recordings: 2,
  live_mp4_mode: "fast",
  live_mp4_output: "full",
  search_provider: "local",
};

if (!window.desktop) {
  window.desktop = {
    async backendInfo() {
      return { baseUrl: "http://127.0.0.1:8765" };
    },
    async readSettings() {
      try {
        return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(BROWSER_SETTINGS_KEY) || "{}")) };
      } catch {
        return DEFAULT_SETTINGS;
      }
    },
    async writeSettings(settings) {
      localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(settings || {}));
      return { ...DEFAULT_SETTINGS, ...(settings || {}) };
    },
    async chooseDirectory() {
      return null;
    },
    async openTextFile() {
      return { canceled: true };
    },
    async saveTextFile(options = {}) {
      const blob = new Blob([String(options.content || "")], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = String(options.defaultPath || "export.json");
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      return { canceled: false, path: link.download };
    },
    async exportLogs() {
      return { canceled: true };
    },
    async openPath() {
      return false;
    },
    async openExternal(url) {
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      return true;
    },
    async openLivePreview(url) {
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      return true;
    },
    async resolveLiveAuthorProfile() {
      return { ok: false, error: "browser-preview" };
    },
    async startAutoUnlike() {
      return { ok: false, error: "请在桌面程序中使用实验室功能。" };
    },
    async stopAutoUnlike() {
      return { ok: true, running: false };
    },
    async startAutoUnfavorite() {
      return { ok: false, error: "请在桌面程序中使用实验室功能。" };
    },
    async stopAutoUnfavorite() {
      return { ok: true, running: false };
    },
    async log() {
      return { ok: true };
    },
    async openLogin() {
      throw new Error("请在桌面程序中登录账号。");
    },
    async clearLogin() {
      return true;
    },
    onBackendLog() {
      return () => {};
    },
    onBackendStopped() {
      return () => {};
    },
    onAutoUnlikeProgress() {
      return () => {};
    },
    onAutoUnfavoriteProgress() {
      return () => {};
    },
  };
}

function reportLog(level, message, meta) {
  try {
    Promise.resolve(window.desktop?.log?.(level, message, meta)).catch(() => {});
  } catch {
    // Renderer logging must never affect user workflows.
  }
}

function errorMeta(error) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }
  return { message: String(error) };
}

window.addEventListener("error", (event) => {
  reportLog("error", "uncaught renderer error", {
    error: {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      stack: event.error?.stack,
    },
  });
});

window.addEventListener("unhandledrejection", (event) => {
  reportLog("error", "unhandled renderer rejection", { error: errorMeta(event.reason) });
});

const TABS = [
  { id: "me", label: "我的主页", icon: UserCircle },
  { id: "live", label: "直播录制", icon: Radio },
  { id: "download", label: "下载", icon: Download },
  { id: "search", label: "搜索", icon: Search },
  { id: "history", label: "任务", icon: History },
  { id: "library", label: "作品库", icon: Library },
  { id: "settings", label: "设置", icon: Settings },
  { id: "lab", label: "实验室", icon: FlaskConical },
];

function statusText(status) {
  return {
    pending: "等待中",
    running: "下载中",
    canceling: "正在停止",
    success: "完成",
    failed: "失败",
    canceled: "已停止",
    retried: "已重新提交",
  }[status] || status || "未知";
}

function statusIcon(status) {
  if (status === "success") return <CheckCircle2 size={16} />;
  if (status === "failed") return <XCircle size={16} />;
  if (status === "retried") return <RefreshCw size={16} />;
  if (status === "running" || status === "canceling") {
    return <Loader2 size={16} className="spin" />;
  }
  return <Activity size={16} />;
}

async function api(path, options = {}) {
  const start = performance.now();
  const method = options.method || "GET";
  const info = await window.desktop.backendInfo();
  let failureLogged = false;
  try {
    const response = await fetch(`${info.baseUrl}${path}`, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const duration = Math.round(performance.now() - start);
    if (!response.ok) {
      const text = await response.text();
      reportLog("error", "api request failed", {
        method,
        path,
        status: response.status,
        duration_ms: duration,
        response: text.slice(0, 1000),
      });
      failureLogged = true;
      try {
        const payload = JSON.parse(text);
        throw new Error(payload.detail || text);
      } catch (error) {
        if (error instanceof SyntaxError) throw new Error(text);
        throw error;
      }
    }
    if (duration > 1000) {
      reportLog("warn", "slow api request", { method, path, status: response.status, duration_ms: duration });
    }
    return response.json();
  } catch (error) {
    if (!failureLogged) {
      reportLog("error", "api request threw", {
        method,
        path,
        duration_ms: Math.round(performance.now() - start),
        error: errorMeta(error),
      });
    }
    throw error;
  }
}

function splitLinks(text) {
  const matches =
    text.match(
      /(?:https?:\/\/)?(?:[\w.-]+\.)?(?:douyin|iesdouyin)\.com\/[^\s"'<>，。！？；、）)]+/gi,
    ) || [];
  const cleaned = matches.map((item) => {
    const trimmed = item.replace(/[，。！？；、）).]+$/g, "");
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  });
  return Array.from(new Set(cleaned));
}

function usePolling(active, callback, delay) {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);
  useEffect(() => {
    if (!active) return undefined;
    const tick = () => saved.current();
    tick();
    const id = window.setInterval(tick, delay);
    return () => window.clearInterval(id);
  }, [active, delay]);
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function Sidebar({ tab, setTab }) {
  const [showReward, setShowReward] = useState(false);
  const [wechatCopied, setWechatCopied] = useState(false);

  async function copyWechat() {
    const value = "mage263";
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const input = document.createElement("textarea");
      input.value = value;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }
    setWechatCopied(true);
    window.setTimeout(() => setWechatCopied(false), 1400);
  }

  return (
    <>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">马</div>
          <div className="brand-copy">
            <div className="brand-title">马鸽工具箱</div>
            <button className="brand-subtitle brand-reward" type="button" onClick={() => setShowReward(true)}>
              打赏作者
            </button>
          </div>
        </div>

        <nav className="nav">
          {TABS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${tab === item.id ? "active" : ""}`}
                onClick={() => setTab(item.id)}
                type="button"
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

      </aside>

      {showReward ? (
        <div className="reward-popover-backdrop" onClick={() => setShowReward(false)}>
          <section className="reward-popover" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <button
              className="reward-close"
              type="button"
              title="关闭"
              aria-label="关闭打赏弹窗"
              onClick={() => setShowReward(false)}
            >
              <X size={16} />
            </button>
            <div className="reward-popover-header">
              <Heart size={18} />
              <span>请我喝杯奶茶吧~</span>
            </div>
            <div className="reward-wechat">
              <span>微信号：mage263</span>
              <button className="reward-copy" type="button" onClick={copyWechat}>
                <Copy size={13} />
                {wechatCopied ? "已复制" : "复制"}
              </button>
            </div>
            <img className="reward-qr" src={wechatQr} alt="微信付款二维码" />
          </section>
        </div>
      ) : null}
    </>
  );
}

function DownloadPanel({ jobs, refreshJobs, setTab, settings }) {
  const [input, setInput] = useState("");
  const [downloadMode, setDownloadMode] = useState("auto");
  const [downloadLimit, setDownloadLimit] = useState(20);
  const [incremental, setIncremental] = useState(true);
  const [quality, setQuality] = useState(settings.video_quality || "highest");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const links = useMemo(() => splitLinks(input), [input]);

  useEffect(() => {
    setQuality(settings.video_quality || "highest");
  }, [settings.video_quality]);

  async function paste() {
    const text = await navigator.clipboard.readText();
    setInput((prev) => (prev ? `${prev}\n${text}` : text));
  }

  async function submit() {
    if (links.length === 0) {
      setMessage("没有找到链接");
      return;
    }
    setSubmitting(true);
    setMessage("");
    try {
      for (const url of links) {
        await api("/api/v1/download", {
          method: "POST",
          body: JSON.stringify({
            url,
            mode: downloadMode,
            limit: Number(downloadLimit || 0),
            incremental,
            quality,
          }),
        });
      }
      setMessage(`已提交 ${links.length} 个任务`);
      setInput("");
      await refreshJobs();
      setTab("history");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmitting(false);
    }
  }

  const running = jobs.filter(
    (job) => job.status === "running" || job.status === "pending" || job.status === "canceling",
  ).length;
  const done = jobs.filter((job) => job.status === "success").length;
  const modeLabel = {
    auto: "自动识别",
    post: "主页作品",
    mix: "合集作品",
    music: "音乐作品",
  }[downloadMode];

  return (
    <section className="panel download-grid">
      <div className="download-main">
        <div className="download-options">
          <label>
            下载类型
            <select value={downloadMode} onChange={(event) => setDownloadMode(event.target.value)}>
              <option value="auto">自动识别</option>
              <option value="post">主页作品</option>
              <option value="mix">合集作品</option>
              <option value="music">音乐作品</option>
            </select>
          </label>
          <label>
            数量上限
            <select
              value={downloadLimit}
              onChange={(event) => setDownloadLimit(Number(event.target.value))}
            >
              <option value={10}>10 条</option>
              <option value={20}>20 条</option>
              <option value={50}>50 条</option>
              <option value={100}>100 条</option>
              <option value={0}>不限</option>
            </select>
          </label>
          <label>
            视频质量
            <select value={quality} onChange={(event) => setQuality(event.target.value)}>
              <option value="highest">最高画质</option>
              <option value="1080p">1080P</option>
              <option value="720p">720P</option>
              <option value="540p">540P</option>
            </select>
          </label>
          <label className="check download-incremental">
            <input
              type="checkbox"
              checked={incremental}
              onChange={(event) => setIncremental(event.target.checked)}
            />
            跳过已下载
          </label>
        </div>
        <div className="download-summary">
          {`${modeLabel} · ${Number(downloadLimit || 0) > 0 ? `最多 ${downloadLimit} 条` : "数量不限"} · ${qualityText(quality)}`}
        </div>
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="粘贴视频、图文、合集、主页或短链接。多个链接可换行。"
          spellCheck={false}
        />
        <div className="actions">
          <button className="button ghost" type="button" onClick={paste}>
            <ClipboardPaste size={17} />
            粘贴
          </button>
          <button className="button primary" type="button" onClick={submit} disabled={submitting}>
            {submitting ? <Loader2 size={17} className="spin" /> : <Play size={17} />}
            开始下载
          </button>
        </div>
        {message && <div className="notice">{message}</div>}
      </div>

      <div className="side-stack">
        <div className="metric-card">
          <span>识别到链接</span>
          <strong>{links.length}</strong>
        </div>
        <div className="metric-card">
          <span>进行中</span>
          <strong>{running}</strong>
        </div>
        <div className="metric-card">
          <span>已完成</span>
          <strong>{done}</strong>
        </div>
      </div>
    </section>
  );
}

function liveMonitorStatusText(status) {
  return {
    waiting: "等待检查",
    offline: "未开播",
    live: "已开播",
    recording: "录制中",
    error: "检查失败",
    paused: "已暂停",
  }[status] || "等待检查";
}

function isSkippedLiveJob(job) {
  return (
    job?.options?.mode === "live" &&
    Number(job?.success || 0) === 0 &&
    Number(job?.failed || 0) === 0 &&
    Number(job?.skipped || 0) > 0
  );
}

function liveJobStatusText(jobOrStatus) {
  if (typeof jobOrStatus === "object" && isSkippedLiveJob(jobOrStatus)) return "已跳过";
  if (
    typeof jobOrStatus === "object" &&
    jobOrStatus?.status === "success" &&
    jobOrStatus?.progress?.step === "直播已结束"
  ) {
    return "直播已结束";
  }
  const status = typeof jobOrStatus === "object" ? jobOrStatus?.status : jobOrStatus;
  return {
    pending: "等待录制",
    running: "录制中",
    canceling: "正在停止",
    success: "录制完成",
    failed: "录制失败",
    canceled: "已停止",
  }[status] || statusText(status);
}

function formatElapsed(value, now = Date.now()) {
  if (!value) return "刚刚开始";
  const startedAt = new Date(value).getTime();
  if (Number.isNaN(startedAt)) return "刚刚开始";
  const totalSeconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function extractRoomId(url = "") {
  const match = String(url).match(/(?:live\.douyin\.com\/|webcast\/reflow\/)(\d+)/i);
  return match?.[1] || "";
}

function profileUrlFromLiveShareUrl(url = "") {
  try {
    const parsed = new URL(String(url));
    const secUserId = parsed.searchParams.get("sec_user_id");
    if (secUserId) return `https://www.douyin.com/user/${secUserId}`;

    const extraParams = parsed.searchParams.get("extra_params");
    if (extraParams) {
      const extra = JSON.parse(extraParams);
      const common = extra?.live_common_share_params ? JSON.parse(extra.live_common_share_params) : null;
      const relationUserId = common?.sec_relation_user_id;
      if (relationUserId) return `https://www.douyin.com/user/${relationUserId}`;
    }
  } catch {
    return "";
  }
  return "";
}

function parseLiveDetail(detail = "") {
  const text = String(detail || "");
  const leadingText = text.split(" · ")[0] || "";
  const filename = /\.[a-z0-9]+$/i.test(leadingText) ? leadingText : "";
  const segmentMatch = leadingText.match(/_(\d{3})(?:\.[a-z0-9]+)?$/i) || text.match(/第\s*(\d+)\s*段/);
  return {
    filename,
    segment: segmentMatch ? `第 ${Number(segmentMatch[1])} 段` : "",
  };
}

function inferLiveAuthorFromFilename(filename = "", roomId = "") {
  const name = String(filename)
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/_\d{3}$/i, "")
    .replace(roomId ? new RegExp(`_${roomId}$`) : /$/, "")
    .replace(/^\d{4}-\d{2}-\d{2}_\d{4}_/, "")
    .trim();
  return name || "";
}

function LivePanel({ jobs, refreshJobs, setTab, settings }) {
  const [input, setInput] = useState("");
  const [identified, setIdentified] = useState(null);
  const [monitors, setMonitors] = useState([]);
  const [intervalSeconds, setIntervalSeconds] = useState(60);
  const [loading, setLoading] = useState("");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [monitoringJobId, setMonitoringJobId] = useState("");
  const [monitoredJobIds, setMonitoredJobIds] = useState(() => new Set());
  const liveJobs = jobs.filter((job) => job.options?.mode === "live");
  const activeJobs = liveJobs.filter((job) =>
    ["pending", "running", "canceling"].includes(job.status),
  );

  async function refreshMonitors() {
    try {
      const data = await api("/api/v1/live-monitors");
      setMonitors(data.monitors || []);
    } catch {
      // backend may still be starting
    }
  }

  usePolling(true, refreshMonitors, 5000);

  useEffect(() => {
    if (activeJobs.length === 0) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeJobs.length]);

  useEffect(() => {
    const value = input.trim();
    setIdentified(null);
    if (!value) {
      setLoading("");
      return undefined;
    }
    let canceled = false;
    const timer = window.setTimeout(async () => {
      setLoading("identify");
      try {
        const result = await api("/api/v1/live/identify", {
          method: "POST",
          body: JSON.stringify({ value }),
        });
        if (!canceled) setIdentified(result);
      } catch (error) {
        if (!canceled) setMessage(error instanceof Error ? error.message : String(error));
      } finally {
        if (!canceled) setLoading("");
      }
    }, 500);
    return () => {
      canceled = true;
      window.clearTimeout(timer);
    };
  }, [input]);

  async function paste() {
    setInput(await navigator.clipboard.readText());
  }

  async function submitIdentified() {
    if (!identified) {
      setMessage("请先输入并识别直播间或主播主页");
      return;
    }
    setLoading("submit");
    setMessage("");
    try {
      if (identified.action === "record") {
        await api("/api/v1/download", {
          method: "POST",
          body: JSON.stringify({
            url: identified.resolved_url,
            mode: "live",
            live_max_duration_seconds: Number(settings.live_max_duration_seconds || 0),
            live_idle_timeout_seconds: Number(settings.live_idle_timeout_seconds || 30),
            live_mp4_mode: settings.live_mp4_mode || "fast",
            live_mp4_output: settings.live_mp4_output || "full",
          }),
        });
        setMessage("直播录制已启动");
        await refreshJobs();
      } else {
        await api("/api/v1/live-monitors", {
          method: "POST",
          body: JSON.stringify({
            profile_url: identified.resolved_url,
            interval_seconds: Number(intervalSeconds),
            live_max_duration_seconds: Number(settings.live_max_duration_seconds || 0),
            live_idle_timeout_seconds: Number(settings.live_idle_timeout_seconds || 30),
            live_mp4_mode: settings.live_mp4_mode || "fast",
            live_mp4_output: settings.live_mp4_output || "full",
          }),
        });
        setMessage("主播已加入长期监控");
        await refreshMonitors();
      }
      setInput("");
      setIdentified(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function checkNow(monitorId) {
    setLoading(`check:${monitorId}`);
    try {
      await api(`/api/v1/live-monitors/${monitorId}/check`, { method: "POST" });
      await Promise.all([refreshMonitors(), refreshJobs()]);
    } finally {
      setLoading("");
    }
  }

  async function toggle(monitor) {
    setLoading(`toggle:${monitor.monitor_id}`);
    try {
      await api(`/api/v1/live-monitors/${monitor.monitor_id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !monitor.enabled }),
      });
      await refreshMonitors();
    } finally {
      setLoading("");
    }
  }

  async function remove(monitorId) {
    setLoading(`remove:${monitorId}`);
    try {
      await api(`/api/v1/live-monitors/${monitorId}`, { method: "DELETE" });
      await refreshMonitors();
    } finally {
      setLoading("");
    }
  }

  async function stop(jobId) {
    await api(`/api/v1/jobs/${jobId}/cancel`, { method: "POST" });
    await refreshJobs();
  }

  async function addMonitorFromJob(job) {
    if (!job?.url || monitoringJobId) return;
    setMonitoringJobId(job.job_id);
    setMessage("正在识别主播主页并添加监控...");
    try {
      const profileUrlFromShare = profileUrlFromLiveShareUrl(job.url);
      const monitorPayload = (profileUrl) => ({
        profile_url: profileUrl,
        interval_seconds: Number(intervalSeconds),
        live_max_duration_seconds: Number(settings.live_max_duration_seconds || 0),
        live_idle_timeout_seconds: Number(settings.live_idle_timeout_seconds || 30),
        live_mp4_mode: settings.live_mp4_mode || "fast",
        live_mp4_output: settings.live_mp4_output || "full",
      });
      try {
        await api("/api/v1/live-monitors", {
          method: "POST",
          body: JSON.stringify(monitorPayload(profileUrlFromShare || job.url)),
        });
      } catch (error) {
        if (profileUrlFromShare) throw error;
        const resolver = window.desktop.resolveLiveAuthorProfile;
        if (typeof resolver !== "function") throw error;
        setMessage("正在读取直播间主页...");
        const resolved = await resolver(job.url);
        if (!resolved?.ok || !resolved.profileUrl) throw error;
        await api("/api/v1/live-monitors", {
          method: "POST",
          body: JSON.stringify(monitorPayload(resolved.profileUrl)),
        });
      }
      setMonitoredJobIds((previous) => new Set(previous).add(job.job_id));
      setMessage("主播已加入长期监控");
      await refreshMonitors();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (text.includes("已经在监控列表")) {
        setMonitoredJobIds((previous) => new Set(previous).add(job.job_id));
      }
      setMessage(text.includes("已经在监控列表") ? "该主播已经在监控列表中" : text);
      await refreshMonitors();
    } finally {
      setMonitoringJobId("");
    }
  }

  return (
    <section className="panel live-page">
      <div className="panel-header">
        <div>
          <h2>直播录制</h2>
        </div>
        <button className="button ghost" type="button" onClick={() => setTab("history")}>
          <History size={16} />
          全部任务
        </button>
      </div>

      <div className="live-record-form">
        <textarea
          className="live-url-input"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setMessage("");
          }}
          placeholder="粘贴直播间、主播主页、短链接或整段分享文案"
          spellCheck={false}
        />
        <div className={`live-identify-result ${identified ? identified.kind : ""}`}>
          {loading === "identify" && (
            <>
              <Loader2 size={16} className="spin" />
              正在识别链接
            </>
          )}
          {!loading && !identified && !input.trim() && "等待粘贴链接"}
          {!loading && identified?.action === "record" && (
            <>
              <Radio size={16} />
              已识别直播间，将立即开始录制
            </>
          )}
          {!loading && identified?.action === "monitor" && (
            <>
              <UserCircle size={16} />
              已识别主播主页，将持续监控开播
            </>
          )}
        </div>
        {identified?.nickname && (
          <div className="identified-account">
            {identified.avatar ? <img src={identified.avatar} alt="" /> : <UserCircle size={24} />}
            <strong>{identified.nickname}</strong>
          </div>
        )}
        {identified?.action === "monitor" && (
          <label className="live-interval">
            检查间隔
            <select
              value={intervalSeconds}
              onChange={(event) => setIntervalSeconds(Number(event.target.value))}
            >
              <option value={30}>30 秒</option>
              <option value={60}>60 秒</option>
              <option value={120}>2 分钟</option>
              <option value={300}>5 分钟</option>
            </select>
          </label>
        )}
        <div className="actions">
          <button className="button ghost" type="button" onClick={paste}>
            <ClipboardPaste size={17} />
            粘贴
          </button>
          <button
            className="button primary"
            type="button"
            onClick={submitIdentified}
            disabled={!identified || loading === "submit"}
          >
            {loading === "submit" ? (
              <Loader2 size={17} className="spin" />
            ) : identified?.action === "monitor" ? (
              <Plus size={17} />
            ) : (
              <Radio size={17} />
            )}
            {!identified
              ? "等待识别"
              : identified.action === "monitor"
                ? "添加监控"
                : "开始录制"}
          </button>
        </div>
      </div>
      {message && <div className="notice compact">{message}</div>}

      <div className="live-section-header">
        <strong>正在录制</strong>
        <span>{activeJobs.length} 个任务</span>
      </div>
      <div className="table live-job-list">
        {activeJobs.length === 0 && <div className="empty-state">当前没有正在录制的直播</div>}
        {activeJobs.map((job) => {
          const detail = job.progress?.detail || "";
          const roomId = extractRoomId(job.url);
          const parsedDetail = parseLiveDetail(detail || job.progress?.step);
          const monitor = monitors.find((item) => {
            if (item.current_live_url === job.url) return true;
            const monitorRoomId = extractRoomId(item.current_live_url);
            return roomId && monitorRoomId && monitorRoomId === roomId;
          });
          const monitorAdded = Boolean(monitor) || monitoredJobIds.has(job.job_id);
          const addingMonitor = monitoringJobId === job.job_id;
          const title =
            job.progress?.author ||
            monitor?.nickname ||
            inferLiveAuthorFromFilename(parsedDetail.filename, roomId) ||
            (roomId ? `直播间 ${roomId}` : "直播");
          const elapsed = formatElapsed(job.started_at || job.created_at, now);
          const meta = [
            `已录制 ${elapsed}`,
            parsedDetail.segment,
            "30 分钟 / 2 GB 自动分段",
          ].filter(Boolean);
          return (
            <div className="live-job-row" key={job.job_id}>
              <div className={`status ${job.status}`}>
                {statusIcon(job.status)}
                <span>{liveJobStatusText(job)}</span>
              </div>
              <div className="live-job-main">
                <div className="live-job-title">
                  <strong>{title}</strong>
                  <span>{meta.join(" · ")}</span>
                </div>
                <span>{job.url}</span>
                <small>
                  {parsedDetail.filename
                    ? `保存为：${parsedDetail.filename}`
                    : job.progress?.step || "正在准备录制"}
                </small>
              </div>
              <div className="live-job-actions">
                <button
                  className={`button ghost compact live-monitor-button ${monitorAdded ? "is-added" : ""}`}
                  type="button"
                  title={monitorAdded ? "该直播间已在监控中" : "添加到直播监控"}
                  onClick={() => addMonitorFromJob(job)}
                  disabled={monitorAdded || addingMonitor}
                >
                  {addingMonitor ? <Loader2 size={14} className="spin" /> : monitorAdded ? <CheckCircle2 size={14} /> : <UserPlus size={14} />}
                  {monitorAdded ? "已监控" : addingMonitor ? "添加中" : "添加监控"}
                </button>
                <div className="live-job-icon-group">
                  <button
                    className="icon-button preview"
                    type="button"
                    title="在浏览器中预览直播"
                    aria-label={`在浏览器中预览 ${title} 的直播`}
                    onClick={() => window.desktop.openLivePreview(job.url)}
                  >
                    <Eye size={16} />
                  </button>
                  <button
                    className="icon-button danger"
                    type="button"
                    title="停止录制"
                    onClick={() => stop(job.job_id)}
                    disabled={job.status === "canceling"}
                  >
                    {job.status === "canceling" ? <Loader2 size={16} className="spin" /> : <Square size={16} />}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="live-section-header">
        <strong>监控账号</strong>
        <div className="section-actions">
          <span>{monitors.length} 个账号</span>
          <button className="icon-button" type="button" title="刷新监控状态" onClick={refreshMonitors}>
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      <div className="monitor-list">
        {monitors.length === 0 && <div className="empty-state">还没有直播监控账号</div>}
        {monitors.map((monitor) => {
          const checking = loading === `check:${monitor.monitor_id}`;
          const status = monitor.enabled ? monitor.status : "paused";
          const monitorMeta = [
            monitor.last_checked_at
              ? `最近检查 ${formatHistoryTime(monitor.last_checked_at)}`
              : "尚未检查",
            monitor.current_live_url ? `直播间 ${extractRoomId(monitor.current_live_url) || monitor.current_live_url}` : "",
            monitor.interval_seconds ? `每 ${monitor.interval_seconds} 秒检查` : "",
          ].filter(Boolean);
          return (
            <article className="monitor-row" key={monitor.monitor_id}>
              <div className="monitor-avatar">
                {monitor.avatar ? <img src={monitor.avatar} alt="" /> : <UserCircle size={28} />}
                <span className={`live-dot ${status}`} />
              </div>
              <div className="monitor-main">
                <div className="monitor-title">
                  <strong>{monitor.nickname || "未命名账号"}</strong>
                  <span className={`monitor-status ${status}`}>
                    {liveMonitorStatusText(status)}
                  </span>
                </div>
                <span>{monitor.profile_url}</span>
                <small>
                  {monitorMeta.join(" · ")}
                  {monitor.last_error ? ` · ${monitor.last_error}` : ""}
                </small>
              </div>
              <div className="monitor-actions">
                <button
                  className="icon-button"
                  type="button"
                  title="立即检查"
                  onClick={() => checkNow(monitor.monitor_id)}
                  disabled={checking || !monitor.enabled}
                >
                  <RefreshCw size={16} className={checking ? "spin" : ""} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  title={monitor.enabled ? "暂停监控" : "启用监控"}
                  onClick={() => toggle(monitor)}
                >
                  {monitor.enabled ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <button
                  className="icon-button danger"
                  type="button"
                  title="移除监控"
                  onClick={() => remove(monitor.monitor_id)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function formatCount(value) {
  const number = Number(value || 0);
  if (number >= 10000) return `${(number / 10000).toFixed(number >= 100000 ? 0 : 1)}万`;
  return String(number);
}

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatPublishTime(timestamp) {
  if (!timestamp) return "";
  return new Date(Number(timestamp) * 1000).toLocaleDateString("zh-CN");
}

const SEARCH_HISTORY_KEY = "douyin-lite-search-history-v1";
const SEARCH_HISTORY_LIMIT = 20;

function loadSearchHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function formatHistoryTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatLibraryTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTaskTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff >= 0 && diff < 60 * 1000) return "刚刚";
  if (diff >= 0 && diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  const sameDay = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `今天 ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${time}`;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function mediaTypeText(type) {
  return {
    video: "视频",
    gallery: "图文",
    music: "音乐",
    live: "直播",
  }[type] || type || "作品";
}

function downloadModeText(mode) {
  return {
    auto: "自动识别",
    post: "主页作品",
    like: "喜欢作品",
    mix: "合集作品",
    music: "音乐作品",
    live: "直播录制",
    collect: "收藏作品",
    collectmix: "收藏合集",
  }[mode] || "自动识别";
}

function jobOptionsText(options = {}) {
  if (options.mode === "live") {
    const maxDuration = Number(options.live_max_duration_seconds || 0);
    const idleTimeout = Number(options.live_idle_timeout_seconds || 30);
    const mp4Mode = options.live_mp4_mode === "compatible" ? "兼容 MP4" : "快速 MP4";
    const mp4Output = options.live_mp4_output === "segments" ? "每段 MP4" : "完整 MP4";
    return [
      downloadModeText(options.mode),
      maxDuration > 0 ? `最多 ${Math.round(maxDuration / 60)} 分钟` : "直到主播下播",
      "30 分钟 / 2 GB 自动分段",
      mp4Mode,
      mp4Output,
      `空闲 ${idleTimeout} 秒停止`,
    ].join(" · ");
  }
  return [
    downloadModeText(options.mode),
    Number(options.limit || 0) > 0 ? `最多 ${options.limit} 条` : "数量不限",
    qualityText(options.quality),
    options.incremental ? "跳过已下载" : "",
  ].filter(Boolean).join(" · ");
}

function qualityText(quality) {
  return {
    highest: "最高画质",
    "1080p": "1080P",
    "720p": "720P",
    "540p": "540P",
  }[quality] || "最高画质";
}

function jobTitle(job, progress) {
  if (job.options?.mode === "live") return `${progress.author || "直播"}录制任务`;
  const mode = downloadModeText(job.options?.mode);
  if (progress.author) return `${progress.author} · ${mode}`;
  return `${mode}任务`;
}

function AbilityBadge({ ability }) {
  if (!ability) return null;
  return (
    <div className={`ability-badge ${ability.ok ? "ok" : "bad"}`}>
      <strong>{ability.label}</strong>
      <span>{ability.ok ? "可用" : "受限"}</span>
      <small>{ability.description}</small>
      {!ability.ok && ability.missing?.length > 0 && (
        <em>缺少：{ability.missing.join("、")}</em>
      )}
    </div>
  );
}

function SearchPanel({ refreshJobs, setTab, settings }) {
  const [keyword, setKeyword] = useState("");
  const [sortType, setSortType] = useState(0);
  const [publishTime, setPublishTime] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [items, setItems] = useState([]);
  const [nextOffset, setNextOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [searching, setSearching] = useState(false);
  const [downloading, setDownloading] = useState(() => new Set());
  const [message, setMessage] = useState("");
  const [searchHistory, setSearchHistory] = useState(loadSearchHistory);
  const [activeHistoryId, setActiveHistoryId] = useState("");
  const provider = settings?.search_provider === "tikhub" ? "tikhub" : "local";
  const tikhubApiKey = settings?.tikhub?.api_key || "";

  function updateSearchHistory(updater) {
    setSearchHistory((previous) => {
      const next = updater(previous).slice(0, SEARCH_HISTORY_LIMIT);
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
      return next;
    });
  }

  function saveSearchHistory(entry, historyId) {
    const id = historyId || `${Date.now()}-${entry.provider}-${entry.keyword}`;
    const saved = { ...entry, id, updatedAt: new Date().toISOString() };
    updateSearchHistory((previous) => [
      saved,
      ...previous.filter((item) => item.id !== id),
    ]);
    setActiveHistoryId(id);
  }

  function restoreSearch(entry) {
    setKeyword(entry.keyword || "");
    setSortType(Number(entry.sortType || 0));
    setPublishTime(Number(entry.publishTime || 0));
    setPageSize(Number(entry.pageSize || 20));
    setItems(Array.isArray(entry.items) ? entry.items : []);
    setNextOffset(Number(entry.nextOffset || 0));
    setHasMore(Boolean(entry.hasMore));
    setSelected(new Set());
    setMessage(`已恢复“${entry.keyword}”的 ${entry.items?.length || 0} 条结果`);
    setActiveHistoryId(entry.id);
  }

  function removeSearchHistory(id) {
    updateSearchHistory((previous) => previous.filter((entry) => entry.id !== id));
    if (activeHistoryId === id) setActiveHistoryId("");
  }

  function clearSearchHistory() {
    updateSearchHistory(() => []);
    setActiveHistoryId("");
  }

  async function runSearch({ append = false } = {}) {
    const query = keyword.trim();
    if (!query) {
      setMessage("请输入搜索关键词");
      return;
    }
    if (provider === "tikhub" && !tikhubApiKey.trim()) {
      setMessage("请先在设置里填写 TikHub API Key，或切换为本地搜索");
      return;
    }
    setSearching(true);
    setMessage("");
    try {
      const data = await api("/api/v1/search", {
        method: "POST",
        body: JSON.stringify({
          keyword: query,
          provider,
          tikhub_api_key: provider === "tikhub" ? tikhubApiKey : "",
          offset: append ? nextOffset : 0,
          count: pageSize,
          sort_type: sortType,
          publish_time: publishTime,
        }),
      });
      const incoming = data.items || [];
      const known = new Set(items.map((item) => item.aweme_id));
      const nextItems = append
        ? [...items, ...incoming.filter((item) => !known.has(item.aweme_id))]
        : incoming;
      const updatedOffset = Number(data.next_offset || 0);
      const updatedHasMore = Boolean(data.has_more) && updatedOffset !== 0;
      setItems(nextItems);
      setNextOffset(updatedOffset);
      setHasMore(updatedHasMore);
      if (!append) setSelected(new Set());
      if (!incoming.length) {
        setMessage(append ? "没有更多结果了" : "没有找到相关作品");
      } else if (!append && data.source === "browser") {
        setMessage(`已通过本地浏览器搜索找到 ${incoming.length} 条作品`);
      } else if (!append && data.source === "tikhub") {
        setMessage(`已通过 TikHub 搜索找到 ${incoming.length} 条作品`);
      } else if (!append) {
        setMessage(`已通过本地接口搜索找到 ${incoming.length} 条作品`);
      }
      if (incoming.length) {
        saveSearchHistory(
          {
            keyword: query,
            provider,
            sortType,
            publishTime,
            pageSize,
            items: nextItems,
            nextOffset: updatedOffset,
            hasMore: updatedHasMore,
            source: data.source || provider,
          },
          append ? activeHistoryId : "",
        );
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSearching(false);
    }
  }

  async function submitDownload(targetItems) {
    const validItems = targetItems.filter((item) => item.url);
    if (!validItems.length) {
      setMessage("没有可下载的作品");
      return;
    }
    const ids = validItems.map((item) => item.aweme_id);
    setDownloading((previous) => new Set([...previous, ...ids]));
    setMessage("");
    try {
      for (const item of validItems) {
        await api("/api/v1/download", {
          method: "POST",
          body: JSON.stringify({ url: item.url }),
        });
      }
      await refreshJobs();
      setMessage(`已提交 ${validItems.length} 个下载任务`);
      if (validItems.length > 1) setSelected(new Set());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setDownloading((previous) => {
        const next = new Set(previous);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  }

  function toggleSelected(awemeId) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(awemeId)) next.delete(awemeId);
      else next.add(awemeId);
      return next;
    });
  }

  function toggleAll() {
    if (items.length > 0 && selected.size === items.length) {
      setSelected(new Set());
      return;
    }
    setSelected(new Set(items.map((item) => item.aweme_id)));
  }

  const selectedItems = items.filter((item) => selected.has(item.aweme_id));

  return (
    <section className="panel search-panel">
      <div className="panel-header search-heading">
        <div>
          <h2>搜索作品</h2>
        </div>
        {items.length > 0 && (
          <div className="search-selection">
            <label className="check">
              <input
                type="checkbox"
                checked={selected.size === items.length}
                onChange={toggleAll}
              />
              全选
            </label>
            <button
              className="button primary"
              type="button"
              disabled={!selected.size || downloading.size > 0}
              onClick={() => submitDownload(selectedItems)}
            >
              <Download size={16} />
              下载选中项 ({selected.size})
            </button>
          </div>
        )}
      </div>

      <form
        className="search-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          runSearch();
        }}
      >
        <div className="search-input">
          <Search size={18} />
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="输入关键词，例如：门店获客"
          />
        </div>
        <select value={sortType} onChange={(event) => setSortType(Number(event.target.value))}>
          <option value={0}>综合排序</option>
          <option value={1}>最多点赞</option>
          <option value={2}>最新发布</option>
        </select>
        <select
          value={publishTime}
          onChange={(event) => setPublishTime(Number(event.target.value))}
        >
          <option value={0}>时间不限</option>
          <option value={1}>一天内</option>
          <option value={7}>一周内</option>
          <option value={182}>半年内</option>
        </select>
        <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
          <option value={10}>10 条</option>
          <option value={20}>20 条</option>
          <option value={50}>50 条</option>
        </select>
        <button className="button primary" type="submit" disabled={searching}>
          {searching ? <Loader2 size={17} className="spin" /> : <Search size={17} />}
          搜索
        </button>
      </form>

      {searchHistory.length > 0 && (
        <div className="search-history">
          <div className="search-history-header">
            <div>
              <History size={16} />
              <span>搜索历史</span>
              <small>{searchHistory.length} 条</small>
            </div>
            <button
              className="icon-button"
              type="button"
              title="清空搜索历史"
              onClick={clearSearchHistory}
            >
              <Trash2 size={15} />
            </button>
          </div>
          <div className="search-history-list">
            {searchHistory.map((entry) => (
              <div
                className={`search-history-item ${activeHistoryId === entry.id ? "active" : ""}`}
                key={entry.id}
              >
                <button
                  className="history-restore"
                  type="button"
                  title="恢复这次搜索结果"
                  onClick={() => restoreSearch(entry)}
                >
                  <strong>{entry.keyword}</strong>
                  <span>{entry.provider === "tikhub" ? "TikHub" : "本地"}</span>
                  <small>{entry.items?.length || 0} 条 · {formatHistoryTime(entry.updatedAt)}</small>
                </button>
                <button
                  className="history-delete"
                  type="button"
                  title="删除这条历史"
                  onClick={() => removeSearchHistory(entry.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {message && <div className="notice compact">{message}</div>}

      <div className="search-results">
        {!items.length && !searching ? (
          <div className="empty search-empty">输入关键词后，搜索结果会显示在这里。</div>
        ) : (
          items.map((item) => {
            const isDownloading = downloading.has(item.aweme_id);
            return (
              <article
                className={`search-result ${selected.has(item.aweme_id) ? "selected" : ""}`}
                key={item.aweme_id}
              >
                <label className="result-check" title="选择作品">
                  <input
                    type="checkbox"
                    checked={selected.has(item.aweme_id)}
                    onChange={() => toggleSelected(item.aweme_id)}
                  />
                </label>
                <div className="result-cover">
                  {item.cover_url ? (
                    <img src={item.cover_url} alt="" loading="lazy" />
                  ) : (
                    <div className="cover-placeholder">
                      <Play size={24} />
                    </div>
                  )}
                  <span>{item.content_type === "gallery" ? "图文" : formatDuration(item.duration)}</span>
                </div>
                <div className="result-body">
                  <h3>{item.title || "无标题作品"}</h3>
                  <div className="result-author">
                    {item.avatar_url && <img src={item.avatar_url} alt="" loading="lazy" />}
                    <span>{item.author || "未知作者"}</span>
                    {item.publish_time > 0 && <span>{formatPublishTime(item.publish_time)}</span>}
                  </div>
                  <div className="result-stats">
                    <span><Heart size={14} />{formatCount(item.like_count)}</span>
                    <span><MessageCircle size={14} />{formatCount(item.comment_count)}</span>
                    <span><Share2 size={14} />{formatCount(item.share_count)}</span>
                  </div>
                  <div className="result-actions">
                    <button
                      className="button ghost"
                      type="button"
                      onClick={() => window.desktop.openExternal(item.url)}
                    >
                      <ExternalLink size={15} />
                      打开原链接
                    </button>
                    <button
                      className="button primary"
                      type="button"
                      disabled={isDownloading}
                      onClick={() => submitDownload([item])}
                    >
                      {isDownloading ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                      下载
                    </button>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {items.length > 0 && (
        <div className="search-footer">
          <span>已显示 {items.length} 条结果</span>
          <div>
            <button className="button ghost" type="button" onClick={() => setTab("history")}>
              查看下载任务
            </button>
            {hasMore && (
              <button
                className="button ghost"
                type="button"
                disabled={searching}
                onClick={() => runSearch({ append: true })}
              >
                {searching && <Loader2 size={15} className="spin" />}
                加载更多
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function JobsPanel({ jobs, refreshJobs }) {
  const [retrying, setRetrying] = useState(() => new Set());
  const [message, setMessage] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearMenuOpen, setClearMenuOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const jobStats = useMemo(() => {
    const active = jobs.filter((job) => ["pending", "running", "canceling"].includes(job.status)).length;
    const failed = jobs.filter((job) => job.status === "failed").length;
    const success = jobs.filter((job) => job.status === "success").length;
    return { all: jobs.length, active, failed, success };
  }, [jobs]);
  const filteredJobs = useMemo(() => {
    if (statusFilter === "active") return jobs.filter((job) => ["pending", "running", "canceling"].includes(job.status));
    if (statusFilter === "failed") return jobs.filter((job) => job.status === "failed");
    if (statusFilter === "success") return jobs.filter((job) => job.status === "success");
    return jobs;
  }, [jobs, statusFilter]);

  async function handleRefreshJobs() {
    if (refreshing) return;
    setRefreshing(true);
    setMessage("正在刷新任务列表...");
    try {
      const nextJobs = await refreshJobs();
      if (!Array.isArray(nextJobs)) {
        setMessage("刷新失败：后台服务暂时没有响应。");
        return;
      }
      const count = Array.isArray(nextJobs) ? nextJobs.length : jobs.length;
      setMessage(`已刷新，当前共有 ${count} 个任务。`);
    } catch (error) {
      setMessage(error instanceof Error ? `刷新失败：${error.message}` : "刷新失败，请稍后再试。");
    } finally {
      setRefreshing(false);
    }
  }

  async function clearJobs(mode) {
    if (clearing) return;
    const clearAll = mode === "all";
    const prompt = clearAll
      ? "将清空已完成、已停止和失败的历史任务；正在进行的任务会保留。确定清理吗？"
      : "将清理已完成和已停止的任务；失败和正在进行的任务会保留。确定清理吗？";
    if (!window.confirm(prompt)) return;
    setClearing(true);
    setClearMenuOpen(false);
    setMessage("");
    try {
      const data = await api("/api/v1/jobs/clear", {
        method: "POST",
        body: JSON.stringify({ mode }),
      });
      setMessage(data.removed ? `已清理 ${data.removed} 条任务。` : "没有可清理的任务。");
      await refreshJobs();
    } catch (error) {
      setMessage(error instanceof Error ? `清理失败：${error.message}` : "清理失败，请稍后再试。");
    } finally {
      setClearing(false);
    }
  }

  async function stopJob(jobId) {
    await api(`/api/v1/jobs/${jobId}/cancel`, { method: "POST" });
    await refreshJobs();
  }

  async function retryFailed(jobId) {
    setRetrying((previous) => new Set([...previous, jobId]));
    setMessage("");
    try {
      const data = await api(`/api/v1/jobs/${jobId}/retry-failed`, { method: "POST" });
      const count = data.jobs?.length || data.retried_urls?.length || 0;
      setMessage(count ? `已重新提交 ${count} 个失败项。` : "没有可重试的失败项。");
      await refreshJobs();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setRetrying((previous) => {
        const next = new Set(previous);
        next.delete(jobId);
        return next;
      });
    }
  }

  async function openJobOutput(job) {
    let outputDir = job.progress?.output_dir;
    if (!outputDir) {
      try {
        const data = await api(`/api/v1/jobs/${job.job_id}/output-dir`);
        outputDir = data.output_dir;
      } catch (error) {
        setMessage("这条任务没有记录具体下载目录，可从右下角“下载目录”打开默认目录查看。");
        return;
      }
    }
    const result = await window.desktop.openPath(outputDir);
    if (result && result !== "ok") {
      setMessage(`无法打开下载目录：${result}`);
    }
  }

  function progressInfo(job) {
    const progress = job.progress || {};
    const total = Number(progress.total || job.total || 0);
    const done =
      progress.done !== undefined
        ? Number(progress.done || 0)
        : Number(job.success || 0) + Number(job.failed || 0) + Number(job.skipped || 0);
    const percent =
      progress.percent !== undefined
        ? Number(progress.percent || 0)
        : total
          ? Math.round((done * 100) / total)
          : 0;
    return {
      step: progress.step || statusText(job.status),
      detail: progress.detail || "",
      total,
      done,
      percent: Math.min(100, Math.max(0, percent)),
      author: progress.author || "",
      outputDir: progress.output_dir || "",
      failures: Array.isArray(progress.failures) ? progress.failures : [],
      success: Number(progress.success ?? job.success ?? 0),
      failed: Number(progress.failed ?? job.failed ?? 0),
      skipped: Number(progress.skipped ?? job.skipped ?? 0),
    };
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <div className="section-kicker">下载任务</div>
          <h2>最近任务</h2>
        </div>
        <div className="panel-actions">
          <div className="clear-jobs">
            <button
              className="button ghost"
              type="button"
              onClick={() => setClearMenuOpen((open) => !open)}
              disabled={clearing || jobs.length === 0}
            >
              <Trash2 size={16} />
              {clearing ? "清理中" : "清理任务"}
            </button>
            {clearMenuOpen && (
              <div className="clear-jobs-menu">
                <button type="button" onClick={() => clearJobs("completed")}>
                  清理已完成和已停止
                </button>
                <button className="danger" type="button" onClick={() => clearJobs("all")}>
                  清空全部历史任务
                </button>
              </div>
            )}
          </div>
          <button className="button ghost" type="button" onClick={handleRefreshJobs} disabled={refreshing}>
            <RefreshCw size={16} className={refreshing ? "spin" : ""} />
            {refreshing ? "刷新中" : "刷新"}
          </button>
        </div>
      </div>
      {message && <div className="notice compact">{message}</div>}
      <div className="job-filters" aria-label="任务筛选">
        {[
          ["all", "全部", jobStats.all],
          ["active", "进行中", jobStats.active],
          ["failed", "失败", jobStats.failed],
          ["success", "已完成", jobStats.success],
        ].map(([key, label, count]) => (
          <button
            className={statusFilter === key ? "active" : ""}
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
          >
            <span>{label}</span>
            <strong>{count}</strong>
          </button>
        ))}
      </div>
      <div className="table">
        {filteredJobs.length === 0 ? (
          <div className="empty">{jobs.length === 0 ? "还没有任务。" : "这个筛选下没有任务。"}</div>
        ) : (
          filteredJobs.map((job) => {
            const progress = progressInfo(job);
            const skippedLiveJob = isSkippedLiveJob(job);
            const displayStatus = job.options?.mode === "live" ? liveJobStatusText(job) : statusText(job.status);
            const displayStatusKey = skippedLiveJob ? "failed" : job.status;
            const taskTime = job.finished_at || job.started_at || job.created_at;
            const progressLabel =
              job.status === "canceling"
                ? `转码 ${progress.percent}%`
                : skippedLiveJob
                  ? "已跳过"
                : job.status === "canceled" && progress.percent === 100
                  ? "文件已保存"
                  : job.status === "success" && !progress.total
                    ? "已完成"
                    : job.status === "canceled" && !progress.total
                      ? "已停止"
                  : progress.total
                    ? `${progress.done}/${progress.total} · ${progress.percent}%`
                    : progress.detail || "准备中";
            const metaItems = [
              jobOptionsText(job.options || {}),
              progress.total ? `${progress.done}/${progress.total}` : "",
              job.status === "success" && !progress.total
                ? "完成"
                : job.status === "canceled" && !progress.total
                  ? "已停止"
                  : progress.step || "",
            ].filter(Boolean);
            return (
              <div
                className={`job-row ${displayStatusKey || "unknown"}`}
                key={job.job_id}
              >
                <div className={`job-status ${displayStatusKey}`}>
                  {statusIcon(displayStatusKey)}
                  {displayStatus}
                </div>
                <div className="job-main">
                  <div className="job-title-row">
                    <strong title={jobTitle(job, progress)}>{jobTitle(job, progress)}</strong>
                    <span className="job-count">{progressLabel}</span>
                  </div>
                  <div className="job-url" title={job.url}>
                    {job.url}
                  </div>
                  <div className="job-meta">
                    {metaItems.map((item, index) => (
                      <span key={`${item}-${index}`}>{item}</span>
                    ))}
                  </div>
                </div>
                <div className="job-time" title={taskTime || ""}>
                  {formatTaskTime(taskTime)}
                </div>
                <div className="job-actions">
                  <button
                    className="icon-button folder"
                    type="button"
                    title="打开文件夹"
                    aria-label="打开文件夹"
                    onClick={(event) => {
                      event.stopPropagation();
                      openJobOutput(job);
                    }}
                  >
                    <FolderOpen size={15} />
                  </button>
                  {(job.status === "running" || job.status === "pending") && (
                    <button
                      className="icon-button stop"
                      type="button"
                      title="停止任务"
                      onClick={(event) => {
                        event.stopPropagation();
                        stopJob(job.job_id);
                      }}
                    >
                      <Square size={14} />
                    </button>
                  )}
                  {job.status === "failed" && (
                    <button
                      className="icon-button retry"
                      type="button"
                      title="重试失败项"
                      disabled={retrying.has(job.job_id)}
                      onClick={(event) => {
                        event.stopPropagation();
                        retryFailed(job.job_id);
                      }}
                    >
                      <RefreshCw
                        size={14}
                        className={retrying.has(job.job_id) ? "spin" : ""}
                      />
                    </button>
                  )}
                </div>
                <div className="job-progress">
                  <div className="progress-meta">
                    <span>{progress.author || progress.step}</span>
                    <span>{progressLabel}</span>
                  </div>
                  <div className="progress-track" aria-label="下载进度">
                    <div
                      className={`progress-fill ${job.status}`}
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                  {progress.detail && <div className="progress-detail">{progress.detail}</div>}
                </div>
                {job.status === "failed" && progress.failures.length > 0 && (
                  <div className="job-failures">
                    <div className="job-failures-title">
                      失败作品 {progress.failures.length} 个
                    </div>
                    {progress.failures.map((failure, index) => (
                      <div className="job-failure" key={`${failure.aweme_id}-${failure.resource}-${index}`}>
                        <strong>{failure.title || failure.aweme_id || "未知作品"}</strong>
                        <span>{failure.reason || "下载失败"}</span>
                        {failure.resource && <small>{failure.resource}</small>}
                      </div>
                    ))}
                  </div>
                )}
                {job.error && <div className="job-error">{job.error}</div>}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

function LibraryPanel({ items, loading, refreshLibrary, refreshJobs, setTab }) {
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const refreshing = loading || manualRefreshing;
  const filteredItems = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return items;
    return items.filter((item) =>
      [item.title, item.author, item.aweme_id, item.media_type]
        .join(" ")
        .toLowerCase()
        .includes(keyword),
    );
  }, [items, query]);

  async function openFolder(item) {
    const target = item.folder || item.main_file;
    if (!target) {
      setMessage("没有可打开的本地路径。");
      return;
    }
    await window.desktop.openPath(target);
  }

  async function redownload(item) {
    if (!item.source_url) {
      setMessage("这个记录没有可重新下载的原链接。");
      return;
    }
    setMessage("");
    try {
      await api("/api/v1/download", {
        method: "POST",
        body: JSON.stringify({ url: item.source_url }),
      });
      await refreshJobs();
      setMessage("已重新提交下载任务。");
      setTab("history");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  async function openOriginal(item) {
    if (!item.source_url) {
      setMessage("这个记录没有可打开的原链接。");
      return;
    }
    await window.desktop.openExternal(item.source_url);
  }

  async function handleRefreshLibrary() {
    if (manualRefreshing) return;
    setManualRefreshing(true);
    const startedAt = Date.now();
    try {
      await refreshLibrary();
    } finally {
      const remaining = Math.max(0, 500 - (Date.now() - startedAt));
      window.setTimeout(() => setManualRefreshing(false), remaining);
    }
  }

  return (
    <section className="panel library-panel">
      <div className="panel-header">
        <div>
          <div className="section-kicker">本地作品</div>
          <h2>作品库</h2>
        </div>
        <button className="button ghost" type="button" onClick={handleRefreshLibrary} disabled={refreshing}>
          <RefreshCw size={16} className={refreshing ? "spin" : ""} />
          {refreshing ? "刷新中" : "刷新"}
        </button>
      </div>

      <div className="library-toolbar">
        <div className="search-input">
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="筛选标题、作者或作品 ID"
          />
        </div>
        <span>共 {filteredItems.length} 条</span>
      </div>

      {message && <div className="notice compact">{message}</div>}

      <div className="library-list">
        {filteredItems.length === 0 ? (
          <div className="empty">
            {loading ? "正在读取作品库..." : "还没有下载记录。完成下载后会显示在这里。"}
          </div>
        ) : (
          filteredItems.map((item) => (
            <article className="library-item" key={`${item.aweme_id}-${item.main_file}`}>
              <div className="library-type">{mediaTypeText(item.media_type)}</div>
              <div className="library-body">
                <h3>{item.title || item.aweme_id || "无标题作品"}</h3>
                <div className="library-meta">
                  <span>{item.author || "未知作者"}</span>
                  <span>{formatLibraryTime(item.recorded_at || item.date)}</span>
                  {item.aweme_id && <span>{item.aweme_id}</span>}
                </div>
                <div className="library-path" title={item.main_file || item.folder}>
                  {item.main_file || item.folder}
                </div>
              </div>
              <div className="library-actions">
                <button className="button ghost" type="button" onClick={() => openFolder(item)}>
                  <FolderOpen size={15} />
                  文件夹
                </button>
                <button
                  className="button ghost"
                  type="button"
                  disabled={!item.source_url}
                  onClick={() => openOriginal(item)}
                >
                  <ExternalLink size={15} />
                  原链接
                </button>
                <button
                  className="button primary"
                  type="button"
                  disabled={!item.source_url}
                  onClick={() => redownload(item)}
                >
                  <Download size={15} />
                  重新下载
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}

function MyDouyinPanel({ settings, cookieStatus, login, refreshJobs, setTab, visible = true, backendReady = true }) {
  const likesInitialLimit = 30;
  const likesMoreLimit = 20;
  const favoriteVideosInitialLimit = 30;
  const favoriteVideosMoreLimit = 20;
  const [active, setActive] = useState("posts");
  const [me, setMe] = useState(null);
  const [posts, setPosts] = useState([]);
  const [likes, setLikes] = useState([]);
  const [likesHasMore, setLikesHasMore] = useState(false);
  const [likesNextOffset, setLikesNextOffset] = useState(0);
  const [collections, setCollections] = useState([]);
  const [collectionItems, setCollectionItems] = useState([]);
  const [activeCollection, setActiveCollection] = useState(null);
  const [favoriteVideos, setFavoriteVideos] = useState([]);
  const [favoriteVideoSource, setFavoriteVideoSource] = useState("");
  const [favoriteVideosHasMore, setFavoriteVideosHasMore] = useState(false);
  const [favoriteVideosNextOffset, setFavoriteVideosNextOffset] = useState(0);
  const [favoriteMusic, setFavoriteMusic] = useState([]);
  const [mixes, setMixes] = useState([]);
  const [loadedTabs, setLoadedTabs] = useState(() => new Set());
  const [loading, setLoading] = useState("");
  const [message, setMessage] = useState("");
  const canUse = cookieStatus?.abilities?.private_modes?.ok || cookieStatus?.logged_in;

  function markTabLoaded(tabId) {
    setLoadedTabs((previous) => new Set([...previous, tabId]));
  }

  async function loadMe() {
    const data = await api("/api/v1/me");
    setMe(data.user || null);
  }

  async function loadLikes({ append = false } = {}) {
    setLoading(append ? "likes-more" : "likes");
    setMessage("");
    try {
      const limit = append ? likesMoreLimit : likesInitialLimit;
      const cursor = append ? likesNextOffset : 0;
      const data = await api(`/api/v1/me/likes?limit=${limit}&cursor=${cursor}`);
      const incoming = data.items || [];
      setMe(data.user || me);
      setLikes((previous) => {
        if (!append) return incoming;
        const known = new Set(previous.map((item) => item.aweme_id));
        return [...previous, ...incoming.filter((item) => !known.has(item.aweme_id))];
      });
      const nextOffset = Number(data.next_offset || 0);
      setLikesNextOffset(nextOffset);
      setLikesHasMore(Boolean(data.has_more) && nextOffset !== 0);
      markTabLoaded("likes");
      if (append && !incoming.length) setMessage("没有更多喜欢作品了");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function loadPosts() {
    setLoading("posts");
    setMessage("");
    try {
      const data = await api("/api/v1/me/posts?limit=30");
      setMe(data.user || me);
      setPosts(data.items || []);
      markTabLoaded("posts");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function loadCollections() {
    setLoading("collections");
    setMessage("");
    try {
      const data = await api("/api/v1/me/collections?limit=50");
      setMe(data.user || me);
      setCollections(data.collections || []);
      markTabLoaded("collections");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function loadCollectionItems(collection) {
    if (!collection?.collects_id) return;
    setLoading(`collection-${collection.collects_id}`);
    setMessage("");
    setActiveCollection(collection);
    try {
      const data = await api(`/api/v1/me/collections/${encodeURIComponent(collection.collects_id)}/items?limit=30`);
      setCollectionItems(data.items || []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function loadFavoriteVideos({ append = false } = {}) {
    setLoading(append ? "favorite-videos-more" : "favorite-videos");
    setMessage("");
    try {
      const limit = append ? favoriteVideosMoreLimit : favoriteVideosInitialLimit;
      const cursor = append ? favoriteVideosNextOffset : 0;
      const data = await api(`/api/v1/me/favorite-videos?limit=${limit}&cursor=${cursor}`);
      const incoming = data.items || [];
      setMe(data.user || me);
      setFavoriteVideos((previous) => {
        if (!append) return incoming;
        const known = new Set(previous.map((item) => item.aweme_id));
        return [...previous, ...incoming.filter((item) => !known.has(item.aweme_id))];
      });
      const source = data.source || "";
      const nextOffset = Number(data.next_offset || 0);
      setFavoriteVideoSource(source);
      setFavoriteVideosNextOffset(nextOffset);
      setFavoriteVideosHasMore(source === "direct" && Boolean(data.has_more) && nextOffset !== 0);
      markTabLoaded("favorite-videos");
      if (append && !incoming.length) setMessage("没有更多收藏视频了");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function loadFavoriteMusic() {
    setLoading("favorite-music");
    setMessage("");
    try {
      const data = await api("/api/v1/me/favorite-music?limit=30");
      setMe(data.user || me);
      setFavoriteMusic(data.music || []);
      markTabLoaded("favorite-music");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function loadMixes() {
    setLoading("mixes");
    setMessage("");
    try {
      const data = await api("/api/v1/me/collect-mixes?limit=50");
      setMe(data.user || me);
      setMixes(data.mixes || []);
      markTabLoaded("mixes");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function refreshCurrent() {
    if (!canUse) return;
    if (!me) {
      try {
        await loadMe();
      } catch {
        // The tab-specific request will show the actionable message.
      }
    }
    if (active === "posts") await loadPosts();
    if (active === "likes") await loadLikes();
    if (active === "collections") await loadCollections();
    if (active === "favorite-videos") await loadFavoriteVideos();
    if (active === "favorite-music") await loadFavoriteMusic();
    if (active === "mixes") await loadMixes();
  }

  async function loadCurrentIfNeeded() {
    if (!visible || !backendReady || !canUse || loadedTabs.has(active)) return;
    await refreshCurrent();
  }

  useEffect(() => {
    loadCurrentIfNeeded();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, canUse, loadedTabs, visible, backendReady]);

  useEffect(() => {
    if (!canUse) setLoadedTabs(new Set());
  }, [canUse]);

  async function downloadMine(mode, extra = {}) {
    setMessage("");
    try {
      await api("/api/v1/me/download", {
        method: "POST",
        body: JSON.stringify({
          mode,
          limit: extra.limit ?? 30,
          quality: settings.video_quality || "highest",
          collects_id: extra.collects_id || "",
        }),
      });
      await refreshJobs();
      setMessage("已提交到下载任务。");
      setTab("history");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  function myContentSaveOptions(saveMode) {
    return {
      save_mode: saveMode,
      save_author_name: me?.nickname || "self",
      save_author_sec_uid: me?.sec_uid || "",
      filename_template: "{date}_{author}_{title}_{id}",
      folder_template: "{date}_{author}_{title}_{id}",
      flat_video_modes: [saveMode],
      allow_resave_to_mode: true,
    };
  }

  async function downloadItems(items, saveOptions = {}) {
    const valid = items.filter((item) => item.url);
    if (!valid.length) {
      setMessage("没有可下载的作品。");
      return;
    }
    setLoading("download-items");
    setMessage("");
    try {
      for (const item of valid) {
        await api("/api/v1/download", {
          method: "POST",
          body: JSON.stringify({
            url: item.url,
            mode: "auto",
            limit: 0,
            incremental: true,
            quality: settings.video_quality || "highest",
            ...saveOptions,
          }),
        });
      }
      await refreshJobs();
      setMessage(`已提交 ${valid.length} 个作品。`);
      setTab("history");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  async function downloadMusicItems(items) {
    const valid = items
      .map((item) => ({
        ...item,
        url: item.url || (item.music_id ? `https://www.douyin.com/music/${item.music_id}` : ""),
      }))
      .filter((item) => item.url);
    if (!valid.length) {
      setMessage("没有可下载的音乐。");
      return;
    }
    setLoading("download-music");
    setMessage("");
    try {
      for (const item of valid) {
        await api("/api/v1/download", {
          method: "POST",
          body: JSON.stringify({
            url: item.url,
            mode: "music",
            limit: 0,
            incremental: true,
            quality: settings.video_quality || "highest",
          }),
        });
      }
      await refreshJobs();
      setMessage(`已提交 ${valid.length} 首收藏音乐。`);
      setTab("history");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading("");
    }
  }

  function renderWorks(items) {
    if (!items.length) return <div className="empty">刷新后会显示作品。</div>;
    return (
      <div className="mine-work-grid">
        {items.map((item) => (
          <article className="mine-work" key={item.aweme_id}>
            <div className="mine-cover">
              {item.cover_url ? <img src={item.cover_url} alt="" loading="lazy" /> : <Play size={22} />}
            </div>
            <div className="mine-work-body">
              <h3>{item.title || "无标题作品"}</h3>
              <div className="result-stats">
                <span><Heart size={14} />{formatCount(item.like_count)}</span>
                <span><MessageCircle size={14} />{formatCount(item.comment_count)}</span>
              </div>
              <div className="result-actions">
                <button className="button ghost" type="button" onClick={() => window.desktop.openExternal(item.url)}>
                  <ExternalLink size={15} />
                  打开
                </button>
                <button className="button primary" type="button" onClick={() => downloadItems([item])}>
                  <Download size={15} />
                  下载
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    );
  }

  function renderMusic(items) {
    if (!items.length) return <div className="empty">刷新后会显示收藏音乐。</div>;
    return (
      <div className="mine-music-grid">
        {items.map((item) => (
          <article className="mine-music" key={item.music_id}>
            <div className="mine-cover square">
              {item.cover_url ? <img src={item.cover_url} alt="" loading="lazy" /> : <Music size={22} />}
            </div>
            <div className="mine-work-body">
              <h3>{item.title || "未命名音乐"}</h3>
              <div className="result-author">
                <span>{item.author || "未知作者"}</span>
                {item.duration > 0 && <span>{formatDuration(item.duration * 1000)}</span>}
              </div>
              <div className="result-actions">
                <button className="button ghost" type="button" disabled={!item.url} onClick={() => window.desktop.openExternal(item.url)}>
                  <ExternalLink size={15} />
                  打开
                </button>
                <button className="button primary" type="button" disabled={!item.url || loading === "download-music"} onClick={() => downloadMusicItems([item])}>
                  {loading === "download-music" ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  下载
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    );
  }

  return (
    <section className="panel mine-panel">
      <div className="panel-header">
        <div>
          <div className="section-kicker">当前登录账号</div>
        </div>
        <button className="button ghost" type="button" onClick={refreshCurrent} disabled={!canUse || !!loading}>
          <RefreshCw size={16} className={loading ? "spin" : ""} />
          刷新
        </button>
      </div>

      {!canUse ? (
        <div className="mine-login">
          <UserCircle size={42} />
          <div>
            <strong>需要登录后使用我的主页</strong>
            <span>{cookieStatus?.summary || "登录后可以刷新我的喜欢、收藏和收藏合集。"}</span>
          </div>
          <button className="button primary" type="button" onClick={login}>
            <LogIn size={16} />
            登录账号
          </button>
        </div>
      ) : (
        <>
          <div className="mine-account">
            {me?.avatar_url ? <img src={me.avatar_url} alt="" /> : <UserCircle size={42} />}
            <div>
              <strong>{me?.nickname || "当前账号"}</strong>
              <span>{me?.unique_id || me?.sec_uid || "已登录"}</span>
            </div>
            <div className="mine-account-stats">
              <span>作品 {formatCount(me?.aweme_count)}</span>
              <span>关注 {formatCount(me?.following_count)}</span>
              <span>粉丝 {formatCount(me?.follower_count)}</span>
            </div>
          </div>

          <div className="mine-tabs">
            {[
              ["posts", "我的作品"],
              ["likes", "我的喜欢"],
              ["collections", "收藏夹"],
              ["favorite-videos", "收藏视频"],
              ["favorite-music", "收藏音乐"],
              ["mixes", "收藏合集"],
            ].map(([id, label]) => (
              <button
                className={active === id ? "active" : ""}
                type="button"
                key={id}
                onClick={() => setActive(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {message && <div className="notice compact">{message}</div>}

          {active === "posts" && (
            <div className="mine-section">
              <div className="mine-section-head">
                <span>{posts.length} 个主页作品</span>
                <button className="button primary" type="button" disabled={!posts.length} onClick={() => downloadMine("post")}>
                  <Download size={15} />
                  下载我的作品
                </button>
              </div>
              {renderWorks(posts)}
            </div>
          )}

          {active === "likes" && (
            <div className="mine-section">
              <div className="mine-section-head">
                <span>{likesHasMore ? `已显示前 ${likes.length} 条喜欢作品 · 还有更多` : `${likes.length} 个喜欢作品`}</span>
                <button
                  className="button primary"
                  type="button"
                  disabled={!likes.length || loading === "download-items"}
                  onClick={() => downloadItems(likes, myContentSaveOptions("like"))}
                >
                  {loading === "download-items" ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  下载我的喜欢
                </button>
              </div>
              {renderWorks(likes)}
              {likesHasMore && (
                <div className="mine-load-more">
                  <button
                    className="button ghost"
                    type="button"
                    disabled={loading === "likes-more"}
                    onClick={() => loadLikes({ append: true })}
                  >
                    {loading === "likes-more" && <Loader2 size={15} className="spin" />}
                    加载更多 20 条
                  </button>
                </div>
              )}
            </div>
          )}

          {active === "collections" && (
            <div className="mine-section">
              <div className="mine-collections">
                {collections.length === 0 ? (
                  <div className="empty">刷新后会显示收藏夹。</div>
                ) : (
                  collections.map((item) => (
                    <article className="mine-collection" key={item.collects_id}>
                      <div>
                        <strong>{item.name}</strong>
                        <span>{item.total ? `${item.total} 个作品` : "收藏夹"}</span>
                      </div>
                      <div>
                        <button className="button ghost" type="button" onClick={() => loadCollectionItems(item)}>
                          查看作品
                        </button>
                        <button className="button primary" type="button" onClick={() => downloadMine("collect", { collects_id: item.collects_id })}>
                          下载本收藏夹
                        </button>
                      </div>
                    </article>
                  ))
                )}
              </div>
              {activeCollection && (
                <div className="mine-subsection">
                  <div className="mine-section-head">
                    <span>{activeCollection.name} · {collectionItems.length} 个作品</span>
                    <button className="button ghost" type="button" disabled={!collectionItems.length} onClick={() => downloadItems(collectionItems)}>
                      下载当前列表
                    </button>
                  </div>
                  {renderWorks(collectionItems)}
                </div>
              )}
            </div>
          )}

          {active === "favorite-videos" && (
            <div className="mine-section">
              <div className="mine-section-head">
                <span>
                  {favoriteVideosHasMore ? `已显示前 ${favoriteVideos.length} 条收藏视频 · 还有更多` : `${favoriteVideos.length} 个收藏视频`}
                  {favoriteVideoSource === "folders" ? " · 来自收藏夹聚合" : ""}
                </span>
                <button
                  className="button primary"
                  type="button"
                  disabled={!favoriteVideos.length || loading === "download-items"}
                  onClick={() => downloadItems(favoriteVideos, myContentSaveOptions("collect"))}
                >
                  {loading === "download-items" ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  下载当前列表
                </button>
              </div>
              {renderWorks(favoriteVideos)}
              {favoriteVideosHasMore && (
                <div className="mine-load-more">
                  <button
                    className="button ghost"
                    type="button"
                    disabled={loading === "favorite-videos-more"}
                    onClick={() => loadFavoriteVideos({ append: true })}
                  >
                    {loading === "favorite-videos-more" && <Loader2 size={15} className="spin" />}
                    加载更多 20 条
                  </button>
                </div>
              )}
            </div>
          )}

          {active === "favorite-music" && (
            <div className="mine-section">
              <div className="mine-section-head">
                <span>
                  {favoriteMusic.length} 个收藏音乐
                  {!favoriteMusic.length ? " · 当前接口未返回音乐" : ""}
                </span>
                <button className="button primary" type="button" disabled={!favoriteMusic.length || loading === "download-music"} onClick={() => downloadMusicItems(favoriteMusic)}>
                  {loading === "download-music" ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  下载当前列表
                </button>
              </div>
              {renderMusic(favoriteMusic)}
            </div>
          )}

          {active === "mixes" && (
            <div className="mine-section">
              <div className="mine-section-head">
                <span>{mixes.length} 个收藏合集</span>
                <button className="button primary" type="button" disabled={!mixes.length} onClick={() => downloadMine("collectmix")}>
                  <Download size={15} />
                  下载收藏合集
                </button>
              </div>
              <div className="mine-mix-grid">
                {mixes.length === 0 ? (
                  <div className="empty">刷新后会显示收藏合集。</div>
                ) : (
                  mixes.map((item) => (
                    <article className="mine-mix" key={item.mix_id}>
                      {item.cover_url ? <img src={item.cover_url} alt="" loading="lazy" /> : <Library size={26} />}
                      <div>
                        <strong>{item.title}</strong>
                        <span>{item.item_count ? `${item.item_count} 集` : item.mix_id}</span>
                      </div>
                      <button className="button ghost" type="button" onClick={() => item.url && window.desktop.openExternal(item.url)}>
                        打开
                      </button>
                    </article>
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function LabToolCard({
  title,
  description,
  Icon,
  start,
  stop,
  subscribeProgress,
  confirmTarget,
}) {
  const [countText, setCountText] = useState("20");
  const [speed, setSpeed] = useState("normal");
  const [state, setState] = useState({
    running: false,
    status: "idle",
    completed: 0,
    total: 20,
    message: "",
  });

  useEffect(() => {
    return subscribeProgress?.((payload) => {
      setState((prev) => ({
        ...prev,
        ...payload,
        total: payload?.total || prev.total || normalizeCount(countText),
        completed: Number(payload?.completed ?? prev.completed ?? 0),
        running: Boolean(payload?.running),
      }));
    });
  }, [countText, subscribeProgress]);

  function normalizeCount(value) {
    return Math.min(200, Math.max(1, Number(value) || 20));
  }

  function commitCount() {
    setCountText(String(normalizeCount(countText)));
  }

  async function startTask(total) {
    const normalizedTotal = normalizeCount(total);
    setCountText(String(normalizedTotal));
    const prompt = `即将打开抖音${confirmTarget}列表，并尝试取消 ${normalizedTotal} 个${confirmTarget}。这个操作无法自动恢复，确认继续吗？`;
    if (!window.confirm(prompt)) return;
    setState({
      running: true,
      status: "starting",
      completed: 0,
      total: normalizedTotal,
      message: "正在准备",
    });
    try {
      const result = await start({
        total: normalizedTotal,
        speed,
      });
      if (!result?.ok) {
        setState((prev) => ({
          ...prev,
          running: false,
          status: "failed",
          message: result?.error || "启动失败",
        }));
      }
    } catch (error) {
      setState((prev) => ({
        ...prev,
        running: false,
        status: "failed",
        message: error instanceof Error ? error.message : "启动失败",
      }));
    }
  }

  async function stopTask() {
    setState((prev) => ({ ...prev, status: "stopping", message: "正在停止" }));
    try {
      await stop();
    } catch (error) {
      setState((prev) => ({
        ...prev,
        running: false,
        status: "failed",
        message: error instanceof Error ? error.message : "停止失败",
      }));
    }
  }

  const progress = Math.max(
    0,
    Math.min(100, Math.round(((state.completed || 0) / Math.max(1, state.total || 1)) * 100)),
  );

  return (
    <div className="settings-card wide lab-card">
      <div className="lab-heading">
        <div>
          <div className="section-kicker">实验室</div>
          <h3>
            <FlaskConical size={18} />
            {title}
          </h3>
        </div>
        <span className={`lab-status ${state.running ? "running" : state.status}`}>
          {state.running ? "执行中" : state.status === "completed" ? "已完成" : "待执行"}
        </span>
      </div>
      <div className="lab-body">
        <div className="lab-feature">
          <Icon size={24} />
          <div>
            <strong>{description}</strong>
          </div>
        </div>
        <div className="lab-actions">
          <button
            className="button ghost compact"
            type="button"
            onClick={() => startTask(3)}
            disabled={state.running}
          >
            <Keyboard size={14} />
            测试 3 个
          </button>
          <button
            className="button ghost compact"
            type="button"
            onClick={() => startTask(20)}
            disabled={state.running}
          >
            <Play size={14} />
            测试 20 个
          </button>
        </div>
        <div className="lab-controls">
          <label>
            执行速度
            <select value={speed} onChange={(event) => setSpeed(event.target.value)} disabled={state.running}>
              <option value="normal">普通</option>
              <option value="slow">慢速</option>
            </select>
          </label>
          <label>
            执行数量
            <input
              type="number"
              min="1"
              max="200"
              step="1"
              value={countText}
              onChange={(event) => setCountText(event.target.value.replace(/[^\d]/g, ""))}
              onBlur={commitCount}
              disabled={state.running}
            />
          </label>
          <button
            className={`button compact lab-start-button ${state.running ? "is-stopping" : ""}`}
            type="button"
            onClick={() => (state.running ? stopTask() : startTask(countText))}
          >
            {state.running ? <Square size={14} /> : <Icon size={14} />}
            {state.running ? "停止" : "开始执行"}
          </button>
        </div>
        {(state.running || state.message) && (
          <div className="lab-progress">
            <div className="lab-progress-bar" aria-hidden="true">
              <span style={{ width: `${progress}%` }} />
            </div>
            <span>
              {state.message || "准备中"}，{state.completed || 0} / {state.total || normalizeCount(countText)}
            </span>
          </div>
        )}
        <p className="settings-help lab-warning">
          这是实验功能，请先用测试模式确认页面、登录状态和按钮效果。取消{confirmTarget}无法由工具自动恢复。
        </p>
      </div>
    </div>
  );
}

function LabPanel() {
  return (
    <section className="panel lab-panel">
      <LabToolCard
        title="自动取消点赞"
        description="批量处理自己的抖音喜欢列表"
        Icon={HeartOff}
        confirmTarget="喜欢"
        start={(options) => window.desktop.startAutoUnlike(options)}
        stop={() => window.desktop.stopAutoUnlike()}
        subscribeProgress={(callback) => window.desktop.onAutoUnlikeProgress?.(callback)}
      />
      <LabToolCard
        title="自动取消收藏"
        description="批量处理自己的抖音收藏列表"
        Icon={BookmarkX}
        confirmTarget="收藏"
        start={(options) => window.desktop.startAutoUnfavorite(options)}
        stop={() => window.desktop.stopAutoUnfavorite()}
        subscribeProgress={(callback) => window.desktop.onAutoUnfavoriteProgress?.(callback)}
      />
    </section>
  );
}

function SettingsPanel({
  settings,
  setSettings,
  health,
  cookieStatus,
  refreshCookieStatus,
  login,
  logout,
  loginMessage,
  onDirtyChange,
}) {
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState("");
  const [exportingLogs, setExportingLogs] = useState(false);
  const [exportingMonitors, setExportingMonitors] = useState(false);
  const [importingMonitors, setImportingMonitors] = useState(false);
  const [refreshingCookie, setRefreshingCookie] = useState(false);
  const [authAction, setAuthAction] = useState(null);
  const [authFeedback, setAuthFeedback] = useState(null);
  const hasUnsavedChanges = useMemo(() => stableStringify(draft) !== stableStringify(settings), [draft, settings]);

  useEffect(() => setDraft(settings), [settings]);
  useEffect(() => {
    onDirtyChange?.(hasUnsavedChanges);
  }, [hasUnsavedChanges, onDirtyChange]);
  useEffect(
    () => () => {
      onDirtyChange?.(false);
    },
    [onDirtyChange],
  );

  function update(key, value) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function updateCookie(key, value) {
    setDraft((prev) => ({
      ...prev,
      cookies: { ...(prev.cookies || {}), [key]: value },
    }));
  }

  function updateTikhub(key, value) {
    setDraft((prev) => ({
      ...prev,
      tikhub: { ...(prev.tikhub || {}), [key]: value },
    }));
  }

  async function choosePath() {
    const selected = await window.desktop.chooseDirectory();
    if (selected) update("path", selected);
  }

  async function save() {
    if (!hasUnsavedChanges) return;
    const next = await window.desktop.writeSettings(draft);
    setSettings(next);
    setSaved("已保存");
    window.setTimeout(() => setSaved(""), 3500);
  }

  async function exportLogs() {
    setExportingLogs(true);
    setSaved("");
    try {
      const result = await window.desktop.exportLogs();
      if (!result?.canceled) {
        setSaved(`日志已导出：${result.path}`);
      }
    } catch (error) {
      setSaved(error instanceof Error ? `日志导出失败：${error.message}` : "日志导出失败。");
    } finally {
      setExportingLogs(false);
      window.setTimeout(() => setSaved(""), 5000);
    }
  }

  async function exportLiveMonitors() {
    setExportingMonitors(true);
    setSaved("");
    try {
      const data = await api("/api/v1/live-monitors");
      const monitors = Array.isArray(data.monitors) ? data.monitors : [];
      const exported = {
        exported_at: new Date().toISOString(),
        count: monitors.length,
        monitors,
      };
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const result = await window.desktop.saveTextFile({
        title: "导出监控账号",
        defaultPath: `直播监控账号-${stamp}.json`,
        filters: [{ name: "JSON 文件", extensions: ["json"] }],
        content: `${JSON.stringify(exported, null, 2)}\n`,
      });
      if (!result?.canceled) {
        setSaved(`已导出 ${monitors.length} 个监控账号：${result.path}`);
      }
    } catch (error) {
      setSaved(error instanceof Error ? `导出失败：${error.message}` : "导出失败。");
    } finally {
      setExportingMonitors(false);
      window.setTimeout(() => setSaved(""), 5000);
    }
  }

  async function importLiveMonitors() {
    setImportingMonitors(true);
    setSaved("");
    try {
      const file = await window.desktop.openTextFile({
        title: "导入监控账号",
        filters: [{ name: "JSON 文件", extensions: ["json"] }],
      });
      if (file?.canceled) return;
      const payload = JSON.parse(file.content || "{}");
      const rows = Array.isArray(payload) ? payload : payload.monitors;
      const monitors = Array.isArray(rows) ? rows : [];
      if (monitors.length === 0) {
        setSaved("导入失败：文件里没有监控账号。");
        return;
      }

      let imported = 0;
      let skipped = 0;
      let failed = 0;
      for (const monitor of monitors) {
        const profileUrl = String(monitor?.profile_url || "").trim();
        if (!profileUrl) {
          failed += 1;
          continue;
        }
        try {
          await api("/api/v1/live-monitors", {
            method: "POST",
            body: JSON.stringify({
              profile_url: profileUrl,
              interval_seconds: Number(monitor.interval_seconds || 60),
              live_max_duration_seconds: Number(monitor.live_max_duration_seconds || 0),
              live_idle_timeout_seconds: Number(monitor.live_idle_timeout_seconds || 30),
              live_mp4_mode: monitor.live_mp4_mode || "fast",
              live_mp4_output: monitor.live_mp4_output || "full",
            }),
          });
          imported += 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("已经在监控列表")) {
            skipped += 1;
          } else {
            failed += 1;
          }
        }
      }

      setSaved(`导入完成：新增 ${imported} 个，跳过 ${skipped} 个，失败 ${failed} 个。`);
    } catch (error) {
      setSaved(error instanceof Error ? `导入失败：${error.message}` : "导入失败。");
    } finally {
      setImportingMonitors(false);
      window.setTimeout(() => setSaved(""), 7000);
    }
  }

  async function handleRefreshCookieStatus() {
    if (refreshingCookie) return;
    setRefreshingCookie(true);
    const startedAt = Date.now();
    try {
      await refreshCookieStatus();
    } finally {
      const remaining = Math.max(0, 500 - (Date.now() - startedAt));
      window.setTimeout(() => setRefreshingCookie(false), remaining);
    }
  }

  async function runAuthAction(action, task) {
    if (authAction) return;
    setAuthFeedback(null);
    setAuthAction(action);
    const startedAt = Date.now();
    try {
      await task();
      setAuthFeedback(action === "login" ? "login" : "logout");
      window.setTimeout(() => setAuthFeedback(null), 1400);
    } finally {
      const remaining = Math.max(0, 520 - (Date.now() - startedAt));
      window.setTimeout(() => setAuthAction(null), remaining);
    }
  }

  const loginBusy = authAction === "login";
  const logoutBusy = authAction === "logout";
  const loginDone = authFeedback === "login";
  const logoutDone = authFeedback === "logout";
  const liveConcurrentRecordings = Number(draft.live_max_concurrent_recordings ?? 2);

  return (
    <section className="panel settings-grid">
      <div className="settings-card wide">
        <div className="section-kicker">文件</div>
        <label>下载目录</label>
        <div className="inline-control">
          <input value={draft.path || ""} onChange={(event) => update("path", event.target.value)} />
          <button className="button ghost" type="button" onClick={choosePath}>
            <FolderOpen size={16} />
            选择
          </button>
        </div>
      </div>

      <div className="settings-card">
        <div className="section-kicker">性能</div>
        <label>并发数</label>
        <input
          type="number"
          min="1"
          max="20"
          value={draft.thread || 5}
          onChange={(event) => update("thread", Number(event.target.value))}
        />
        <label>重试次数</label>
        <input
          type="number"
          min="0"
          max="10"
          value={draft.retry_times || 3}
          onChange={(event) => update("retry_times", Number(event.target.value))}
        />
        <label>默认视频质量</label>
        <select
          value={draft.video_quality || "highest"}
          onChange={(event) => update("video_quality", event.target.value)}
        >
          <option value="highest">最高画质</option>
          <option value="1080p">1080P</option>
          <option value="720p">720P</option>
          <option value="540p">540P</option>
        </select>
      </div>

      <div className="settings-card">
        <div className="section-kicker">附加资源</div>
        {[
          ["music", "下载音乐"],
          ["cover", "下载封面"],
          ["avatar", "下载头像"],
          ["json", "保存元数据"],
        ].map(([key, label]) => (
          <label className="check" key={key}>
            <input
              type="checkbox"
              checked={draft[key] === true}
              onChange={(event) => update(key, event.target.checked)}
            />
            {label}
          </label>
        ))}
      </div>

      <div className="settings-card wide">
        <div className="section-kicker">搜索</div>
        <div className="live-settings-grid">
          <label>
            搜索来源
            <select
              value={draft.search_provider || "local"}
              onChange={(event) => update("search_provider", event.target.value)}
            >
              <option value="local">本地搜索</option>
              <option value="tikhub">TikHub 搜索</option>
            </select>
          </label>
          <label>
            TikHub API Key
            <input
              type="password"
              value={draft.tikhub?.api_key || ""}
              onChange={(event) => updateTikhub("api_key", event.target.value)}
              placeholder="选择 TikHub 搜索时填写"
            />
          </label>
          <p className="settings-help">
            默认使用本地搜索；切换 TikHub 搜索时会使用这里保存的 API Key。
          </p>
        </div>
      </div>

      <div className="settings-card wide">
        <div className="section-kicker">直播</div>
        <div className="live-settings-grid">
          <label>
            最长录制
            <select
              value={draft.live_max_duration_seconds ?? 0}
              onChange={(event) => update("live_max_duration_seconds", Number(event.target.value))}
            >
              <option value={0}>直到下播</option>
              <option value={1800}>30 分钟</option>
              <option value={3600}>1 小时</option>
              <option value={7200}>2 小时</option>
              <option value={14400}>4 小时</option>
            </select>
          </label>
          <label>
            断流停止
            <select
              value={draft.live_idle_timeout_seconds ?? 30}
              onChange={(event) => update("live_idle_timeout_seconds", Number(event.target.value))}
            >
              <option value={15}>15 秒</option>
              <option value={30}>30 秒</option>
              <option value={60}>60 秒</option>
              <option value={120}>120 秒</option>
            </select>
          </label>
          <label>
            同时录制直播间
            <input
              type="number"
              min="1"
              max="20"
              step="1"
              value={draft.live_max_concurrent_recordings ?? 2}
              onChange={(event) => {
                const value = Number(event.target.value);
                update("live_max_concurrent_recordings", Number.isFinite(value) ? value : 2);
              }}
            />
            {liveConcurrentRecordings > 5 && (
              <small className="field-warning">高并发可能导致断流、磁盘压力或触发平台限制。</small>
            )}
          </label>
          <label>
            MP4 生成方式
            <select
              value={draft.live_mp4_mode || "fast"}
              onChange={(event) => update("live_mp4_mode", event.target.value)}
            >
              <option value="fast">快速转 MP4（推荐）</option>
              <option value="compatible">兼容转 MP4</option>
            </select>
          </label>
          <label>
            MP4 输出方式
            <select
              value={draft.live_mp4_output || "full"}
              onChange={(event) => update("live_mp4_output", event.target.value)}
            >
              <option value="full">多段合成 1 个完整 MP4（推荐）</option>
              <option value="segments">每段生成 1 个 MP4</option>
            </select>
          </label>
          <div className="live-settings-actions">
            <button
              className="button ghost compact"
              type="button"
              onClick={exportLiveMonitors}
              disabled={exportingMonitors}
            >
              {exportingMonitors ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
              {exportingMonitors ? "导出中" : "导出监控账号"}
            </button>
            <button
              className="button ghost compact"
              type="button"
              onClick={importLiveMonitors}
              disabled={importingMonitors}
            >
              {importingMonitors ? <Loader2 size={14} className="spin" /> : <ClipboardPaste size={14} />}
              {importingMonitors ? "导入中" : "导入监控账号"}
            </button>
          </div>
          <p className="settings-help">
            同时录制数控制直播专用通道，保存后重启应用生效；快速模式不重新编码。
          </p>
        </div>
      </div>

      <div className="settings-card wide">
        <div className="section-kicker">Cookie</div>
        <div className="cookie-toolbar">
          <p className="muted">
            {cookieStatus?.logged_in
              ? `已登录，后端可用 Cookie 字段 ${cookieStatus.count || 0} 个。`
              : "需要主页、喜欢、收藏等登录数据时，可直接登录账号自动获取 Cookie。"}
          </p>
          <div className="cookie-actions">
            <button className="button ghost" type="button" onClick={handleRefreshCookieStatus} disabled={refreshingCookie}>
              <RefreshCw size={16} className={refreshingCookie ? "spin" : ""} />
              {refreshingCookie ? "刷新中" : "刷新"}
            </button>
            <button
              className={`button ghost action-button ${loginBusy ? "is-busy" : ""} ${loginDone ? "is-confirmed" : ""}`}
              type="button"
              onClick={() => runAuthAction("login", login)}
              disabled={!!authAction}
            >
              {loginDone ? <CheckCircle2 size={16} /> : <LogIn size={16} />}
              {loginBusy ? "登录中" : loginDone ? "已完成" : "登录账号"}
            </button>
            <button
              className={`button ghost action-button ${logoutBusy ? "is-busy" : ""} ${logoutDone ? "is-confirmed" : ""}`}
              type="button"
              onClick={() => runAuthAction("logout", logout)}
              disabled={!!authAction}
            >
              {logoutDone ? <CheckCircle2 size={16} /> : <LogOut size={16} />}
              {logoutBusy ? "退出中" : logoutDone ? "已退出" : "退出"}
            </button>
          </div>
        </div>
        {loginMessage && <div className="notice compact">{loginMessage}</div>}
        {cookieStatus?.abilities && (
          <div className="ability-grid">
            <AbilityBadge ability={cookieStatus.abilities.basic} />
            <AbilityBadge ability={cookieStatus.abilities.profile} />
            <AbilityBadge ability={cookieStatus.abilities.private_modes} />
          </div>
        )}
        <div className="cookie-grid">
          {["ttwid", "passport_csrf_token", "sessionid_ss", "sid_guard", "odin_tt", "msToken"].map((key) => (
            <label key={key}>
              {key}
              <input
                value={(draft.cookies || {})[key] || ""}
                onChange={(event) => updateCookie(key, event.target.value)}
                placeholder={key}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="settings-card wide">
        <div className="section-kicker">问题诊断</div>
        <div className={`health settings-health ${health.ok ? "ok" : "bad"}`}>
          <ShieldCheck size={18} />
          <div>
            <strong>{health.ok ? "后端已连接" : "后端连接中"}</strong>
            <span>{health.message}</span>
          </div>
        </div>
        <div className="diagnostic-toolbar">
          <p className="muted">
            遇到登录、录制或下载异常时，可导出日志压缩包用于问题分析。
          </p>
          <button className="button ghost" type="button" onClick={exportLogs} disabled={exportingLogs}>
            <FolderOpen size={16} />
            {exportingLogs ? "正在导出" : "导出日志 ZIP"}
          </button>
        </div>
      </div>

      {hasUnsavedChanges && (
        <div className="settings-actions is-dirty">
          <span className="settings-save-state">有未保存的更改</span>
          <button className="button primary" type="button" onClick={save}>
            <CheckCircle2 size={17} />
            保存更改
          </button>
        </div>
      )}
    </section>
  );
}

function LogsPanel({ logs }) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <div className="section-kicker">后台日志</div>
          <h2>运行输出</h2>
        </div>
      </div>
      <pre className="logs">{logs.length ? logs.join("") : "后台启动中..."}</pre>
    </section>
  );
}

function App() {
  const [tab, setTab] = useState("me");
  const [settings, setSettings] = useState(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [libraryItems, setLibraryItems] = useState([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [logs, setLogs] = useState([]);
  const [health, setHealth] = useState({ ok: false, message: "正在启动服务" });
  const [cookieStatus, setCookieStatus] = useState(null);
  const [loginMessage, setLoginMessage] = useState("");

  const refreshJobs = async () => {
    try {
      const data = await api("/api/v1/jobs");
      const nextJobs = (data.jobs || []).slice().reverse();
      setJobs(nextJobs);
      return nextJobs;
    } catch {
      // backend may still be booting
      return null;
    }
  };

  const refreshLibrary = async () => {
    setLibraryLoading(true);
    try {
      const data = await api("/api/v1/library?limit=200");
      setLibraryItems(data.items || []);
    } catch {
      // library is empty or backend may still be booting
    } finally {
      setLibraryLoading(false);
    }
  };

  const checkHealth = async () => {
    try {
      await api("/api/v1/health");
      setHealth({ ok: true, message: "127.0.0.1 本地服务" });
    } catch {
      setHealth({ ok: false, message: "等待 Python 后端" });
    }
  };

  const refreshCookieStatus = async () => {
    try {
      const status = await api("/api/v1/cookies/status");
      setCookieStatus(status);
    } catch {
      // backend may still be booting
    }
  };

  const login = async () => {
    setLoginMessage("登录窗口已打开，请在窗口里完成账号登录。");
    try {
      const result = await window.desktop.openLogin();
      setSettings(await window.desktop.readSettings());
      await refreshCookieStatus();
      setLoginMessage(result.completed ? "登录成功，Cookie 已写入本地后端。" : "登录窗口已关闭。");
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const logout = async () => {
    await window.desktop.clearLogin();
    setSettings(await window.desktop.readSettings());
    await refreshCookieStatus();
    setLoginMessage("已清除本地登录状态。");
  };

  function switchTab(nextTab) {
    if (nextTab === tab) return;
    if (
      tab === "settings" &&
      settingsDirty &&
      !window.confirm("设置里还有未保存的更改，离开后这些改动不会生效。确定离开吗？")
    ) {
      return;
    }
    setTab(nextTab);
  }

  useEffect(() => {
    window.desktop.readSettings().then(setSettings);
    const offLog = window.desktop.onBackendLog((line) => {
      setLogs((prev) => [...prev.slice(-260), line]);
    });
    const offStopped = window.desktop.onBackendStopped(({ code }) => {
      setHealth({ ok: false, message: `后端已退出：${code ?? "unknown"}` });
    });
    return () => {
      offLog();
      offStopped();
    };
  }, []);

  usePolling(true, checkHealth, 2500);
  usePolling(true, refreshJobs, 2500);
  usePolling(true, refreshLibrary, 8000);
  usePolling(true, refreshCookieStatus, 5000);

  if (!settings) {
    return (
      <div className="boot">
        <Loader2 className="spin" />
        <span>加载工作台...</span>
      </div>
    );
  }

  return (
    <div className="app">
      <Sidebar tab={tab} setTab={switchTab} />
      <main className="content">
        {tab === "live" && (
          <LivePanel
            jobs={jobs}
            refreshJobs={refreshJobs}
            setTab={switchTab}
            settings={settings}
          />
        )}
        {tab === "download" && (
          <DownloadPanel
            jobs={jobs}
            refreshJobs={refreshJobs}
            setTab={switchTab}
            settings={settings}
          />
        )}
        <div className={`tab-view ${tab === "search" ? "active" : ""}`}>
          <SearchPanel refreshJobs={refreshJobs} setTab={switchTab} settings={settings} />
        </div>
        <div className={`tab-view ${tab === "me" ? "active" : ""}`}>
          <MyDouyinPanel
            settings={settings}
            cookieStatus={cookieStatus}
            login={login}
            refreshJobs={refreshJobs}
            setTab={switchTab}
            visible={tab === "me"}
            backendReady={health.ok}
          />
        </div>
        {tab === "history" && <JobsPanel jobs={jobs} refreshJobs={refreshJobs} />}
        {tab === "library" && (
          <LibraryPanel
            items={libraryItems}
            loading={libraryLoading}
            refreshLibrary={refreshLibrary}
            refreshJobs={refreshJobs}
            setTab={switchTab}
          />
        )}
        {tab === "settings" && (
          <SettingsPanel
            settings={settings}
            setSettings={setSettings}
            health={health}
            cookieStatus={cookieStatus}
            refreshCookieStatus={refreshCookieStatus}
            login={login}
            logout={logout}
            loginMessage={loginMessage}
            onDirtyChange={setSettingsDirty}
          />
        )}
        {tab === "lab" && <LabPanel />}
        {tab === "logs" && <LogsPanel logs={logs} />}
        <button
          className="button ghost action-button repo-link"
          type="button"
          onClick={() => window.desktop.openPath(settings.path)}
          title="打开下载目录"
        >
          <ExternalLink size={15} />
          下载目录
        </button>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
