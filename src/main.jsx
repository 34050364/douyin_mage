import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  FolderOpen,
  History,
  Heart,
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
  Terminal,
  Trash2,
  UserCircle,
  XCircle,
} from "lucide-react";
import "./styles.css";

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
  live_mp4_mode: "fast",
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
    async openPath() {
      return false;
    },
    async openExternal(url) {
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      return true;
    },
    async openLogin() {
      throw new Error("请在桌面程序中登录抖音。");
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
  };
}

const TABS = [
  { id: "me", label: "我的抖音", icon: UserCircle },
  { id: "live", label: "直播录制", icon: Radio },
  { id: "download", label: "下载", icon: Download },
  { id: "search", label: "搜索", icon: Search },
  { id: "history", label: "任务", icon: History },
  { id: "library", label: "作品库", icon: Library },
  { id: "settings", label: "设置", icon: Settings },
  { id: "logs", label: "日志", icon: Terminal },
];

function statusText(status) {
  return {
    pending: "等待中",
    running: "下载中",
    canceling: "正在停止",
    success: "完成",
    failed: "失败",
    canceled: "已停止",
  }[status] || status || "未知";
}

function statusIcon(status) {
  if (status === "success") return <CheckCircle2 size={16} />;
  if (status === "failed") return <XCircle size={16} />;
  if (status === "running" || status === "canceling") {
    return <Loader2 size={16} className="spin" />;
  }
  return <Activity size={16} />;
}

