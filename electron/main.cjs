const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createLogger } = require("./logger.cjs");

const ROOT = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, "..", "..");
const BACKEND_DIR = app.isPackaged
  ? path.join(process.resourcesPath, "backend")
  : path.join(ROOT, "参考资料", "douyin-downloader");
const PACKAGED_BACKEND = path.join(BACKEND_DIR, "douyin-backend.exe");
const PYTHON = process.env.DOUYIN_PYTHON || "D:\\XSoft\\Python314\\python.exe";
const DEFAULT_PORT = 8765;
const logger = createLogger({ app });
const mainLog = logger.child("main");

let mainWindow = null;
let livePreviewWindow = null;
let autoUnlikeWindow = null;
let autoUnlikeRun = null;
let autoUnfavoriteWindow = null;
let autoUnfavoriteRun = null;
let backend = null;
let backendPort = DEFAULT_PORT;
let forceCloseMainWindow = false;
const LOGIN_PARTITION = "persist:douyin-desktop-lite-login";
const REQUIRED_COOKIES = ["ttwid", "passport_csrf_token"];
const LOGIN_COOKIES = ["sessionid_ss", "sessionid", "sid_guard"];
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
}

function sendToMainWindow(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

function showExistingMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function appendRuntimeLog(line) {
  return mainLog.info(line);
}

function logError(scope, message, error, meta = {}) {
  logger.error(scope, message, { ...meta, error });
}

function registerIpcHandler(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    const start = Date.now();
    try {
      const result = await handler(event, ...args);
      logger.info("ipc", `${channel} completed`, { duration_ms: Date.now() - start });
      return result;
    } catch (error) {
      logError("ipc", `${channel} failed`, error, { duration_ms: Date.now() - start });
      throw error;
    }
  });
}

async function hasActiveLiveRecordings() {
  if (!backend) return false;
  try {
    const response = await fetch(`http://127.0.0.1:${backendPort}/api/v1/jobs`);
    if (!response.ok) return false;
    const data = await response.json();
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    return jobs.some((job) => {
      const status = String(job?.status || "");
      const mode = job?.options?.mode;
      return mode === "live" && ["pending", "running", "canceling"].includes(status);
    });
  } catch (error) {
    logError("window", "failed to check live recordings before close", error);
    return false;
  }
}

async function confirmCloseWithActiveLiveRecordings() {
  if (!mainWindow || mainWindow.isDestroyed()) return true;
  const active = await hasActiveLiveRecordings();
  if (!active) return true;
  const choice = dialog.showMessageBoxSync(mainWindow, {
    type: "warning",
    buttons: ["继续录制", "关闭并停止录制"],
    defaultId: 0,
    cancelId: 0,
    title: "直播正在录制",
    message: "当前还有直播正在录制。",
    detail: "关闭应用会停止正在录制的直播任务。要继续关闭吗？",
    noLink: true,
  });
  return choice === 1;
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

function timestampForExport(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-");
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendAutoUnlikeProgress(payload) {
  const next = {
    running: Boolean(autoUnlikeRun && !autoUnlikeRun.finished),
    ...payload,
  };
  sendToMainWindow("lab:autoUnlike:progress", next);
  logger.info("lab", "auto unlike progress", next);
}

function sendAutoUnfavoriteProgress(payload) {
  const next = {
    running: Boolean(autoUnfavoriteRun && !autoUnfavoriteRun.finished),
    ...payload,
  };
  sendToMainWindow("lab:autoUnfavorite:progress", next);
  logger.info("lab", "auto unfavorite progress", next);
}

function normalizeAutoUnlikeOptions(options = {}) {
  const total = clampNumber(options.total, 1, 200, 20);
  const speed = options.speed === "slow" ? "slow" : "normal";
  return {
    total,
    speed,
    likeDelayMs: speed === "slow" ? 1100 : 750,
    nextDelayMs: speed === "slow" ? 2600 : 1700,
  };
}

async function sendKeyToWindow(win, keyCode) {
  if (!win || win.isDestroyed()) throw new Error("自动化窗口已关闭");
  win.focus();
  win.webContents.focus();
  win.webContents.sendInputEvent({ type: "keyDown", keyCode });
  await sleep(35);
  win.webContents.sendInputEvent({ type: "keyUp", keyCode });
}

async function sendMouseClickToWindow(win, x, y) {
  if (!win || win.isDestroyed()) throw new Error("自动化窗口已关闭");
  win.focus();
  win.webContents.focus();
  const point = { x: Math.round(x), y: Math.round(y) };
  win.webContents.sendInputEvent({ type: "mouseMove", ...point });
  await sleep(35);
  win.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
  await sleep(55);
  win.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
}

async function getCurrentWorkSignature(win) {
  if (!win || win.isDestroyed()) throw new Error("自动化窗口已关闭");
  const signature = await win.webContents.executeJavaScript(
    `(() => {
      function visibleScore(element) {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        if (rect.width < 80 || rect.height < 80) return 0;
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity || 1) === 0) return 0;
        return rect.width * rect.height;
      }
      const videos = Array.from(document.querySelectorAll("video"))
        .map((element) => ({
          src: element.currentSrc || element.src || "",
          poster: element.poster || "",
          score: visibleScore(element)
        }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);
      const activeVideo = videos[0] || {};
      return {
        href: location.href,
        videoSrc: activeVideo.src || "",
        poster: activeVideo.poster || "",
        title: document.title || ""
      };
    })()`,
    true,
  );
  const key = [signature?.href, signature?.videoSrc, signature?.poster, signature?.title].filter(Boolean).join("|");
  return { ...signature, key };
}

function safeWorkSignature(signature) {
  if (!signature) return null;
  const safeVideo = (() => {
    try {
      const parsed = new URL(signature.videoSrc || "");
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return signature.videoSrc ? "[video-src]" : "";
    }
  })();
  return {
    href: signature.href || "",
    video: safeVideo,
    hasPoster: Boolean(signature.poster),
    title: signature.title || "",
  };
}

async function waitForWorkChange(win, previousSignature, timeoutMs) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    await sleep(300);
    const next = await getCurrentWorkSignature(win);
    if (next.key && previousSignature?.key && next.key !== previousSignature.key) {
      return { changed: true, signature: next };
    }
    if (next.key && !previousSignature?.key) {
      return { changed: true, signature: next };
    }
  }
  return { changed: false, signature: await getCurrentWorkSignature(win).catch(() => null) };
}

