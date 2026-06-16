const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const BACKEND_DIR = path.join(ROOT, "参考资料", "douyin-downloader");
const PYTHON = process.env.DOUYIN_PYTHON || "D:\\XSoft\\Python314\\python.exe";
const DEFAULT_PORT = 8765;

let mainWindow = null;
let backend = null;
let backendPort = DEFAULT_PORT;
const LOGIN_PARTITION = "persist:douyin-desktop-lite-login";
const REQUIRED_COOKIES = ["ttwid", "passport_csrf_token"];
const LOGIN_COOKIES = ["sessionid_ss", "sessionid", "sid_guard"];

function sendToMainWindow(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

async function appendRuntimeLog(line) {
  try {
    await fs.appendFile(
      path.join(app.getPath("userData"), "runtime.log"),
      `[${new Date().toISOString()}] ${line}\n`,
      "utf8",
    );
  } catch {
    // Logging must never block app startup.
  }
}

function userConfigPath() {
  return path.join(app.getPath("userData"), "config.yml");
}

function defaultDownloadPath() {
  return path.join(app.getPath("downloads"), "DouyinDownloads");
}

function yamlEscape(value) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function renderConfig(settings) {
  const downloadPath = settings.path || defaultDownloadPath();
  const thread = Number(settings.thread || 5);
  const retryTimes = Number(settings.retry_times || 3);
  const rateLimit = Number(settings.rate_limit || 2);
  const cookies = settings.cookies || {};
  const tikhub = settings.tikhub || {};

  return `link: []
path: "${yamlEscape(downloadPath)}"
music: ${settings.music !== false}
cover: ${settings.cover !== false}
avatar: ${settings.avatar === true}
json: ${settings.json === true}
video_quality: "${yamlEscape(settings.video_quality || "highest")}"
folderstyle: true
filename_template: "{date}_{title}_{id}"
folder_template: "{date}_{title}_{id}"
author_dir: "nickname"
download_pinned: false
mode:
  - post
number:
  post: ${Number(settings.number_post || 0)}
  like: 0
  allmix: 0
  mix: 0
  music: 0
  collect: 0
  collectmix: 0
increase:
  post: false
  like: false
  allmix: false
  mix: false
  music: false
thread: ${Number.isFinite(thread) ? thread : 5}
retry_times: ${Number.isFinite(retryTimes) ? retryTimes : 3}
rate_limit: ${Number.isFinite(rateLimit) ? rateLimit : 2}
proxy: "${yamlEscape(settings.proxy || "")}"
database: true
database_path: "${yamlEscape(path.join(app.getPath("userData"), "dy_downloader.db"))}"
progress:
  quiet_logs: true
browser_fallback:
  enabled: true
  headless: false
  max_scrolls: 80
  idle_rounds: 5
  wait_timeout_seconds: 120
comments:
  enabled: false
  include_replies: false
  max_comments: 0
  page_size: 20
search:
  provider: "${yamlEscape(settings.search_provider || "local")}"
tikhub:
  api_key: "${yamlEscape(tikhub.api_key || "")}"
live:
  max_duration_seconds: ${Number(settings.live_max_duration_seconds || 0)}
  chunk_size: 65536
  idle_timeout_seconds: ${Number(settings.live_idle_timeout_seconds || 30)}
  mp4_mode: "${yamlEscape(settings.live_mp4_mode || "fast")}"
server:
  max_jobs: 500
  job_ttl_seconds: 86400
cookies:
  msToken: "${yamlEscape(cookies.msToken || "")}"
  ttwid: "${yamlEscape(cookies.ttwid || "")}"
  odin_tt: "${yamlEscape(cookies.odin_tt || "")}"
  passport_csrf_token: "${yamlEscape(cookies.passport_csrf_token || "")}"
  sid_guard: "${yamlEscape(cookies.sid_guard || "")}"
  sessionid: "${yamlEscape(cookies.sessionid || "")}"
  sessionid_ss: "${yamlEscape(cookies.sessionid_ss || "")}"
  sid_tt: "${yamlEscape(cookies.sid_tt || "")}"
  uid_tt: "${yamlEscape(cookies.uid_tt || "")}"
  uid_tt_ss: "${yamlEscape(cookies.uid_tt_ss || "")}"
  passport_auth_status: "${yamlEscape(cookies.passport_auth_status || "")}"
  passport_auth_status_ss: "${yamlEscape(cookies.passport_auth_status_ss || "")}"
`;
}

async function readSettings() {
  const file = path.join(app.getPath("userData"), "settings.json");
  try {
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    return {
      live_mp4_mode: "fast",
      search_provider: "local",
      ...saved,
      tikhub: { api_key: "", ...(saved.tikhub || {}) },
    };
  } catch {
    return {
      path: defaultDownloadPath(),
      thread: 5,
      retry_times: 3,
      rate_limit: 2,
      video_quality: "highest",
      music: true,
      cover: true,
      avatar: false,
      json: true,
      number_post: 0,
      live_max_duration_seconds: 0,
      live_idle_timeout_seconds: 30,
      live_mp4_mode: "fast",
      search_provider: "local",
      tikhub: { api_key: "" },
      proxy: "",
      cookies: {},
    };
  }
}

async function writeSettings(settings) {
  await fs.mkdir(app.getPath("userData"), { recursive: true });
  await fs.writeFile(
    path.join(app.getPath("userData"), "settings.json"),
    JSON.stringify(settings, null, 2),
    "utf8",
  );
  await fs.writeFile(userConfigPath(), renderConfig(settings), "utf8");
}

async function ensureConfig() {
  const settings = await readSettings();
  await writeSettings(settings);
  return settings;
}

function startBackend() {
  if (backend) return;
  const args = [
    "run.py",
    "--serve",
    "--serve-host",
    "127.0.0.1",
    "--serve-port",
    String(backendPort),
    "--config",
    userConfigPath(),
  ];
  appendRuntimeLog(`starting backend: ${PYTHON} ${args.join(" ")}`);
  backend = spawn(PYTHON, args, {
    cwd: BACKEND_DIR,
    windowsHide: true,
    env: {
      ...process.env,
      PYTHONPATH: BACKEND_DIR,
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
    },
  });
  backend.stdout.on("data", (chunk) => {
    const line = chunk.toString("utf8");
    appendRuntimeLog(`stdout: ${line.trimEnd()}`);
    sendToMainWindow("backend:log", line);
  });
  backend.stderr.on("data", (chunk) => {
    const line = chunk.toString("utf8");
    appendRuntimeLog(`stderr: ${line.trimEnd()}`);
    sendToMainWindow("backend:log", line);
  });
  backend.on("error", (error) => {
    appendRuntimeLog(`spawn error: ${error.message}`);
    sendToMainWindow("backend:log", `spawn error: ${error.message}`);
  });
  backend.on("exit", (code) => {
    appendRuntimeLog(`backend exited: ${code}`);
    sendToMainWindow("backend:stopped", { code });
    backend = null;
  });
}

function chromeUserAgent() {
  return (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
  );
}

function mergeCookieArrays(...groups) {
  const best = new Map();
  for (const cookies of groups) {
    for (const cookie of cookies) {
      const previous = best.get(cookie.name);
      if (!previous || (cookie.expirationDate || 0) >= (previous.expirationDate || 0)) {
        best.set(cookie.name, cookie);
      }
    }
  }
  const out = {};
  for (const [name, cookie] of best) out[name] = cookie.value;
  return out;
}

async function collectDouyinCookies(loginSession) {
  const groups = await Promise.all([
    loginSession.cookies.get({ domain: ".douyin.com" }),
    loginSession.cookies.get({ domain: "www.douyin.com" }),
    loginSession.cookies.get({ domain: ".iesdouyin.com" }),
  ]);
  return mergeCookieArrays(...groups);
}

function hasUsefulCookies(cookies) {
  return (
    REQUIRED_COOKIES.every((key) => Boolean(cookies[key])) &&
    LOGIN_COOKIES.some((key) => Boolean(cookies[key]))
  );
}

function showEditorContextMenu(webContents, params) {
  if (!params.isEditable) return;
  const { editFlags } = params;
  Menu.buildFromTemplate([
    {
      label: "复制",
      role: "copy",
      enabled: editFlags.canCopy,
    },
    {
      label: "粘贴",
      role: "paste",
      enabled: editFlags.canPaste,
    },
    {
      label: "删除",
      role: "delete",
      enabled: editFlags.canDelete,
    },
    { type: "separator" },
    {
      label: "全选",
      role: "selectAll",
      enabled: editFlags.canSelectAll,
    },
  ]).popup({ window: BrowserWindow.fromWebContents(webContents) });
}

async function persistCookiesToSettings(cookies) {
  const settings = await readSettings();
  const next = {
    ...settings,
    cookies: {
      ...(settings.cookies || {}),
      ...cookies,
    },
  };
  await writeSettings(next);
  return next;
}

async function postCookiesToBackend(cookies) {
  const response = await fetch(`http://127.0.0.1:${backendPort}/api/v1/cookies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cookies }),
  });
  if (!response.ok) {
    throw new Error(`POST /api/v1/cookies failed: ${response.status}`);
  }
  return response.json();
}

async function openLoginWindow() {
  const loginSession = session.fromPartition(LOGIN_PARTITION);
  loginSession.setUserAgent(chromeUserAgent());

  const win = new BrowserWindow({
    width: 540,
    height: 760,
    parent: mainWindow || undefined,
    modal: false,
    title: "登录抖音",
    autoHideMenuBar: true,
    webPreferences: {
      partition: LOGIN_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.webContents.setUserAgent(chromeUserAgent());

  let completed = false;
  let inFlight = false;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      try {
        loginSession.cookies.off("changed", listener);
      } catch {
        // ignore
      }
    };

    const finish = (payload) => {
      cleanup();
      resolve(payload);
      if (!win.isDestroyed()) win.close();
    };

    const listener = () => {
      if (completed || inFlight) return;
      inFlight = true;
      collectDouyinCookies(loginSession)
        .then(async (cookies) => {
          if (!hasUsefulCookies(cookies) || completed) return;
          const status = await postCookiesToBackend(cookies);
          await persistCookiesToSettings(cookies);
          completed = true;
          finish({ completed: true, status });
        })
        .catch((error) => {
          appendRuntimeLog(`login cookie post failed: ${error.message}`);
        })
        .finally(() => {
          inFlight = false;
        });
    };

    loginSession.cookies.on("changed", listener);
    const pollId = setInterval(listener, 1500);
    win.on("closed", () => {
      clearInterval(pollId);
      cleanup();
      resolve({ completed });
    });
    win.loadURL("https://www.douyin.com/", { userAgent: chromeUserAgent() }).catch((error) => {
      clearInterval(pollId);
      cleanup();
      reject(error);
    });
  });
}

async function createWindow() {
  await ensureConfig();
  startBackend();

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 940,
    minHeight: 620,
    title: "Douyin Desktop Lite",
    backgroundColor: "#111316",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  mainWindow.webContents.on("context-menu", (event, params) => {
    event.preventDefault();
    showEditorContextMenu(mainWindow.webContents, params);
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    await mainWindow.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }
}

ipcMain.handle("app:backendInfo", () => ({
  baseUrl: `http://127.0.0.1:${backendPort}`,
  configPath: userConfigPath(),
  backendDir: BACKEND_DIR,
  running: Boolean(backend),
}));

ipcMain.handle("settings:read", () => readSettings());
ipcMain.handle("settings:write", async (_event, settings) => {
  await writeSettings(settings);
  return readSettings();
});

ipcMain.handle("login:open", () => openLoginWindow());

ipcMain.handle("login:clear", async () => {
  const loginSession = session.fromPartition(LOGIN_PARTITION);
  await loginSession.clearStorageData();
  await loginSession.clearCache();
  const settings = await readSettings();
  await writeSettings({ ...settings, cookies: {} });
  try {
    const response = await fetch(`http://127.0.0.1:${backendPort}/api/v1/cookies`, {
      method: "DELETE",
    });
    return response.ok ? response.json() : { logged_in: false };
  } catch {
    return { logged_in: false };
  }
});

ipcMain.handle("dialog:chooseDirectory", async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    properties: ["openDirectory", "createDirectory"],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("shell:openPath", async (_event, targetPath) => {
  if (typeof targetPath !== "string" || !targetPath.trim()) return "invalid-path";
  return shell.openPath(targetPath);
});

ipcMain.handle("shell:openExternal", async (_event, url) => {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return "invalid-url";
  await shell.openExternal(url);
  return "ok";
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (backend) {
    backend.kill();
    backend = null;
  }
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