async function api(path, options = {}) {
  const info = await window.desktop.backendInfo();
  const response = await fetch(`${info.baseUrl}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (!response.ok) {
    const text = await response.text();
    try {
      const payload = JSON.parse(text);
      throw new Error(payload.detail || text);
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error(text);
      throw error;
    }
  }
  return response.json();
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

function Sidebar({ tab, setTab, health }) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">D</div>
        <div>
          <div className="brand-title">Douyin Lite</div>
          <div className="brand-subtitle">本地下载工作台</div>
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

      <div className={`health ${health.ok ? "ok" : "bad"}`}>
        <ShieldCheck size={18} />
        <div>
          <strong>{health.ok ? "后端已连接" : "后端连接中"}</strong>
          <span>{health.message}</span>
        </div>
      </div>
    </aside>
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
      setMessage("没有找到抖音链接");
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
          placeholder="粘贴抖音视频、图文、合集、主页或短链接。多个链接可换行。"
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

function liveJobStatusText(status) {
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
  const match = String(url).match(/live\.douyin\.com\/(\d+)/i);
  return match?.[1] || "";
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
      setMessage("请先输入并识别抖音直播间或主播主页");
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
          placeholder="粘贴直播间、主播主页、短链接或整段抖音分享文案"
          spellCheck={false}
        />
        <div className={`live-identify-result ${identified ? identified.kind : ""}`}>
          {loading === "identify" && (
            <>
              <Loader2 size={16} className="spin" />
              正在识别链接
            </>
          )}
          {!loading && !identified && !input.trim() && "等待粘贴抖音链接"}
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
          const monitor = monitors.find((item) => item.current_live_url === job.url);
          const title =
            job.progress?.author ||
            monitor?.nickname ||
            inferLiveAuthorFromFilename(parsedDetail.filename, roomId) ||
            (roomId ? `直播间 ${roomId}` : "抖音直播");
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
                <span>{liveJobStatusText(job.status)}</span>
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
    return [
      downloadModeText(options.mode),
      maxDuration > 0 ? `最多 ${Math.round(maxDuration / 60)} 分钟` : "直到主播下播",
      "30 分钟 / 2 GB 自动分段",
      mp4Mode,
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
          <h2>搜索抖音作品</h2>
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
                      打开抖音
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
        setMessage(error instanceof Error ? error.message : "这个任务还没有记录下载目录");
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
    };
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <div className="section-kicker">下载任务</div>
          <h2>最近任务</h2>
        </div>
        <button className="button ghost" type="button" onClick={handleRefreshJobs} disabled={refreshing}>
          <RefreshCw size={16} className={refreshing ? "spin" : ""} />
          {refreshing ? "刷新中" : "刷新"}
        </button>
      </div>
      {message && <div className="notice compact">{message}</div>}
      <div className="table">
        {jobs.length === 0 ? (
          <div className="empty">还没有任务。</div>
        ) : (
          jobs.map((job) => {
            const progress = progressInfo(job);
            const progressLabel =
              job.status === "canceling"
                ? `转码 ${progress.percent}%`
                : job.status === "canceled" && progress.percent === 100
                  ? "文件已保存"
                  : progress.total
                    ? `${progress.done}/${progress.total} · ${progress.percent}%`
                    : progress.detail || "准备中";
            return (
              <div
                className="job-row clickable"
                key={job.job_id}
                role="button"
                tabIndex={0}
                title={progress.outputDir ? `打开下载目录：${progress.outputDir}` : "打开下载目录"}
                onClick={() => openJobOutput(job)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openJobOutput(job);
                  }
                }}
              >
                <div className={`job-status ${job.status}`}>
                  {statusIcon(job.status)}
                  {job.options?.mode === "live" ? liveJobStatusText(job.status) : statusText(job.status)}
                </div>
                <div className="job-url" title={job.url}>
                  {job.url}
                </div>
                <div className="job-count">
                  {job.success}/{job.total || progress.total || 0}
                </div>
                <div className="job-actions">
                  <span className="job-time">{job.finished_at || job.started_at || job.created_at}</span>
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
                  {job.options && (
                    <div className="job-options">
                      {jobOptionsText(job.options)}
                    </div>
                  )}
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
                {progress.failures.length > 0 && (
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
      setMessage("这个记录没有可打开的抖音链接。");
      return;
    }
    await window.desktop.openExternal(item.source_url);
  }

  return (
    <section className="panel library-panel">
      <div className="panel-header">
        <div>
          <div className="section-kicker">本地作品</div>
          <h2>作品库</h2>
        </div>
        <button className="button ghost" type="button" onClick={refreshLibrary}>
          <RefreshCw size={16} className={loading ? "spin" : ""} />
          刷新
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
  const [active, setActive] = useState("posts");
  const [me, setMe] = useState(null);
  const [posts, setPosts] = useState([]);
  const [likes, setLikes] = useState([]);
  const [collections, setCollections] = useState([]);
  const [collectionItems, setCollectionItems] = useState([]);
  const [activeCollection, setActiveCollection] = useState(null);
  const [favoriteVideos, setFavoriteVideos] = useState([]);
  const [favoriteVideoSource, setFavoriteVideoSource] = useState("");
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

  async function loadLikes() {
    setLoading("likes");
    setMessage("");
    try {
      const data = await api("/api/v1/me/likes?limit=30");
      setMe(data.user || me);
      setLikes(data.items || []);
      markTabLoaded("likes");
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

  async function loadFavoriteVideos() {
    setLoading("favorite-videos");
    setMessage("");
    try {
      const data = await api("/api/v1/me/favorite-videos?limit=30");
      setMe(data.user || me);
      setFavoriteVideos(data.items || []);
      setFavoriteVideoSource(data.source || "");
      markTabLoaded("favorite-videos");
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

  async function downloadItems(items) {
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
            <strong>需要登录后使用我的抖音</strong>
            <span>{cookieStatus?.summary || "登录后可以刷新我的喜欢、收藏和收藏合集。"}</span>
          </div>
          <button className="button primary" type="button" onClick={login}>
            <LogIn size={16} />
            登录抖音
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
                <span>{likes.length} 个喜欢作品</span>
                <button className="button primary" type="button" disabled={!likes.length} onClick={() => downloadMine("like")}>
                  <Download size={15} />
                  下载我的喜欢
                </button>
              </div>
              {renderWorks(likes)}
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
                  {favoriteVideos.length} 个收藏视频
                  {favoriteVideoSource === "folders" ? " · 来自收藏夹聚合" : ""}
                </span>
                <button className="button primary" type="button" disabled={!favoriteVideos.length} onClick={() => downloadItems(favoriteVideos)}>
                  <Download size={15} />
                  下载当前列表
                </button>
              </div>
              {renderWorks(favoriteVideos)}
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

function SettingsPanel({
  settings,
  setSettings,
  cookieStatus,
  refreshCookieStatus,
  login,
  logout,
  loginMessage,
}) {
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState("");

  useEffect(() => setDraft(settings), [settings]);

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
    const next = await window.desktop.writeSettings(draft);
    setSettings(next);
    setSaved("已保存。重启应用后所有设置会随配置文件生效；下载目录等基础项当前任务也会读取。");
    window.setTimeout(() => setSaved(""), 3500);
  }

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
            MP4 生成方式
            <select
              value={draft.live_mp4_mode || "fast"}
              onChange={(event) => update("live_mp4_mode", event.target.value)}
            >
              <option value="fast">快速转 MP4（推荐）</option>
              <option value="compatible">兼容转 MP4</option>
            </select>
          </label>
          <p className="settings-help">
            快速模式不重新编码；如生成的 MP4 无法播放，请切换为兼容模式。
          </p>
        </div>
      </div>

      <div className="settings-card wide">
        <div className="section-kicker">Cookie</div>
        <div className="cookie-toolbar">
          <p className="muted">
            {cookieStatus?.logged_in
              ? `已登录，后端可用 Cookie 字段 ${cookieStatus.count || 0} 个。`
              : "需要主页、喜欢、收藏等登录数据时，可直接登录抖音自动获取 Cookie。"}
          </p>
          <div className="cookie-actions">
            <button className="button ghost" type="button" onClick={refreshCookieStatus}>
              <RefreshCw size={16} />
              刷新
            </button>
            <button className="button ghost" type="button" onClick={login}>
              <LogIn size={16} />
              登录抖音
            </button>
            <button className="button ghost" type="button" onClick={logout}>
              <LogOut size={16} />
              退出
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

      <div className="settings-actions">
        <button className="button primary" type="button" onClick={save}>
          <CheckCircle2 size={17} />
          保存设置
        </button>
        {saved && <span>{saved}</span>}
      </div>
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
    setLoginMessage("登录窗口已打开，请在窗口里完成抖音登录。");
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
      <Sidebar tab={tab} setTab={setTab} health={health} />
      <main className="content">
        {tab === "live" && (
          <LivePanel
            jobs={jobs}
            refreshJobs={refreshJobs}
            setTab={setTab}
            settings={settings}
          />
        )}
        {tab === "download" && (
          <DownloadPanel
            jobs={jobs}
            refreshJobs={refreshJobs}
            setTab={setTab}
            settings={settings}
          />
        )}
        <div className={`tab-view ${tab === "search" ? "active" : ""}`}>
          <SearchPanel refreshJobs={refreshJobs} setTab={setTab} settings={settings} />
        </div>
        <div className={`tab-view ${tab === "me" ? "active" : ""}`}>
          <MyDouyinPanel
            settings={settings}
            cookieStatus={cookieStatus}
            login={login}
            refreshJobs={refreshJobs}
            setTab={setTab}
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
            setTab={setTab}
          />
        )}
        {tab === "settings" && (
          <SettingsPanel
            settings={settings}
            setSettings={setSettings}
            cookieStatus={cookieStatus}
            refreshCookieStatus={refreshCookieStatus}
            login={login}
            logout={logout}
            loginMessage={loginMessage}
          />
        )}
        {tab === "logs" && <LogsPanel logs={logs} />}
        <button
          className="repo-link"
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