async function clickFirstLikedWork(win) {
  if (!win || win.isDestroyed()) throw new Error("自动化窗口已关闭");
  const result = await win.webContents.executeJavaScript(
    `(() => {
      const selectors = [
        'a[href*="/video/"]',
        'a[href*="/note/"]',
        '[data-e2e*="user-post"] a[href]',
        '[class*="like"] a[href]',
        '[class*="video"] a[href]'
      ];
      const links = [];
      for (const selector of selectors) {
        for (const element of document.querySelectorAll(selector)) {
          const href = String(element.href || element.getAttribute("href") || "");
          if (!href || href.includes("javascript:")) continue;
          const rect = element.getBoundingClientRect();
          if (rect.width < 24 || rect.height < 24) continue;
          if (rect.bottom <= 0 || rect.right <= 0) continue;
          links.push({ element, top: rect.top, left: rect.left, href });
        }
      }
      links.sort((a, b) => (a.top - b.top) || (a.left - b.left));
      const first = links[0]?.element;
      if (!first) return { ok: false, reason: "not-found", href: location.href };
      first.scrollIntoView({ block: "center", inline: "center" });
      first.click();
      return { ok: true, href: links[0].href };
    })()`,
    true,
  );
  return result;
}

async function clickFirstCollectedWork(win) {
  if (!win || win.isDestroyed()) throw new Error("自动化窗口已关闭");
  const result = await win.webContents.executeJavaScript(
    `(() => {
      const selectors = [
        'a[href*="/video/"]',
        'a[href*="/note/"]',
        '[data-e2e*="user-post"] a[href]',
        '[class*="collect"] a[href]',
        '[class*="favorite"] a[href]',
        '[class*="video"] a[href]'
      ];
      const links = [];
      for (const selector of selectors) {
        for (const element of document.querySelectorAll(selector)) {
          const href = String(element.href || element.getAttribute("href") || "");
          if (!href || href.includes("javascript:")) continue;
          const rect = element.getBoundingClientRect();
          if (rect.width < 24 || rect.height < 24) continue;
          if (rect.bottom <= 0 || rect.right <= 0) continue;
          links.push({ element, top: rect.top, left: rect.left, href });
        }
      }
      links.sort((a, b) => (a.top - b.top) || (a.left - b.left));
      const first = links[0]?.element;
      if (!first) return { ok: false, reason: "not-found", href: location.href };
      first.scrollIntoView({ block: "center", inline: "center" });
      first.click();
      return { ok: true, href: links[0].href };
    })()`,
    true,
  );
  return result;
}

async function clickActiveFavoriteButton(win) {
  if (!win || win.isDestroyed()) throw new Error("自动化窗口已关闭");
  const target = await win.webContents.executeJavaScript(
    `(() => {
      function visible(element) {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width >= 18 && rect.height >= 18 &&
          rect.bottom > 0 && rect.right > 0 &&
          rect.top >= 0 && rect.left >= 0 &&
          rect.bottom <= window.innerHeight && rect.right <= window.innerWidth &&
          style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0;
      }
      function textFor(element) {
        return [
          element.innerText,
          element.textContent,
          element.getAttribute("aria-label"),
          element.getAttribute("title"),
          element.getAttribute("data-e2e"),
          element.getAttribute("aria-pressed"),
          element.className,
          element.outerHTML
        ].filter(Boolean).join(" ");
      }
      function insideFavoriteFolderDialog(element) {
        let current = element;
        for (let depth = 0; current && depth < 8; depth += 1) {
          const text = (current.innerText || current.textContent || "").replace(/\\s+/g, " ").trim();
          if (text.includes("选择收藏夹") && text.includes("保存")) return true;
          current = current.parentElement;
        }
        return false;
      }
      function actionable(element) {
        let current = element;
        for (let depth = 0; current && depth < 5; depth += 1) {
          if (current.matches?.('button,[role="button"],a,[tabindex]')) return current;
          current = current.parentElement;
        }
        return element;
      }
      function activeByStyle(element) {
        const nodes = [element, ...Array.from(element.querySelectorAll("*")).slice(0, 20)];
        return nodes.some((node) => {
          const style = window.getComputedStyle(node);
          const value = [style.color, style.backgroundColor, style.fill, style.stroke].join(" ");
          return /rgb\\(255,\\s*(193|197|202|204|209|214|219|224|229|234|239|244|249)/.test(value) ||
            /rgb\\(255,\\s*(92|109|116|122|133|145|165)/.test(value);
        });
      }
      function clickLikeUser(element) {
        const rect = element.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const eventInit = {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: 1
        };
        for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
          element.dispatchEvent(new MouseEvent(type, eventInit));
        }
        return { x, y };
      }
      function detailCollectAction() {
        const bars = Array.from(document.querySelectorAll(".qdA58vDf"))
          .map((bar) => {
            const rect = bar.getBoundingClientRect();
            return { bar, rect, text: (bar.innerText || bar.textContent || "").replace(/\\s+/g, " ").trim() };
          })
          .filter((item) => item.rect.width > 120 && item.rect.height > 24 && item.text.includes("抢首评"));
        const bar = bars.sort((a, b) => b.rect.top - a.rect.top)[0]?.bar;
        const action = bar ? Array.from(bar.children)[2] : null;
        if (!action) return null;
        const rect = action.getBoundingClientRect();
        const html = action.outerHTML || "";
        const text = (action.innerText || action.textContent || "").replace(/\\s+/g, " ").trim();
        const hiddenState = document.querySelector('[data-e2e="video-player-collect"]')?.getAttribute("data-e2e-state") || "";
        const active = /\\bXktuQzEL\\b/.test(String(action.className || "")) || hiddenState === "video-player-is-collected";
        if (rect.width < 24 || rect.height < 24 || rect.bottom <= 0 || rect.right <= 0) return null;
        if (!active) {
          return {
            ok: false,
            reason: "favorite-button-not-active",
            href: location.href,
            matchedText: text,
            source: "detail-actions",
            rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
            state: hiddenState,
            className: String(action.className || ""),
            html: html.slice(0, 160)
          };
        }
        return {
          ok: true,
          href: location.href,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          matchedText: text,
          score: 120,
          explicitActive: true,
          source: "detail-actions",
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          state: hiddenState,
          className: String(action.className || "")
        };
      }
      const detailAction = detailCollectAction();
      if (detailAction) return detailAction;
      function candidateFrom(element, source) {
        const target = actionable(element);
        const rect = target.getBoundingClientRect();
        const text = textFor(target);
        const sourceText = textFor(element);
        const explicitActive = /已收藏|取消收藏|unfavorite|favorited|collected/i.test(text + " " + sourceText) ||
          target.getAttribute("aria-pressed") === "true" ||
          element.getAttribute("aria-pressed") === "true";
        const maybeFavorite = /收藏|favorite|collect|bookmark|star/i.test(text + " " + sourceText);
        const score =
          (explicitActive ? 90 : 0) +
          (maybeFavorite ? 35 : 0) +
          (activeByStyle(target) ? 12 : 0) +
          (rect.left > window.innerWidth * 0.52 ? 8 : 0) +
          (source === "keyword" ? 8 : 0) -
          (/(合集|收藏夹|音乐|搜索|关注|分享|评论|点赞|喜欢)/.test(text + " " + sourceText) && !/收藏/.test(text + " " + sourceText) ? 70 : 0);
        return {
          element: target,
          text: (text + " " + sourceText).trim(),
          score,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          explicitActive,
          maybeFavorite,
          source
        };
      }
      const keywordCandidates = Array.from(document.querySelectorAll('button,[role="button"],[aria-label],[title],[data-e2e],div,span,svg,use,path'))
        .filter(visible)
        .filter((element) => !insideFavoriteFolderDialog(element))
        .map((element) => candidateFrom(element, "keyword"))
        .filter((item) =>
          item.maybeFavorite &&
          item.score >= 45 &&
          item.width >= 18 &&
          item.height >= 18 &&
          item.width <= 180 &&
          item.height <= 180 &&
          item.left > window.innerWidth * 0.62 &&
          item.top > window.innerHeight * 0.28 &&
          item.top < window.innerHeight - 80
        );

      const rightRailCandidates = Array.from(document.querySelectorAll('button,[role="button"],[tabindex],div,span'))
        .filter(visible)
        .filter((element) => !insideFavoriteFolderDialog(element))
        .map((element) => candidateFrom(element, "right-rail"))
        .filter((item) =>
          item.left > window.innerWidth * 0.55 &&
          item.top > 80 &&
          item.top < window.innerHeight - 80 &&
          item.width >= 28 &&
          item.height >= 28 &&
          item.width <= 140 &&
          item.height <= 140 &&
          !/(关注|头像|评论|分享|点赞|喜欢|作者|音乐|搜索)/.test(item.text)
        )
        .map((item) => ({ ...item, score: item.score + 8 }));

      const elements = [...keywordCandidates, ...rightRailCandidates]
        .sort((a, b) => b.score - a.score || b.left - a.left || a.top - b.top);
      const target = elements[0];
      if (!target) {
        const hiddenState = document.querySelector('[data-e2e="video-player-collect"]')?.getAttribute("data-e2e-state") || "";
        if (hiddenState === "video-player-is-collected") {
          const x = Math.max(80, window.innerWidth - 57);
          const y = Math.min(window.innerHeight - 90, Math.max(160, window.innerHeight * 0.572));
          return {
            ok: true,
            href: location.href,
            x,
            y,
            matchedText: "right rail fallback",
            score: 20,
            explicitActive: true,
            source: "right-rail-fallback",
            state: hiddenState,
            rect: { left: x - 24, top: y - 24, width: 48, height: 48 }
          };
        }
        return { ok: false, reason: "favorite-button-not-found", href: location.href };
      }
      return {
        ok: true,
        href: location.href,
        x: target.x,
        y: target.y,
        matchedText: String(target.text || "").slice(0, 120),
        score: target.score,
        explicitActive: target.explicitActive,
        source: target.source,
        rect: { left: target.left, top: target.top, width: target.width, height: target.height }
      };
    })()`,
    true,
  );
  if (!target?.ok) return target;
  await sendMouseClickToWindow(win, target.x, target.y);
  return { ...target, clicked: true };
}

