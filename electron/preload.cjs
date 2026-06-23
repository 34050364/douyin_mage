const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  backendInfo: () => ipcRenderer.invoke("app:backendInfo"),
  readSettings: () => ipcRenderer.invoke("settings:read"),
  writeSettings: (settings) => ipcRenderer.invoke("settings:write", settings),
  openLogin: () => ipcRenderer.invoke("login:open"),
  clearLogin: () => ipcRenderer.invoke("login:clear"),
  chooseDirectory: () => ipcRenderer.invoke("dialog:chooseDirectory"),
  openTextFile: (options) => ipcRenderer.invoke("dialog:openTextFile", options),
  saveTextFile: (options) => ipcRenderer.invoke("dialog:saveTextFile", options),
  exportLogs: () => ipcRenderer.invoke("log:export"),
  openPath: (targetPath) => ipcRenderer.invoke("shell:openPath", targetPath),
  openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
  openLivePreview: (url) => ipcRenderer.invoke("preview:openLive", url),
  resolveLiveAuthorProfile: (url) => ipcRenderer.invoke("preview:resolveLiveAuthorProfile", url),
  startAutoUnlike: (options) => ipcRenderer.invoke("lab:autoUnlike:start", options),
  stopAutoUnlike: () => ipcRenderer.invoke("lab:autoUnlike:stop"),
  startAutoUnfavorite: (options) => ipcRenderer.invoke("lab:autoUnfavorite:start", options),
  stopAutoUnfavorite: () => ipcRenderer.invoke("lab:autoUnfavorite:stop"),
  log: (level, message, meta) => ipcRenderer.invoke("log:renderer", { level, message, meta }),
  onBackendLog: (callback) => {
    const handler = (_event, line) => callback(line);
    ipcRenderer.on("backend:log", handler);
    return () => ipcRenderer.off("backend:log", handler);
  },
  onBackendStopped: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("backend:stopped", handler);
    return () => ipcRenderer.off("backend:stopped", handler);
  },
  onAutoUnlikeProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("lab:autoUnlike:progress", handler);
    return () => ipcRenderer.off("lab:autoUnlike:progress", handler);
  },
  onAutoUnfavoriteProgress: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("lab:autoUnfavorite:progress", handler);
    return () => ipcRenderer.off("lab:autoUnfavorite:progress", handler);
  },
});
