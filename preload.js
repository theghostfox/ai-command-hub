const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('aiHub', {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  openLoginWindow: (payload) => ipcRenderer.invoke('auth:open-login-window', payload),

  // Session-Hilfe, Pop-out & DevTools
  clearCacheAndSW: (partition) => ipcRenderer.invoke('session:clear-cache-sw', partition),
  resetFullSession: (partition) => ipcRenderer.invoke('session:reset-full', partition),
  openPopout: (payload) => ipcRenderer.invoke('provider:open-popout', payload),
  openDevTools: (wcId) => ipcRenderer.invoke('webview:open-devtools', wcId),
  nativeInjectPrompt: (payload) => ipcRenderer.invoke('webview:native-inject', payload),

  // Cross-Check Workflow
  runCrossCheck: (payload) => ipcRenderer.invoke('crosscheck:run', payload),
  cancelCrossCheck: (runId) => ipcRenderer.invoke('crosscheck:cancel', runId),
  onCrossCheckProgress: (cb) => ipcRenderer.on('crosscheck:progress', (_e, data) => cb(data)),

  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (cfg) => ipcRenderer.invoke('config:save', cfg),
  resetSelectors: () => ipcRenderer.invoke('config:reset-selectors'),
  resetProviders: () => ipcRenderer.invoke('config:reset-providers'),

  // Screenshot-to-AI
  startScreenshot: () => ipcRenderer.invoke('screenshot:start'),
  getPendingSnip: () => ipcRenderer.invoke('snip:get-data'),
  snipReadyToShow: () => ipcRenderer.send('snip:ready-to-show'),
  completeSnipRect: (rect) => ipcRenderer.send('snip:complete-rect', rect),
  cancelSnip: () => ipcRenderer.send('snip:cancel'),
  onScreenshotReady: (cb) => ipcRenderer.on('screenshot:ready', (_e, info) => cb(info)),
  onScreenshotError: (cb) => ipcRenderer.on('screenshot:error', (_e, msg) => cb(msg)),
  pasteIntoWebview: (wcId) => ipcRenderer.invoke('webview:paste', wcId),
  copyImageToClipboard: (filePath) => ipcRenderer.invoke('bridge:copy-image-to-clipboard', filePath),

  // Auto-Updater
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  onUpdaterStatus: (cb) => ipcRenderer.on('updater:status', (_e, payload) => cb(payload)),

  // Chat-Archiv
  saveArchive: (payload) => ipcRenderer.invoke('archive:save', payload),
  searchArchive: (params) => ipcRenderer.invoke('archive:search', params),
  readArchive: (filePath) => ipcRenderer.invoke('archive:read', filePath),
  deleteArchive: (filePath) => ipcRenderer.invoke('archive:delete', filePath),
  archiveToBridge: (filePath) => ipcRenderer.invoke('archive:to-bridge', filePath),
  openArchiveFolder: () => ipcRenderer.invoke('archive:open-folder'),

  // Backup
  openDataDir: () => ipcRenderer.invoke('backup:open-data-dir'),
  exportJson: () => ipcRenderer.invoke('backup:export-json'),
  importJson: () => ipcRenderer.invoke('backup:import-json'),
  createZipBackup: () => ipcRenderer.invoke('backup:create-zip'),
  writeSessionBat: () => ipcRenderer.invoke('backup:write-session-bat'),

  // Bridge & System
  saveTextAsFile: (payload) => ipcRenderer.invoke('bridge:save-text', payload),
  listFiles: () => ipcRenderer.invoke('bridge:list-files'),
  readFile: (filePath) => ipcRenderer.invoke('bridge:read-file', filePath),
  copyExternalFile: (sourcePath) => ipcRenderer.invoke('bridge:copy-external-file', sourcePath),
  deleteFile: (filePath) => ipcRenderer.invoke('bridge:delete-file', filePath),
  openBridgeFolder: () => ipcRenderer.invoke('bridge:open-folder'),
  startFileDrag: (filePath) => ipcRenderer.send('bridge:start-drag', filePath),
  getDroppedFilePath: (file) => webUtils.getPathForFile(file),

  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:write', text),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),

  onFilesChanged: (cb) => ipcRenderer.on('bridge:files-changed', () => cb()),
  onQuickPaste: (cb) => ipcRenderer.on('hotkey:quick-paste', () => cb())
});