async function getFavoriteCollectState(win) {
  if (!win || win.isDestroyed()) throw new Error("自动化窗口已关闭");
  return win.webContents.executeJavaScript(
    `(() => {
      function collectActionState() {
        const bars = Array.from(document.querySelectorAll(".qdA58vDf"))
          .map((bar) => {
            const rect = bar.getBoundingClientRect();
            return { bar, rect, text: (bar.innerText || bar.textContent || "").replace(/\\s+/g, " ").trim() };
          })
          .filter((item) => item.rect.width > 120 && item.rect.height > 24 && item.text.includes("抢首评"));
        const bar = bars.sort((a, b) => b.rect.top - a.rect.top)[0]?.bar;
        const action = bar ? Array.from(bar.children)[2] : null;
        if (!action) return null;
        const rect = action.getBoundingClientRect();
        const hiddenState = document.querySelector('[data-e2e="video-player-collect"]')?.getAttribute("data-e2e-state") || "";
        const className = String(action.className || "");
        const active = /\\bXktuQzEL\\b/.test(className) || hiddenState === "video-player-is-collected";
        return {
          found: true,
          active,
          href: location.href,
          source: "detail-actions",
          text: (action.innerText || action.textContent || "").replace(/\\s+/g, " ").trim(),
          state: hiddenState,
          className,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        };
      }
      const detailState = collectActionState();
      if (detailState) return detailState;
      const hidden = document.querySelector('[data-e2e="video-player-collect"]');
      const state = hidden?.getAttribute("data-e2e-state") || "";
      if (hidden) {
        return {
          found: true,
          active: state === "video-player-is-collected",
          href: location.href,
          source: "hidden-state",
          text: "",
          state,
          className: String(hidden.className || "")
        };
      }
      return { found: false, active: null, href: location.href, source: "not-found" };
    })()`,
    true,
  );
}

async function waitForFavoriteInactive(win, timeoutMs) {
  const startedAt = Date.now();
  let state = null;
  while (Date.now() - startedAt < timeoutMs) {
    await sleep(250);
    state = await getFavoriteCollectState(win).catch((error) => ({
      found: false,
      active: null,
      error: error instanceof Error ? error.message : String(error),
    }));
    if (state?.found && state.active === false) {
      return { inactive: true, state };
    }
  }
  return { inactive: false, state };
}

async function waitForFavoriteActive(win, timeoutMs) {
  const startedAt = Date.now();
  let state = null;
  while (Date.now() - startedAt < timeoutMs) {
    await sleep(300);
    state = await getFavoriteCollectState(win).catch((error) => ({
      found: false,
      active: null,
      error: error instanceof Error ? error.message : String(error),
    }));
    if (state?.found && state.active === true) {
      return { active: true, state };
    }
  }
  return { active: false, state };
}

async function waitForFavoriteStateReady(win, timeoutMs) {
  const startedAt = Date.now();
  let state = null;
  while (Date.now() - startedAt < timeoutMs) {
    await sleep(300);
    state = await getFavoriteCollectState(win).catch((error) => ({
      found: false,
      active: null,
      error: error instanceof Error ? error.message : String(error),
    }));
    if (state?.found && typeof state.active === "boolean") {
      return { ready: true, active: state.active, state };
    }
  }
  return { ready: false, active: null, state };
}

async function waitAndClickFirstWork(win, clickFirstWork, options = {}) {
  const {
    attempts = 12,
    delayMs = 1800,
    onAttempt = null,
  } = options;
  let clickResult = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    clickResult = await clickFirstWork(win);
    if (onAttempt) onAttempt(attempt + 1, clickResult);
    if (clickResult?.ok) break;
    await sendKeyToWindow(win, "Down").catch(() => {});
    await sleep(delayMs);
  }
  return clickResult;
}

