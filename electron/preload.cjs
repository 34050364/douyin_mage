const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  backendInfo: () => ipcRenderer.invoke("app:backendInfo"),
  readSettings: () => ipcRenderer.invoke("settings:read"),
  writeSettings: (settings) => ipcRenderer.invoke("settings:write", settings),
  openLogin: () => ipcRenderer.invoke("login:open"),
  clearLogin: () => ipcRenderer.invoke("login:clear"),
  chooseDirectory: () => ipcRenderer.invoke("dialog:chooseDirectory"),
  openPath: (targetPath) => ipcRenderer.invoke("shell:openPath", targetPath),
  openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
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
});