async function runAutoUnfavorite(run, options) {
  const labSession = session.fromPartition(LOGIN_PARTITION);
  labSession.setUserAgent(chromeUserAgent());

  if (autoUnfavoriteWindow && !autoUnfavoriteWindow.isDestroyed()) {
    autoUnfavoriteWindow.close();
  }

  const win = new BrowserWindow({
    width: 980,
    height: 760,
    title: "实验室 - 自动取消收藏",
    autoHideMenuBar: true,
    show: true,
    webPreferences: {
      partition: LOGIN_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  autoUnfavoriteWindow = win;
  win.webContents.setUserAgent(chromeUserAgent());
  installLoginProtocolGuards(win, labSession);
  win.on("closed", () => {
    if (autoUnfavoriteWindow === win) autoUnfavoriteWindow = null;
    if (autoUnfavoriteRun === run && !run.finished) run.stopRequested = true;
  });

  const targetUrl = "https://www.douyin.com/user/self?showTab=favorite_collection";

  try {
    logger.info("lab", "auto unfavorite opening favorite list", { targetUrl, total: options.total, speed: options.speed });
    sendAutoUnfavoriteProgress({ status: "opening", completed: 0, total: options.total, message: "正在打开收藏列表" });
    await win.loadURL(targetUrl, { userAgent: chromeUserAgent() });
    await sleep(5000);

    if (run.stopRequested) throw new Error("已停止");
    sendAutoUnfavoriteProgress({ status: "selecting", completed: 0, total: options.total, message: "正在等待收藏列表加载" });
    const clickResult = await waitAndClickFirstWork(win, clickFirstCollectedWork, {
      attempts: 14,
      delayMs: 1800,
      onAttempt: (attempt, result) => {
        logger.info("lab", "auto unfavorite first work click attempt", { attempt, result });
        if (!result?.ok && attempt % 3 === 0) {
          sendAutoUnfavoriteProgress({
            status: "selecting",
            completed: 0,
            total: options.total,
            message: `正在等待收藏列表加载 (${attempt}/14)`,
          });
        }
      },
    });
    if (!clickResult?.ok) {
      throw new Error("没有找到可打开的收藏作品，请确认页面已登录且收藏列表可见。");
    }

    await sleep(2600);
    let skipped = 0;
    let completed = 0;
    while (completed < options.total) {
      if (run.stopRequested) break;
      const currentIndex = completed + 1;
      const beforeSignature = await getCurrentWorkSignature(win).catch(() => null);
      const readyResult = await waitForFavoriteStateReady(win, options.nextDelayMs + 2600);
      logger.info("lab", "auto unfavorite wait state before click", {
        index: currentIndex,
        completed,
        skipped,
        result: readyResult,
        work: safeWorkSignature(beforeSignature),
      });
      if (!readyResult.ready) {
        throw new Error("当前作品的收藏按钮还没有加载完成，已停止。");
      }
      if (readyResult.active === false) {
        skipped += 1;
        logger.info("lab", "auto unfavorite skip inactive work", {
          index: currentIndex,
          completed,
          skipped,
          state: readyResult.state,
          work: safeWorkSignature(beforeSignature),
        });
        sendAutoUnfavoriteProgress({
          status: "running",
          completed,
          total: options.total,
          message: `当前已未收藏，计入完成 ${currentIndex} / ${options.total}`,
        });
        completed += 1;
        run.completed = completed;
        if (completed >= options.total) break;
        await sendKeyToWindow(win, "Down");
        let skippedChange = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
        if (!skippedChange.changed && !run.stopRequested) {
          logger.warn("lab", "auto unfavorite inactive skip did not change after down, retrying once", {
            index: currentIndex,
            completed,
            skipped,
            before: safeWorkSignature(beforeSignature),
            after: safeWorkSignature(skippedChange.signature),
          });
          await sendKeyToWindow(win, "Down");
          skippedChange = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
        }
        if (!skippedChange.changed && !run.stopRequested) {
          throw new Error("跳过已未收藏作品时没有切到下一个，已停止。");
        }
        await sleep(options.speed === "slow" ? 1800 : 1300);
        continue;
      }
      sendAutoUnfavoriteProgress({
        status: "running",
        completed,
        total: options.total,
        message: `正在处理第 ${currentIndex} 个收藏`,
      });
      const clickFavoriteResult = await clickActiveFavoriteButton(win);
      logger.info("lab", "auto unfavorite click favorite", {
        index: currentIndex,
        completed,
        result: clickFavoriteResult,
        before: safeWorkSignature(beforeSignature),
      });
      if (!clickFavoriteResult?.ok) {
        throw new Error("没有识别到已收藏按钮，为避免误点已停止。");
      }
      let inactiveResult = await waitForFavoriteInactive(win, options.likeDelayMs + 1800);
      logger.info("lab", "auto unfavorite verify inactive", {
        index: currentIndex,
        completed,
        result: inactiveResult,
      });
      if (!inactiveResult.inactive && !run.stopRequested) {
        skipped += 1;
        logger.warn("lab", "auto unfavorite click did not change state, skipping work", {
          index: currentIndex,
          completed,
          skipped,
          state: inactiveResult.state,
          before: safeWorkSignature(beforeSignature),
        });
        sendAutoUnfavoriteProgress({
          status: "running",
          completed,
          total: options.total,
          message: `本作品未取消成功，计入完成 ${currentIndex} / ${options.total}`,
        });
        completed += 1;
        run.completed = completed;
        if (completed >= options.total) break;
        await sendKeyToWindow(win, "Down");
        let failedChange = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
        if (!failedChange.changed && !run.stopRequested) {
          logger.warn("lab", "auto unfavorite failed work did not change after down, retrying once", {
            index: currentIndex,
            completed,
            skipped,
            before: safeWorkSignature(beforeSignature),
            after: safeWorkSignature(failedChange.signature),
          });
          await sendKeyToWindow(win, "Down");
          failedChange = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
        }
        if (!failedChange.changed && !run.stopRequested) {
          throw new Error("跳过未取消成功作品时没有切到下一个，已停止。");
        }
        await sleep(options.speed === "slow" ? 1800 : 1300);
        continue;
      }
      if (!run.stopRequested) {
        await sleep(options.speed === "slow" ? 1800 : 1200);
        const stableState = await getFavoriteCollectState(win).catch((error) => ({
          found: false,
          active: null,
          error: error instanceof Error ? error.message : String(error),
        }));
        logger.info("lab", "auto unfavorite stable state check", {
          index: currentIndex,
          completed,
          state: stableState,
        });
        if (stableState?.found && stableState.active === true) {
          logger.warn("lab", "auto unfavorite became active again after verification", {
            index: currentIndex,
            completed,
            state: stableState,
          });
          skipped += 1;
          sendAutoUnfavoriteProgress({
            status: "running",
            completed,
            total: options.total,
            message: `本作品复查未取消成功，计入完成 ${currentIndex} / ${options.total}`,
          });
          completed += 1;
          run.completed = completed;
          if (completed >= options.total) break;
          await sendKeyToWindow(win, "Down");
          let unstableChange = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
          if (!unstableChange.changed && !run.stopRequested) {
            logger.warn("lab", "auto unfavorite unstable work did not change after down, retrying once", {
              index: currentIndex,
              completed,
              skipped,
              before: safeWorkSignature(beforeSignature),
              after: safeWorkSignature(unstableChange.signature),
            });
            await sendKeyToWindow(win, "Down");
            unstableChange = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
          }
          if (!unstableChange.changed && !run.stopRequested) {
            throw new Error("跳过复查未取消成功作品时没有切到下一个，已停止。");
          }
          await sleep(options.speed === "slow" ? 1800 : 1300);
          continue;
        }
      }
      completed += 1;
      run.completed = completed;
      sendAutoUnfavoriteProgress({
        status: "running",
        completed,
        total: options.total,
        message: `已处理 ${completed} / ${options.total}`,
      });
      if (completed >= options.total) break;
      if (run.stopRequested) break;
      logger.info("lab", "auto unfavorite key", { key: "Down", index: completed });
      await sendKeyToWindow(win, "Down");
      let changed = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
      if (!changed.changed && !run.stopRequested) {
        logger.warn("lab", "auto unfavorite work did not change after down, retrying once", {
          index: completed,
          before: safeWorkSignature(beforeSignature),
          after: safeWorkSignature(changed.signature),
        });
        await sendKeyToWindow(win, "Down");
        changed = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
      }
      if (!changed.changed && !run.stopRequested) {
        throw new Error("没有确认切换到下一个作品，为避免重复点击收藏按钮已停止。");
      }
      logger.info("lab", "auto unfavorite work changed", {
        index: completed,
        before: safeWorkSignature(beforeSignature),
        after: safeWorkSignature(changed.signature),
      });
      await sleep(options.speed === "slow" ? 1800 : 1300);
      sendAutoUnfavoriteProgress({
        status: "running",
        completed,
        total: options.total,
        message: `已切到下一个作品，已处理 ${completed} / ${options.total}`,
      });
    }

    run.finished = true;
    sendAutoUnfavoriteProgress({
      status: run.stopRequested ? "stopped" : "completed",
      completed: run.completed || options.total,
      total: options.total,
      running: false,
      message: run.stopRequested ? "已停止" : "执行完成",
    });
  } catch (error) {
    run.finished = true;
    const stopped = run.stopRequested || String(error?.message || "").includes("已停止");
    sendAutoUnfavoriteProgress({
      status: stopped ? "stopped" : "failed",
      completed: run.completed || 0,
      total: options.total,
      running: false,
      message: stopped ? "已停止" : error instanceof Error ? error.message : String(error),
    });
    if (!stopped) {
      logError("lab", "auto unfavorite failed", error);
    }
  } finally {
    if (autoUnfavoriteRun === run) autoUnfavoriteRun = null;
  }
}

async function runAutoUnlike(run, options) {
  const labSession = session.fromPartition(LOGIN_PARTITION);
  labSession.setUserAgent(chromeUserAgent());

  if (autoUnlikeWindow && !autoUnlikeWindow.isDestroyed()) {
    autoUnlikeWindow.close();
  }

  const win = new BrowserWindow({
    width: 980,
    height: 760,
    title: "实验室 - 自动取消点赞",
    autoHideMenuBar: true,
    show: true,
    webPreferences: {
      partition: LOGIN_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  autoUnlikeWindow = win;
  win.webContents.setUserAgent(chromeUserAgent());
  installLoginProtocolGuards(win, labSession);
  win.on("closed", () => {
    if (autoUnlikeWindow === win) autoUnlikeWindow = null;
    if (autoUnlikeRun === run && !run.finished) run.stopRequested = true;
  });

  const targetUrl = "https://www.douyin.com/user/self?showTab=like";

  try {
    logger.info("lab", "auto unlike opening like list", { targetUrl, total: options.total, speed: options.speed });
    sendAutoUnlikeProgress({ status: "opening", completed: 0, total: options.total, message: "正在打开喜欢列表" });
    await win.loadURL(targetUrl, { userAgent: chromeUserAgent() });
    await sleep(5000);

    if (run.stopRequested) throw new Error("已停止");
    sendAutoUnlikeProgress({ status: "selecting", completed: 0, total: options.total, message: "正在等待喜欢列表加载" });
    const clickResult = await waitAndClickFirstWork(win, clickFirstLikedWork, {
      attempts: 14,
      delayMs: 1800,
      onAttempt: (attempt, result) => {
        logger.info("lab", "auto unlike first work click attempt", { attempt, result });
        if (!result?.ok && attempt % 3 === 0) {
          sendAutoUnlikeProgress({
            status: "selecting",
            completed: 0,
            total: options.total,
            message: `正在等待喜欢列表加载 (${attempt}/14)`,
          });
        }
      },
    });
    if (!clickResult?.ok) {
      throw new Error("没有找到可打开的喜欢作品，请确认页面已登录且喜欢列表可见。");
    }

    await sleep(2600);
    if (run.stopRequested) throw new Error("已停止");
    logger.info("lab", "auto unlike key", { key: "CapsLock" });
    await sendKeyToWindow(win, "CapsLock");
    await sleep(250);

    for (let index = 0; index < options.total; index += 1) {
      if (run.stopRequested) break;
      const completed = index + 1;
      const beforeSignature = await getCurrentWorkSignature(win).catch(() => null);
      sendAutoUnlikeProgress({
        status: "running",
        completed: index,
        total: options.total,
        message: `正在处理第 ${completed} 个作品`,
      });
      logger.info("lab", "auto unlike key", {
        key: "Z",
        index: completed,
        before: safeWorkSignature(beforeSignature),
      });
      await sendKeyToWindow(win, "Z");
      await sleep(options.likeDelayMs + Math.floor(Math.random() * 260));
      run.completed = completed;
      sendAutoUnlikeProgress({
        status: "running",
        completed,
        total: options.total,
        message: `已处理 ${completed} / ${options.total}`,
      });
      if (completed >= options.total) break;
      if (run.stopRequested) break;
      logger.info("lab", "auto unlike key", { key: "Down", index: completed });
      await sendKeyToWindow(win, "Down");
      let changed = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
      if (!changed.changed && !run.stopRequested) {
        logger.warn("lab", "auto unlike work did not change after down, retrying once", {
          index: completed,
          before: safeWorkSignature(beforeSignature),
          after: safeWorkSignature(changed.signature),
        });
        await sendKeyToWindow(win, "Down");
        changed = await waitForWorkChange(win, beforeSignature, options.nextDelayMs + 2200);
      }
      if (!changed.changed && !run.stopRequested) {
        throw new Error("没有确认切换到下一个作品，为避免重新点赞已停止。");
      }
      logger.info("lab", "auto unlike work changed", {
        index: completed,
        before: safeWorkSignature(beforeSignature),
        after: safeWorkSignature(changed.signature),
      });
      sendAutoUnlikeProgress({
        status: "running",
        completed,
        total: options.total,
        message: `已切到下一个作品，已处理 ${completed} / ${options.total}`,
      });
    }

    run.finished = true;
    sendAutoUnlikeProgress({
      status: run.stopRequested ? "stopped" : "completed",
      completed: run.completed || options.total,
      total: options.total,
      running: false,
      message: run.stopRequested ? "已停止" : "执行完成",
    });
  } catch (error) {
    run.finished = true;
    const stopped = run.stopRequested || String(error?.message || "").includes("已停止");
    sendAutoUnlikeProgress({
      status: stopped ? "stopped" : "failed",
      completed: run.completed || 0,
      total: options.total,
      running: false,
      message: stopped ? "已停止" : error instanceof Error ? error.message : String(error),
    });
    if (!stopped) {
      logError("lab", "auto unlike failed", error);
    }
  } finally {
    if (autoUnlikeRun === run) autoUnlikeRun = null;
  }
}

function renderConfig(settings) {
  const downloadPath = settings.path || defaultDownloadPath();
  const thread = Number(settings.thread || 5);
  const retryTimes = Number(settings.retry_times || 3);
  const rateLimit = Number(settings.rate_limit || 2);
  const liveConcurrentRecordings = clampNumber(settings.live_max_concurrent_recordings, 1, 20, 2);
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
  max_concurrent_recordings: ${liveConcurrentRecordings}
  mp4_mode: "${yamlEscape(settings.live_mp4_mode || "fast")}"
  mp4_output: "${yamlEscape(settings.live_mp4_output || "full")}"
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
      live_max_concurrent_recordings: 2,
      live_mp4_mode: "fast",
      live_mp4_output: "full",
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
      live_max_concurrent_recordings: 2,
      live_mp4_mode: "fast",
      live_mp4_output: "full",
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
  const command = app.isPackaged ? PACKAGED_BACKEND : PYTHON;
  const args = [
    "--serve",
    "--serve-host",
    "127.0.0.1",
    "--serve-port",
    String(backendPort),
    "--config",
    userConfigPath(),
  ];
  if (!app.isPackaged) {
    args.unshift("run.py");
  }
  logger.info("backend", "starting backend", {
    command,
    args,
    cwd: BACKEND_DIR,
    port: backendPort,
  });
  backend = spawn(command, args, {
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
    logger.writeProcessLines("backend", "stdout", line);
    sendToMainWindow("backend:log", line);
  });
  backend.stderr.on("data", (chunk) => {
    const line = chunk.toString("utf8");
    logger.writeProcessLines("backend", "stderr", line);
    sendToMainWindow("backend:log", line);
  });
  backend.on("error", (error) => {
    logError("backend", "spawn error", error);
    sendToMainWindow("backend:log", `spawn error: ${error.message}`);
  });
  backend.on("exit", (code, signal) => {
    logger.warn("backend", "backend exited", { code, signal });
    sendToMainWindow("backend:stopped", { code, signal });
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

function isAllowedLoginUrl(url) {
  const value = String(url || "");
  return /^(https?:|about:blank|data:)/i.test(value);
}

function blockExternalLoginProtocol(event, url) {
  if (isAllowedLoginUrl(url)) return;
  event.preventDefault();
  appendRuntimeLog(`blocked login external protocol: ${url}`);
}

function installLoginProtocolGuards(win, loginSession) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedLoginUrl(url)) {
      appendRuntimeLog(`blocked login window open: ${url}`);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  win.webContents.on("will-navigate", blockExternalLoginProtocol);
  win.webContents.on("will-frame-navigate", blockExternalLoginProtocol);
  win.webContents.on("will-redirect", blockExternalLoginProtocol);
  loginSession.webRequest.onBeforeRequest((details, callback) => {
    const url = String(details.url || "");
    if (/^bitbrowser:/i.test(url)) {
      appendRuntimeLog(`blocked login webRequest: ${url}`);
      callback({ cancel: true });
      return;
    }
    callback({});
  });
}

function isAllowedPreviewUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

function blockExternalPreviewProtocol(event, url) {
  if (isAllowedPreviewUrl(url)) return;
  event.preventDefault();
  appendRuntimeLog(`blocked preview external protocol: ${url}`);
}

function installLivePreviewProtocolGuards(win, previewSession) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedPreviewUrl(url)) {
      win.loadURL(url, { userAgent: chromeUserAgent() }).catch((error) => {
        logError("preview", "failed to follow preview popup", error, { url });
      });
    } else {
      appendRuntimeLog(`blocked preview window open: ${url}`);
    }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", blockExternalPreviewProtocol);
  win.webContents.on("will-frame-navigate", blockExternalPreviewProtocol);
  win.webContents.on("will-redirect", blockExternalPreviewProtocol);
  previewSession.webRequest.onBeforeRequest((details, callback) => {
    const requestUrl = String(details.url || "");
    if (/^bitbrowser:/i.test(requestUrl)) {
      appendRuntimeLog(`blocked preview webRequest: ${requestUrl}`);
      callback({ cancel: true });
      return;
    }
    callback({});
  });
}

function livePreviewImmersiveScript() {
  return `
(() => {
  const STYLE_ID = "douyin-lite-live-preview-style";
  const ROOT_ATTR = "data-douyin-live-preview-root";
  const CANDIDATE_SELECTOR = "video,canvas,iframe";

  function removeStyle() {
    const style = document.getElementById(STYLE_ID);
    if (style) style.remove();
    for (const element of document.querySelectorAll("[" + ROOT_ATTR + "]")) {
      element.removeAttribute(ROOT_ATTR);
    }
  }

  function ensureStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.documentElement.appendChild(style);
    }
    style.textContent = [
      "html,body{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow:hidden!important;background:#000!important;}",
      "body>*{visibility:hidden!important;}",
      "[" + ROOT_ATTR + "]{visibility:visible!important;position:fixed!important;inset:0!important;z-index:2147483647!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;background:#000!important;overflow:hidden!important;border:0!important;border-radius:0!important;transform:none!important;}",
      "[" + ROOT_ATTR + "] *{visibility:visible!important;}",
      "[" + ROOT_ATTR + "],[" + ROOT_ATTR + "] video,[" + ROOT_ATTR + "] canvas,[" + ROOT_ATTR + "] iframe{object-fit:cover!important;}",
      "video[" + ROOT_ATTR + "],canvas[" + ROOT_ATTR + "],iframe[" + ROOT_ATTR + "]{visibility:visible!important;position:fixed!important;inset:0!important;z-index:2147483647!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;background:#000!important;border:0!important;border-radius:0!important;object-fit:cover!important;transform:none!important;}",
      "[class*=comment i],[class*=chat i],[class*=sidebar i],[class*=recommend i],[class*=toolbar i],[class*=header i],[class*=nav i],[class*=gift i],[class*=rank i]{visibility:hidden!important;}"
    ].join("\\n");
  }

  function visibleArea(element) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 80 || rect.height < 80) return 0;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity || 1) === 0) return 0;
    const area = rect.width * rect.height;
    const tag = element.tagName.toLowerCase();
    if (tag === "video") {
      if (element.readyState < 2 && !element.videoWidth && !element.videoHeight) return 0;
      return area * 6;
    }
    if (tag === "canvas") {
      if (!element.width || !element.height) return 0;
      return area * 3;
    }
    if (tag === "iframe") return area;
    return 0;
  }

  function chooseTarget() {
    let best = null;
    let bestScore = 0;
    for (const element of document.querySelectorAll(CANDIDATE_SELECTOR)) {
      const score = visibleArea(element);
      if (score > bestScore) {
        best = element;
        bestScore = score;
      }
    }
    return bestScore > 10000 ? best : null;
  }

  function clearPrevious(target) {
    for (const element of document.querySelectorAll("[" + ROOT_ATTR + "]")) {
      if (element !== target) element.removeAttribute(ROOT_ATTR);
    }
  }

  function applyPreview() {
    const target = chooseTarget();
    if (!target) {
      removeStyle();
      return;
    }
    ensureStyle();
    clearPrevious(target);
    target.setAttribute(ROOT_ATTR, "true");

    for (const video of document.querySelectorAll("video")) {
      video.controls = false;
      video.playsInline = true;
      if (video.paused) video.play().catch(() => {});
    }
  }

  applyPreview();
  if (!window.__douyinLivePreviewTimer) {
    window.__douyinLivePreviewTimer = window.setInterval(applyPreview, 1000);
  }
})();
`;
}

function applyLivePreviewImmersiveMode(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.executeJavaScript(livePreviewImmersiveScript(), true).catch((error) => {
    logError("preview", "failed to apply immersive preview", error);
  });
}

async function openLivePreviewWindow(url) {
  if (!isAllowedPreviewUrl(url)) return "invalid-url";
  if (livePreviewWindow && !livePreviewWindow.isDestroyed()) {
    livePreviewWindow.close();
    livePreviewWindow = null;
  }
  await shell.openExternal(url);
  return "ok";
}

function extractProfileUrlFromPageText(text) {
  const source = String(text || "");
  const userUrlMatch = source.match(/https?:\\?\/\\?\/(?:www\.)?douyin\.com\\?\/user\\?\/([A-Za-z0-9._-]+)/i);
  if (userUrlMatch?.[1]) {
    return `https://www.douyin.com/user/${userUrlMatch[1].replace(/\\+$/, "")}`;
  }
  const secUidMatch = source.match(/["'](?:sec_uid|secUid|sec_user_id|secUserId)["']\s*:\s*["']([^"']+)["']/i);
  if (secUidMatch?.[1]) {
    return `https://www.douyin.com/user/${secUidMatch[1]}`;
  }
  return "";
}

async function resolveLiveAuthorProfile(url) {
  if (!isAllowedPreviewUrl(url)) return { ok: false, error: "invalid-url" };
  const previewSession = session.fromPartition("persist:douyin-desktop-lite-live-resolver");
  previewSession.setUserAgent(chromeUserAgent());
  const win = new BrowserWindow({
    width: 900,
    height: 720,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      partition: "persist:douyin-desktop-lite-live-resolver",
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.webContents.setUserAgent(chromeUserAgent());
  installLivePreviewProtocolGuards(win, previewSession);

  try {
    await win.loadURL(url, { userAgent: chromeUserAgent() });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const pageData = await win.webContents.executeJavaScript(
      `(() => {
        const links = Array.from(document.querySelectorAll('a[href]')).map((item) => item.href);
        return {
          href: location.href,
          links,
          html: document.documentElement ? document.documentElement.outerHTML : "",
        };
      })()`,
      true,
    );
    const fromLinks = Array.isArray(pageData?.links)
      ? pageData.links.map(extractProfileUrlFromPageText).find(Boolean)
      : "";
    const profileUrl = fromLinks || extractProfileUrlFromPageText(pageData?.html);
    if (!profileUrl) {
      return { ok: false, error: "profile-not-found" };
    }
    return { ok: true, profileUrl };
  } catch (error) {
    logError("preview", "failed to resolve live author profile", error, { url });
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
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
    title: "登录账号",
    autoHideMenuBar: true,
    webPreferences: {
      partition: LOGIN_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.webContents.setUserAgent(chromeUserAgent());
  installLoginProtocolGuards(win, loginSession);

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
  logger.info("app", "creating main window");
  await ensureConfig();
  startBackend();

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 940,
    minHeight: 620,
    title: "马鸽工具箱",
    backgroundColor: "#111316",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.on("close", (event) => {
    if (forceCloseMainWindow) return;
    event.preventDefault();
    confirmCloseWithActiveLiveRecordings()
      .then((allowed) => {
        if (!allowed || !mainWindow || mainWindow.isDestroyed()) return;
        forceCloseMainWindow = true;
        mainWindow.close();
      })
      .catch((error) => {
        logError("window", "close confirmation failed", error);
      });
  });
  mainWindow.on("closed", () => {
    logger.info("window", "main window closed");
    mainWindow = null;
    forceCloseMainWindow = false;
  });
  mainWindow.webContents.on("context-menu", (event, params) => {
    event.preventDefault();
    showEditorContextMenu(mainWindow.webContents, params);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logger.error("renderer", "render process gone", details);
  });
  mainWindow.webContents.on("unresponsive", () => {
    logger.warn("renderer", "main window became unresponsive");
  });
  mainWindow.webContents.on("responsive", () => {
    logger.info("renderer", "main window became responsive");
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    logger.info("window", "loading dev server", { url: process.env.VITE_DEV_SERVER_URL });
    await mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const file = path.join(__dirname, "..", "dist", "index.html");
    logger.info("window", "loading built renderer", { file });
    await mainWindow.loadFile(file);
  }
}

registerIpcHandler("app:backendInfo", () => ({
  baseUrl: `http://127.0.0.1:${backendPort}`,
  configPath: userConfigPath(),
  backendDir: BACKEND_DIR,
  logDir: logger.getLogDir(),
  running: Boolean(backend),
}));

registerIpcHandler("settings:read", () => readSettings());
registerIpcHandler("settings:write", async (_event, settings) => {
  await writeSettings(settings);
  return readSettings();
});

registerIpcHandler("login:open", () => openLoginWindow());

registerIpcHandler("login:clear", async () => {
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
  } catch (error) {
    logError("login", "failed to clear backend cookies", error);
    return { logged_in: false };
  }
});

registerIpcHandler("dialog:chooseDirectory", async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    properties: ["openDirectory", "createDirectory"],
  });
  return result.canceled ? null : result.filePaths[0];
});

registerIpcHandler("dialog:openTextFile", async (_event, options = {}) => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: typeof options.title === "string" ? options.title : "打开文件",
    properties: ["openFile"],
    filters: Array.isArray(options.filters) ? options.filters : [{ name: "JSON", extensions: ["json"] }],
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const content = await fs.readFile(result.filePaths[0], "utf8");
  return { canceled: false, path: result.filePaths[0], content };
});

registerIpcHandler("dialog:saveTextFile", async (_event, options = {}) => {
  const defaultPath = typeof options.defaultPath === "string" ? options.defaultPath : "export.json";
  const content = typeof options.content === "string" ? options.content : "";
  const result = await dialog.showSaveDialog(mainWindow || undefined, {
    title: typeof options.title === "string" ? options.title : "保存文件",
    defaultPath,
    filters: Array.isArray(options.filters) ? options.filters : [{ name: "JSON", extensions: ["json"] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  await fs.writeFile(result.filePath, content, "utf8");
  return { canceled: false, path: result.filePath };
});

registerIpcHandler("log:export", async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: "选择日志导出位置",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };

  await logger.info("log", "export requested");
  const targetDir = path.join(result.filePaths[0], `douyin-logs-${timestampForExport()}`);
  const zipPath = `${targetDir}.zip`;
  const logDir = logger.getLogDir();
  await fs.mkdir(targetDir, { recursive: true });
  try {
    await fs.cp(logDir, path.join(targetDir, "logs"), {
      recursive: true,
      force: true,
      errorOnExist: false,
    });
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
    await fs.mkdir(path.join(targetDir, "logs"), { recursive: true });
  }

  const info = {
    exported_at: new Date().toISOString(),
    app_version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    backend_port: backendPort,
    backend_running: Boolean(backend),
    log_dir: logDir,
    config_path: userConfigPath(),
    backend_dir: BACKEND_DIR,
  };
  await fs.writeFile(path.join(targetDir, "environment.json"), JSON.stringify(info, null, 2), "utf8");
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    : "powershell.exe";
  const zipScriptPath = path.join(app.getPath("temp"), `douyin-log-export-${Date.now()}.ps1`);
  await fs.writeFile(
    zipScriptPath,
    [
      "param(",
      "  [Parameter(Mandatory=$true)][string]$SourcePath,",
      "  [Parameter(Mandatory=$true)][string]$DestinationPath",
      ")",
      "Compress-Archive -LiteralPath $SourcePath -DestinationPath $DestinationPath -Force",
    ].join("\n"),
    "utf8",
  );
  await new Promise((resolve, reject) => {
    const child = spawn(
      powershell,
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        zipScriptPath,
        targetDir,
        zipPath,
      ],
      { windowsHide: true },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `Compress-Archive failed with code ${code}`));
    });
  });
  try {
    await fs.unlink(zipScriptPath);
  } catch {
    // ignore temp cleanup errors
  }
  await shell.showItemInFolder(zipPath);
  return { canceled: false, path: zipPath };
});

registerIpcHandler("shell:openPath", async (_event, targetPath) => {
  if (typeof targetPath !== "string" || !targetPath.trim()) return "invalid-path";
  return shell.openPath(targetPath);
});

registerIpcHandler("shell:openExternal", async (_event, url) => {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return "invalid-url";
  await shell.openExternal(url);
  return "ok";
});

registerIpcHandler("preview:openLive", async (_event, url) => openLivePreviewWindow(url));
registerIpcHandler("preview:resolveLiveAuthorProfile", async (_event, url) => resolveLiveAuthorProfile(url));

registerIpcHandler("lab:autoUnlike:start", async (_event, options = {}) => {
  if (autoUnlikeRun && !autoUnlikeRun.finished) {
    return { ok: false, error: "自动取消点赞正在执行中。" };
  }
  const normalized = normalizeAutoUnlikeOptions(options);
  const run = {
    id: Date.now(),
    completed: 0,
    finished: false,
    stopRequested: false,
  };
  autoUnlikeRun = run;
  runAutoUnlike(run, normalized).catch((error) => {
    run.finished = true;
    if (autoUnlikeRun === run) autoUnlikeRun = null;
    logError("lab", "auto unlike crashed", error);
    sendAutoUnlikeProgress({
      status: "failed",
      completed: run.completed || 0,
      total: normalized.total,
      running: false,
      message: error instanceof Error ? error.message : String(error),
    });
  });
  return { ok: true, total: normalized.total };
});

registerIpcHandler("lab:autoUnlike:stop", async () => {
  if (!autoUnlikeRun || autoUnlikeRun.finished) {
    return { ok: true, running: false };
  }
  autoUnlikeRun.stopRequested = true;
  sendAutoUnlikeProgress({
    status: "stopping",
    completed: autoUnlikeRun.completed || 0,
    running: true,
    message: "正在停止",
  });
  return { ok: true, running: true };
});

registerIpcHandler("lab:autoUnfavorite:start", async (_event, options = {}) => {
  if (autoUnfavoriteRun && !autoUnfavoriteRun.finished) {
    return { ok: false, error: "自动取消收藏正在执行中。" };
  }
  const normalized = normalizeAutoUnlikeOptions(options);
  const run = {
    id: Date.now(),
    completed: 0,
    finished: false,
    stopRequested: false,
  };
  autoUnfavoriteRun = run;
  runAutoUnfavorite(run, normalized).catch((error) => {
    run.finished = true;
    if (autoUnfavoriteRun === run) autoUnfavoriteRun = null;
    logError("lab", "auto unfavorite crashed", error);
    sendAutoUnfavoriteProgress({
      status: "failed",
      completed: run.completed || 0,
      total: normalized.total,
      running: false,
      message: error instanceof Error ? error.message : String(error),
    });
  });
  return { ok: true, total: normalized.total };
});

registerIpcHandler("lab:autoUnfavorite:stop", async () => {
  if (!autoUnfavoriteRun || autoUnfavoriteRun.finished) {
    return { ok: true, running: false };
  }
  autoUnfavoriteRun.stopRequested = true;
  sendAutoUnfavoriteProgress({
    status: "stopping",
    completed: autoUnfavoriteRun.completed || 0,
    running: true,
    message: "正在停止",
  });
  return { ok: true, running: true };
});

registerIpcHandler("log:renderer", async (_event, payload) => {
  const level = typeof payload?.level === "string" ? payload.level : "info";
  const message = typeof payload?.message === "string" ? payload.message : "renderer event";
  logger.child("renderer").renderer(level, message, payload?.meta);
  return { ok: true };
});

process.on("uncaughtException", (error) => {
  logError("process", "uncaught exception", error);
});

process.on("unhandledRejection", (reason) => {
  logError("process", "unhandled rejection", reason instanceof Error ? reason : new Error(String(reason)));
});

app.on("second-instance", () => {
  logger.info("app", "second instance requested");
  showExistingMainWindow();
});

app.whenReady()
  .then(() => {
    if (!gotSingleInstanceLock) return;
    logger.info("app", "application ready", {
      electron: process.versions.electron,
      node: process.versions.node,
      chrome: process.versions.chrome,
    });
    return createWindow();
  })
  .catch((error) => {
    logError("app", "failed during startup", error);
    app.quit();
  });

app.on("window-all-closed", () => {
  logger.info("app", "all windows closed");
  if (backend) {
    backend.kill();
    backend = null;
  }
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  logger.info("app", "activate");
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on("before-quit", () => {
  logger.info("app", "before quit");
});
