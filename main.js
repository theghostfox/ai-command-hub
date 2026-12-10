const {
  app,
  BrowserWindow,
  ipcMain,
  clipboard,
  shell,
  nativeImage,
  session,
  webContents,
  Tray,
  Menu,
  globalShortcut,
  dialog,
  desktopCapturer,
  screen
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  // Läuft im Dev-Modus auch ohne installiertes electron-updater
}

// ================= 1. UPDATE-SICHERER DATENPFAD =================
const DATA_DIR = path.join(app.getPath('appData'), 'AI-Command-Hub-Data');
fs.mkdirSync(DATA_DIR, { recursive: true });
app.setPath('userData', DATA_DIR);

const APP_VERSION = require('./package.json').version;
const SCHEMA_VERSION = 5;
const CLEAN_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0';
const GOOGLE_INTERACTIVE_LOGIN_RE = /^https:\/\/accounts\.google\.com\/(ServiceLogin|v3\/signin|signin|InteractiveLogin|AccountChooser|o\/oauth2|AddSession)/i;

const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const BRIDGE_DIR = path.join(DATA_DIR, 'ai-bridge-files');
const ARCHIVE_DIR = path.join(DATA_DIR, 'archive');
const AUTO_BACKUP_DIR = path.join(DATA_DIR, 'backups', 'auto');

let mainWindow = null;
let snipperWindow = null;
let tray = null;
let activeHotkey = 'Nicht registriert';
let activeScreenshotHotkey = 'Nicht registriert';
let isQuitting = false;
let bridgeWatcher = null;
let watchDebounce = null;
let wasVisibleBeforeSnip = true;
let activeGoogleLoginWindows = 0;
let pendingSnip = null;
const popoutWindows = new Map();

// Cross-Check Laufzeit-State (Schutz vor parallelen Doppel-Runs + gezielter Abbruch)
let activeCrossCheck = null;

// ================= 2. DEFAULT-KONFIGURATION & MIGRATION =================
const DEFAULT_SELECTORS = {
  inputs: [
    '#prompt-textarea',
    'div.ProseMirror[contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    'rich-textarea div[contenteditable="true"]',
    'textarea[placeholder]',
    'textarea',
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]'
  ],
  submitButtons: [
    'button[data-testid="send-button"]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="Senden" i]',
    'button.send-button',
    'button[type="submit"]'
  ],
  responses: [
    '[data-message-author-role="assistant"]',
    'model-response message-content',
    '.model-response-text',
    '.font-claude-response',
    '.font-claude-message',
    '[data-is-streaming]',
    '.message-bubble',
    '.markdown',
    '.prose'
  ]
};

const DEFAULT_PROVIDERS = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/', partition: 'persist:chatgpt', color: '#10a37f', builtin: true, enabled: true },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/', partition: 'persist:claude', color: '#d97757', builtin: true, enabled: true },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app', partition: 'persist:gemini', color: '#4285f4', builtin: true, enabled: true },
  { id: 'grok', name: 'Grok', url: 'https://grok.com/', partition: 'persist:grok', color: '#e5e7eb', builtin: true, enabled: true },
  { id: 'grokx', name: 'Grok (X)', url: 'https://x.com/i/grok', partition: 'persist:grokx', color: '#9ca3af', builtin: true, enabled: true }
];

const DEFAULT_CONFIG = {
  schemaVersion: SCHEMA_VERSION,
  settings: {
    minimizeToTray: true,
    globalHotkey: 'Alt+Space',
    screenshotHotkey: 'Ctrl+Shift+S',
    autoSplitOnBroadcast: true,
    autoCheckUpdates: true,
    disableWebAuthn: true,
    defaultExt: '.md'
  },
  providers: DEFAULT_PROVIDERS,
  prompts: [
    {
      id: 'handoff-default',
      title: '🔄 Handoff-Summary (Standard)',
      body: 'Erstelle eine kompakte, verlustfreie Übergabe-Zusammenfassung unseres bisherigen Gesprächs für eine andere KI.\nStrukturiere exakt nach:\n1. **Ziel & Kontext**\n2. **Aktueller Stand & Entscheidungen**\n3. **Wichtige Fakten / Code / Daten**\n4. **Constraints & Regeln**\n5. **Nächster offener Schritt**\nPräzise, ohne Floskeln.'
    },
    {
      id: 'code-review',
      title: '🛠️ Strenges Code-Review',
      body: 'Prüfe folgenden Code kritisch auf Bugs, Edge-Cases, Sicherheitslücken und Wartbarkeit. Zeige nur konkrete Verbesserungen mit fertigem Fix:\n\n{{selection}}'
    },
    {
      id: 'fact-check',
      title: '🔍 Fakten- & Logik-Check',
      body: 'Überprüfe folgende Aussage/Antwort kritisch auf Halluzinationen, veraltete Infos, blinde Flecken oder Logikfehler:\n\n{{selection}}'
    },
    {
      id: 'clean-json',
      title: '📦 In sauberes JSON strukturieren',
      body: 'Extrahiere alle relevanten Informationen aus folgendem Text in ein sauberes, valides JSON-Objekt ohne Erklärtext davor oder danach:\n\n{{clipboard}}'
    },
    {
      id: 'tldr',
      title: '⚡ Ultra-Kompakt (TL;DR)',
      body: 'Fasse das Folgende in maximal 5 konkreten Stichpunkten ohne Füllwörter zusammen:\n\n{{selection}}'
    }
  ],
  scratchpad: '',
  selectors: DEFAULT_SELECTORS
};

function ensureDirs() {
  fs.mkdirSync(BRIDGE_DIR, { recursive: true });
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  fs.mkdirSync(AUTO_BACKUP_DIR, { recursive: true });
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeProviders(list) {
  const rawList = Array.isArray(list) && list.length > 0 ? list : clone(DEFAULT_PROVIDERS);
  const cleaned = rawList
    .filter((p) => p && p.id && p.url)
    .map((p) => ({
      id: String(p.id),
      name: String(p.name || p.id).trim(),
      url: String(p.url).trim(),
      partition: String(p.partition || `persist:${p.id}`),
      color: String(p.color || '#6366f1'),
      builtin: !!p.builtin,
      enabled: p.enabled !== false
    }));
  if (cleaned.length === 0) return clone(DEFAULT_PROVIDERS);
  if (!cleaned.some((p) => p.enabled)) cleaned[0].enabled = true;
  return cleaned;
}

function migrateConfig(raw) {
  const base = clone(DEFAULT_CONFIG);
  if (!raw || typeof raw !== 'object') return base;

  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { ...base.settings, ...(raw.settings || {}) },
    providers: normalizeProviders(raw.providers),
    prompts: Array.isArray(raw.prompts) ? raw.prompts : base.prompts,
    scratchpad: typeof raw.scratchpad === 'string' ? raw.scratchpad : '',
    selectors: {
      inputs: Array.isArray(raw.selectors?.inputs) && raw.selectors.inputs.length ? raw.selectors.inputs : base.selectors.inputs,
      submitButtons: Array.isArray(raw.selectors?.submitButtons) && raw.selectors.submitButtons.length ? raw.selectors.submitButtons : base.selectors.submitButtons,
      responses: Array.isArray(raw.selectors?.responses) && raw.selectors.responses.length ? raw.selectors.responses : base.selectors.responses
    }
  };
}

function createAutoBackup(tag = 'auto') {
  ensureDirs();
  if (!fs.existsSync(CONFIG_PATH)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(AUTO_BACKUP_DIR, `config-${tag}-${stamp}.json`);
  try {
    fs.copyFileSync(CONFIG_PATH, target);
    const files = fs
      .readdirSync(AUTO_BACKUP_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ f, t: fs.statSync(path.join(AUTO_BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    files.slice(12).forEach((item) => {
      try { fs.unlinkSync(path.join(AUTO_BACKUP_DIR, item.f)); } catch {}
    });
  } catch {}
}

function loadConfig() {
  ensureDirs();
  if (!fs.existsSync(CONFIG_PATH)) {
    const initial = clone(DEFAULT_CONFIG);
    saveConfigAtomic(initial, false);
    return initial;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    const migrated = migrateConfig(parsed);
    if ((parsed.schemaVersion || 0) < SCHEMA_VERSION) {
      createAutoBackup('pre-migrate');
      saveConfigAtomic(migrated, false);
    }
    return migrated;
  } catch {
    createAutoBackup('corrupt');
    const fallback = clone(DEFAULT_CONFIG);
    saveConfigAtomic(fallback, false);
    return fallback;
  }
}

function saveConfigAtomic(cfg, makeBackup = false) {
  ensureDirs();
  if (makeBackup) createAutoBackup('change');
  const tmpPath = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2), 'utf8');
  fs.renameSync(tmpPath, CONFIG_PATH);
}

let currentConfig = loadConfig();

app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
if (currentConfig.settings.disableWebAuthn !== false) {
  app.commandLine.appendSwitch('disable-features', 'WebAuthentication');
}

// ================= 2b. SAUBERE SESSION-KONFIGURATION =================
const ALLOWED_PERMISSIONS = new Set([
  'clipboard-read',
  'clipboard-sanitized-write',
  'media',
  'notifications',
  'fullscreen',
  'pointerLock',
  'storage-access',
  'top-level-storage-access',
  'mediaKeySystem',
  'idle-detection'
]);

function configureSession(ses) {
  if (!ses || ses.__aiHubConfigured) return;
  ses.__aiHubConfigured = true;
  ses.setUserAgent(CLEAN_UA);

  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });

  ses.setPermissionCheckHandler((_wc, permission) => {
    if (permission === 'storage-access' || permission === 'top-level-storage-access') return true;
    return ALLOWED_PERMISSIONS.has(permission);
  });

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    if (activeGoogleLoginWindows === 0 || !GOOGLE_INTERACTIVE_LOGIN_RE.test(details.url)) {
      callback({ cancel: false });
      return;
    }

    const headers = { ...details.requestHeaders };
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'x-requested-with' || lower.startsWith('sec-ch-ua') || lower === 'user-agent') {
        delete headers[key];
      }
    }
    headers['User-Agent'] = FIREFOX_UA;
    callback({ cancel: false, requestHeaders: headers });
  });
}

function shouldOpenInAppPopup(rawUrl) {
  if (!rawUrl || rawUrl === 'about:blank' || rawUrl.startsWith('javascript:')) return true;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const allowedSuffixes = [
      'google.com', 'googleapis.com', 'gstatic.com', 'youtube.com',
      'openai.com', 'chatgpt.com',
      'claude.ai', 'anthropic.com',
      'x.com', 'twitter.com', 'x.ai', 'grok.com',
      'apple.com', 'icloud.com',
      'microsoft.com', 'microsoftonline.com', 'live.com',
      'github.com', 'auth0.com', 'okta.com',
      'cloudflare.com', 'hcaptcha.com', 'recaptcha.net', 'arkoselabs.com', 'funcaptcha.com',
      'stripe.com', 'perplexity.ai', 'deepseek.com', 'localhost', '127.0.0.1'
    ];
    if (allowedSuffixes.some((s) => host === s || host.endsWith('.' + s))) return true;

    for (const p of currentConfig.providers) {
      try {
        const ph = new URL(p.url).hostname.toLowerCase();
        if (host === ph || host.endsWith('.' + ph)) return true;
      } catch {}
    }

    if (/login|signin|auth|oauth|sso|verify|challenge|callback/i.test(rawUrl)) return true;
    return false;
  } catch {
    return true;
  }
}

// ================= 3. ICON-LOADER MIT FALLBACK =================
function getAppIcon(size = 16) {
  const icoPath = path.join(__dirname, 'build', 'icon.ico');
  if (fs.existsSync(icoPath)) {
    const img = nativeImage.createFromPath(icoPath);
    if (!img.isEmpty()) return img.resize({ width: size, height: size });
  }
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const border = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      const center = x >= 4 && x <= size - 5 && y >= 4 && y <= size - 5;
      if (border) {
        buf[idx] = 241; buf[idx + 1] = 102; buf[idx + 2] = 99; buf[idx + 3] = 255;
      } else if (center) {
        buf[idx] = 255; buf[idx + 1] = 255; buf[idx + 2] = 255; buf[idx + 3] = 255;
      } else {
        buf[idx] = 229; buf[idx + 1] = 70; buf[idx + 2] = 79; buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

// ================= 4. SCREENSHOT-TO-AI OVERLAY =================
async function captureScreenForDisplay(display) {
  const sf = display.scaleFactor || 1;
  const attempts = [
    { width: Math.round(display.size.width * sf), height: Math.round(display.size.height * sf) },
    { width: display.size.width, height: display.size.height },
    { width: 1920, height: 1080 }
  ];

  for (const size of attempts) {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: size
      });
      if (!sources || sources.length === 0) continue;
      const matched =
        sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
      if (matched && matched.thumbnail && !matched.thumbnail.isEmpty()) {
        return matched.thumbnail;
      }
    } catch {}
  }
  return null;
}

async function startScreenshotCapture(hideMainFirst = true) {
  if (snipperWindow && !snipperWindow.isDestroyed()) {
    snipperWindow.focus();
    return { ok: true };
  }

  wasVisibleBeforeSnip = mainWindow ? mainWindow.isVisible() : false;
  if (hideMainFirst && mainWindow && wasVisibleBeforeSnip) {
    mainWindow.hide();
    await new Promise((r) => setTimeout(r, 300));
  }

  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const thumbnail = await captureScreenForDisplay(display);

    if (!thumbnail) {
      throw new Error('Bildschirmaufnahme leer (DesktopCapturer lieferte kein Bild).');
    }

    pendingSnip = {
      image: thumbnail,
      dataUrl: thumbnail.toDataURL(),
      bounds: display.bounds
    };

    snipperWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
      show: false,
      backgroundColor: '#000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    snipperWindow.setBounds(display.bounds);
    snipperWindow.loadFile('snipper.html');

    snipperWindow.on('closed', () => {
      snipperWindow = null;
    });

    return { ok: true };
  } catch (err) {
    pendingSnip = null;
    if (mainWindow && wasVisibleBeforeSnip) {
      mainWindow.show();
      mainWindow.focus();
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('screenshot:error', err.message || String(err));
    }
    return { ok: false, error: err.message };
  }
}

function closeSnipper() {
  if (snipperWindow && !snipperWindow.isDestroyed()) {
    snipperWindow.close();
  }
  snipperWindow = null;
}

// ================= 5. AUTO-UPDATER =================
function sendUpdaterStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', payload);
  }
}

function initAutoUpdater() {
  if (!autoUpdater || !app.isPackaged) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    sendUpdaterStatus({ state: 'checking', message: 'Suche nach Updates...' });
  });

  autoUpdater.on('update-available', (info) => {
    sendUpdaterStatus({
      state: 'available',
      version: info.version,
      message: `Update v${info.version} verfügbar!`
    });
  });

  autoUpdater.on('update-not-available', () => {
    sendUpdaterStatus({ state: 'up-to-date', message: `Aktuell (v${APP_VERSION})` });
  });

  autoUpdater.on('download-progress', (p) => {
    sendUpdaterStatus({
      state: 'downloading',
      percent: Math.round(p.percent || 0),
      message: `Lade Update... ${Math.round(p.percent || 0)}%`
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    sendUpdaterStatus({
      state: 'downloaded',
      version: info.version,
      message: `Update v${info.version} bereit zur Installation`
    });
  });

  autoUpdater.on('error', (err) => {
    sendUpdaterStatus({
      state: 'error',
      message: `Update-Check fehlgeschlagen: ${err?.message || 'Unbekannter Fehler'}`
    });
  });

  if (currentConfig.settings.autoCheckUpdates) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 4500);
  }
}

// ================= 6. FENSTER, TRAY & HOTKEYS =================
function toggleWindowVisibility() {
  if (!mainWindow) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

function registerHotkeys() {
  globalShortcut.unregisterAll();

  const preferred = currentConfig.settings.globalHotkey || 'Alt+Space';
  activeHotkey = 'Deaktiviert';
  for (const key of [preferred, 'Ctrl+Shift+Space', 'Alt+Shift+A']) {
    if (!key) continue;
    try {
      if (globalShortcut.register(key, toggleWindowVisibility)) {
        activeHotkey = key;
        break;
      }
    } catch {}
  }

  const prefSnip = currentConfig.settings.screenshotHotkey || 'Ctrl+Shift+S';
  activeScreenshotHotkey = 'Deaktiviert';
  for (const key of [prefSnip, 'Alt+Shift+S', 'Ctrl+Alt+S']) {
    if (!key) continue;
    try {
      if (globalShortcut.register(key, () => startScreenshotCapture(true))) {
        activeScreenshotHotkey = key;
        break;
      }
    } catch {}
  }

  try {
    globalShortcut.register('Ctrl+Shift+Alt+V', () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('hotkey:quick-paste');
      }
    });
  } catch {}

  if (tray) {
    tray.setToolTip(`AI Command Hub v${APP_VERSION} (${activeHotkey} | Snip: ${activeScreenshotHotkey})`);
  }
}

function setupTray() {
  tray = new Tray(getAppIcon(16));
  const menu = Menu.buildFromTemplate([
    { label: `AI Command Hub v${APP_VERSION}`, enabled: false },
    { type: 'separator' },
    { label: 'Ein-/Ausblenden', click: toggleWindowVisibility },
    { label: '📸 Screenshot an KI', click: () => startScreenshotCapture(true) },
    { label: '📂 Datenordner öffnen', click: () => shell.openPath(DATA_DIR) },
    { type: 'separator' },
    {
      label: 'Beenden',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', toggleWindowVisibility);
}

function startBridgeWatcher() {
  ensureDirs();
  if (bridgeWatcher) bridgeWatcher.close();
  try {
    bridgeWatcher = fs.watch(BRIDGE_DIR, () => {
      clearTimeout(watchDebounce);
      watchDebounce = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('bridge:files-changed');
        }
      }, 250);
    });
  } catch {}
}

function createWindow() {
  ensureDirs();
  createAutoBackup('startup');
  app.userAgentFallback = CLEAN_UA;

  mainWindow = new BrowserWindow({
    width: 1620,
    height: 980,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0f1117',
    title: `AI Command Hub v${APP_VERSION}`,
    icon: getAppIcon(32),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile('index.html');

  mainWindow.on('close', (e) => {
    if (!isQuitting && currentConfig.settings.minimizeToTray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

app.on('web-contents-created', (_event, contents) => {
  configureSession(contents.session);
  contents.setUserAgent(CLEAN_UA);

  contents.setWindowOpenHandler(({ url }) => {
    if (shouldOpenInAppPopup(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 600,
          height: 760,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff',
          webPreferences: {
            session: contents.session,
            contextIsolation: true,
            nodeIntegration: false
          }
        }
      };
    }

    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });
});

app.whenReady().then(() => {
  configureSession(session.defaultSession);
  currentConfig.providers.forEach((p) => {
    configureSession(session.fromPartition(p.partition));
  });
  createWindow();
  setupTray();
  registerHotkeys();
  startBridgeWatcher();
  initAutoUpdater();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (bridgeWatcher) bridgeWatcher.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ================= 7. CHAT-ARCHIV HELPER =================
function parseArchiveMarkdown(filePath, raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  const meta = {
    id: path.basename(filePath, '.md'),
    title: path.basename(filePath, '.md'),
    providerId: 'unknown',
    providerName: 'Unbekannt',
    url: '',
    savedAt: new Date().toISOString()
  };
  let body = raw;

  if (match) {
    const headerLines = match[1].split(/\r?\n/);
    for (const line of headerLines) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k in meta) meta[k] = v;
    }
    body = match[2].trim();
  }
  return { ...meta, filePath, fileName: path.basename(filePath), body };
}

function buildSnippet(text, terms) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!terms.length) return clean.slice(0, 140) + (clean.length > 140 ? '…' : '');
  const lower = clean.toLowerCase();
  let pos = -1;
  for (const t of terms) {
    const idx = lower.indexOf(t);
    if (idx !== -1 && (pos === -1 || idx < pos)) pos = idx;
  }
  if (pos === -1) return clean.slice(0, 140) + (clean.length > 140 ? '…' : '');
  const start = Math.max(0, pos - 45);
  const end = Math.min(clean.length, pos + 115);
  return (start > 0 ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '');
}

// ================= 8. IPC HANDLER =================

ipcMain.handle('app:get-info', () => ({
  version: APP_VERSION,
  schemaVersion: SCHEMA_VERSION,
  dataDir: DATA_DIR,
  activeHotkey,
  activeScreenshotHotkey,
  isPackaged: app.isPackaged,
  cleanUA: CLEAN_UA
}));

ipcMain.handle('app:quit', () => {
  isQuitting = true;
  app.quit();
});

// ---- Session-Diagnose, Cache/SW-Bereinigung, Pop-out & DevTools ----
ipcMain.handle('session:clear-cache-sw', async (_e, partition) => {
  if (!partition) return { ok: false };
  try {
    const ses = session.fromPartition(partition);
    await ses.clearCache();
    await ses.clearStorageData({
      storages: ['serviceworkers', 'cachestorage', 'shadercache', 'indexdb', 'localstorage']
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('session:reset-full', async (_e, partition) => {
  if (!partition) return { ok: false };
  try {
    const ses = session.fromPartition(partition);
    await ses.clearCache();
    await ses.clearStorageData();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('provider:open-popout', (_e, { id, name, url, partition }) => {
  const key = id || partition;
  const existing = popoutWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return { ok: true };
  }

  configureSession(session.fromPartition(partition));

  const win = new BrowserWindow({
    width: 1220,
    height: 860,
    backgroundColor: '#0f1117',
    title: `${name || 'KI'} — Pop-out (Echtes Chromium-Fenster)`,
    icon: getAppIcon(32),
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.setMenuBarVisibility(false);
  win.loadURL(url);
  popoutWindows.set(key, win);
  win.on('closed', () => popoutWindows.delete(key));
  return { ok: true };
});

ipcMain.handle('webview:open-devtools', (_e, wcId) => {
  try {
    const wc = webContents.fromId(Number(wcId));
    if (!wc || wc.isDestroyed()) return false;
    wc.openDevTools({ mode: 'detach' });
    return true;
  } catch {
    return false;
  }
});

// Natives, vertrauenswuerdiges Text-Einfuegen & Senden (isTrusted: true)
ipcMain.handle('webview:native-inject', async (_e, { wcId, text, autoSubmit, clickPoint }) => {
  try {
    const wc = webContents.fromId(Number(wcId));
    if (!wc || wc.isDestroyed()) return { ok: false, reason: 'Webview-Prozess nicht gefunden' };

    wc.focus();
    await new Promise((r) => setTimeout(r, 60));

    if (text) {
      await wc.insertText(String(text));
    }

    if (autoSubmit) {
      await new Promise((r) => setTimeout(r, 260));
      if (clickPoint && Number.isFinite(clickPoint.x) && Number.isFinite(clickPoint.y)) {
        const x = Math.round(clickPoint.x);
        const y = Math.round(clickPoint.y);
        wc.sendInputEvent({ type: 'mouseMove', x, y });
        await new Promise((r) => setTimeout(r, 40));
        wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
        await new Promise((r) => setTimeout(r, 40));
        wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      } else {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
        wc.sendInputEvent({ type: 'char', keyCode: 'Return' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      }
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
});

// ================= 8b. AUTOMATISIERTER CROSS-CHECK-WORKFLOW (IPC + MUTATION OBSERVER) =================
function sendCrossCheckProgress(runId, phase, message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('crosscheck:progress', { runId, phase, message });
  }
}

ipcMain.handle('crosscheck:run', async (_e, { runId, targetWcId, promptText }) => {
  if (activeCrossCheck) {
    return { ok: false, reason: 'Es läuft bereits ein Cross-Check. Bitte warten oder zuerst abbrechen.' };
  }

  const wc = webContents.fromId(Number(targetWcId));
  if (!wc || wc.isDestroyed()) {
    return { ok: false, reason: 'Ziel-KI ist nicht geladen (bitte Zielmodell einmal öffnen/einloggen).' };
  }

  const runState = { runId, targetWcId: Number(targetWcId), aborted: false };
  activeCrossCheck = runState;

  const inputSels = currentConfig.selectors.inputs;
  const btnSels = currentConfig.selectors.submitButtons;
  const respSels = currentConfig.selectors.responses;

  try {
    sendCrossCheckProgress(runId, 'injecting', 'Übergebe Prüf-Prompt an Ziel-KI...');

    // 1. Baseline-Antworten zaehlen & Eingabefeld vorbereiten
    const prep = await wc.executeJavaScript(`
      (function(inputSelectors, respSelectors) {
        function getAllResponses() {
          for (const sel of respSelectors) {
            try {
              const nodes = Array.from(document.querySelectorAll(sel))
                .filter(el => el.innerText && el.innerText.trim().length > 0);
              if (nodes.length > 0) return nodes;
            } catch {}
          }
          return [];
        }

        let input = null;
        for (const sel of inputSelectors) {
          try {
            const el = document.querySelector(sel);
            if (!el) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width > 10 && rect.height > 10) { input = el; break; }
          } catch {}
        }
        if (!input) return { ok: false, reason: 'Eingabefeld der Ziel-KI nicht gefunden (eingeloggt?)' };

        const existing = getAllResponses();
        const baselineCount = existing.length;
        const baselineLastText = baselineCount > 0 ? existing[baselineCount - 1].innerText.trim() : '';

        input.click();
        input.focus();
        if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
          input.select();
        } else {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(input);
          sel.removeAllRanges();
          sel.addRange(range);
        }

        return { ok: true, baselineCount, baselineLastText };
      })(${JSON.stringify(inputSels)}, ${JSON.stringify(respSels)});
    `, true);

    if (runState.aborted) return { ok: false, aborted: true, reason: 'Abgebrochen' };
    if (!prep || !prep.ok) {
      return { ok: false, reason: prep?.reason || 'Eingabefeld nicht bereit' };
    }

    // 2. Natives insertText (isTrusted: true) + OS-Click auf Senden
    wc.focus();
    await new Promise((r) => setTimeout(r, 60));
    await wc.insertText(String(promptText || ''));
    if (runState.aborted) return { ok: false, aborted: true, reason: 'Abgebrochen' };

    await new Promise((r) => setTimeout(r, 280));
    const clickPoint = await wc.executeJavaScript(`
      (function(btnSelectors) {
        for (const bSel of btnSelectors) {
          try {
            const btn = document.querySelector(bSel);
            if (!btn || btn.disabled) continue;
            const rect = btn.getBoundingClientRect();
            if (rect.width > 5 && rect.height > 5) {
              return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            }
          } catch {}
        }
        return null;
      })(${JSON.stringify(btnSels)});
    `, true);

    if (runState.aborted) return { ok: false, aborted: true, reason: 'Abgebrochen' };

    if (clickPoint && Number.isFinite(clickPoint.x) && Number.isFinite(clickPoint.y)) {
      const x = Math.round(clickPoint.x);
      const y = Math.round(clickPoint.y);
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      await new Promise((r) => setTimeout(r, 40));
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 40));
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    } else {
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      wc.sendInputEvent({ type: 'char', keyCode: 'Return' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    }

    sendCrossCheckProgress(runId, 'streaming', 'Modell B prüft und streamt Ergebnis (MutationObserver aktiv)...');

    // 3. Zuverlaessige Streaming-Ende-Erkennung per MutationObserver + Stabilitaets-Timeout
    const watchResult = await wc.executeJavaScript(`
      new Promise((resolve) => {
        const respSelectors = ${JSON.stringify(respSels)};
        const baselineCount = ${JSON.stringify(prep.baselineCount)};
        const baselineLastText = ${JSON.stringify(prep.baselineLastText)};
        const currentRunId = ${JSON.stringify(runId)};

        window.__aiHubCrossCheckControl = { runId: currentRunId, cancelled: false };

        function getLatestNode() {
          for (const sel of respSelectors) {
            try {
              const nodes = Array.from(document.querySelectorAll(sel))
                .filter(el => el.innerText && el.innerText.trim().length > 0);
              if (nodes.length > baselineCount) {
                return nodes[nodes.length - 1];
              }
              if (nodes.length === baselineCount && nodes.length > 0) {
                const candidate = nodes[nodes.length - 1];
                const txt = candidate.innerText.trim();
                if (txt !== baselineLastText && txt.length > 0) {
                  return candidate;
                }
              }
            } catch {}
          }
          return null;
        }

        function isStillStreaming(node) {
          if (node) {
            if (node.getAttribute('data-is-streaming') === 'true') return true;
            if (node.closest('[data-is-streaming="true"]')) return true;
          }
          const stopSelectors = [
            'button[data-testid="stop-button"]',
            'button[aria-label*="Stop" i]',
            'button[aria-label*="Anhalten" i]',
            'button[aria-label*="Stopp" i]',
            '.stop-button'
          ];
          for (const s of stopSelectors) {
            try {
              const btn = document.querySelector(s);
              if (btn) {
                const r = btn.getBoundingClientRect();
                if (r.width > 5 && r.height > 5 && !btn.disabled) return true;
              }
            } catch {}
          }
          return false;
        }

        let finished = false;
        let stabilityTimer = null;
        let pollTimer = null;
        let hardTimeout = null;
        let lastObservedText = '';

        const observer = new MutationObserver(() => {
          checkProgress();
        });

        function cleanup(payload) {
          if (finished) return;
          finished = true;
          clearTimeout(stabilityTimer);
          clearInterval(pollTimer);
          clearTimeout(hardTimeout);
          observer.disconnect();
          resolve(payload);
        }

        function scheduleStabilityCheck(currentText) {
          clearTimeout(stabilityTimer);
          stabilityTimer = setTimeout(() => {
            if (window.__aiHubCrossCheckControl?.cancelled) {
              cleanup({ ok: false, aborted: true, reason: 'Abgebrochen' });
              return;
            }
            const node = getLatestNode();
            const latestText = node ? node.innerText.trim() : currentText;
            if (latestText !== currentText || isStillStreaming(node)) {
              lastObservedText = latestText;
              scheduleStabilityCheck(latestText);
              return;
            }
            if (latestText.length > 0) {
              cleanup({ ok: true, rawText: latestText });
            }
          }, 2200);
        }

        function checkProgress() {
          if (window.__aiHubCrossCheckControl?.cancelled) {
            cleanup({ ok: false, aborted: true, reason: 'Abgebrochen' });
            return;
          }
          const node = getLatestNode();
          if (!node) return;
          const text = node.innerText.trim();
          if (!text) return;

          if (text !== lastObservedText) {
            lastObservedText = text;
            scheduleStabilityCheck(text);
          } else if (!stabilityTimer && !isStillStreaming(node)) {
            scheduleStabilityCheck(text);
          }
        }

        observer.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true
        });

        pollTimer = setInterval(checkProgress, 450);

        hardTimeout = setTimeout(() => {
          const node = getLatestNode();
          const partial = node ? node.innerText.trim() : lastObservedText;
          if (partial && partial.length > 0) {
            cleanup({ ok: true, rawText: partial, timedOut: true });
          } else {
            cleanup({ ok: false, reason: 'Zeitüberschreitung: Ziel-KI hat nicht rechtzeitig geantwortet.' });
          }
        }, 120000);
      });
    `, true);

    if (runState.aborted || watchResult?.aborted) {
      return { ok: false, aborted: true, reason: 'Cross-Check wurde abgebrochen.' };
    }
    if (!watchResult || !watchResult.ok) {
      return { ok: false, reason: watchResult?.reason || 'Keine Antwort extrahiert.' };
    }

    return {
      ok: true,
      rawText: watchResult.rawText,
      timedOut: !!watchResult.timedOut
    };
  } catch (err) {
    return { ok: false, reason: err.message };
  } finally {
    if (activeCrossCheck && activeCrossCheck.runId === runId) {
      activeCrossCheck = null;
    }
  }
});

ipcMain.handle('crosscheck:cancel', async (_e, runId) => {
  if (!activeCrossCheck) return { ok: true };
  if (runId && activeCrossCheck.runId !== runId) return { ok: true };

  const current = activeCrossCheck;
  current.aborted = true;
  activeCrossCheck = null;

  try {
    const wc = webContents.fromId(current.targetWcId);
    if (wc && !wc.isDestroyed()) {
      await wc.executeJavaScript(`
        (function() {
          if (window.__aiHubCrossCheckControl) {
            window.__aiHubCrossCheckControl.cancelled = true;
          }
          const stopSelectors = [
            'button[data-testid="stop-button"]',
            'button[aria-label*="Stop" i]',
            'button[aria-label*="Anhalten" i]',
            '.stop-button'
          ];
          for (const s of stopSelectors) {
            const btn = document.querySelector(s);
            if (btn && !btn.disabled) { btn.click(); break; }
          }
        })();
      `, true);
    }
  } catch {}

  return { ok: true };
});

// Dediziertes Login-Fenster
ipcMain.handle('auth:open-login-window', (_e, { partition, providerId, providerName, providerUrl }) => {
  return new Promise((resolve) => {
    const targetPartition = partition || 'persist:gemini';
    const continueUrl = providerUrl || 'https://gemini.google.com/app';
    const isGemini = providerId === 'gemini' || /gemini\.google\.com/i.test(continueUrl);
    const startUrl = isGemini
      ? `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(continueUrl)}`
      : continueUrl;

    configureSession(session.fromPartition(targetPartition));
    activeGoogleLoginWindows++;

    let passedGoogleLogin = false;
    let resolved = false;

    const loginWin = new BrowserWindow({
      width: 600,
      height: 760,
      parent: mainWindow || undefined,
      autoHideMenuBar: true,
      title: `Login: ${providerName || 'Account'} (schließt automatisch nach Erfolg)`,
      icon: getAppIcon(32),
      webPreferences: {
        partition: targetPartition,
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    const cleanup = (autoClosed = false) => {
      if (resolved) return;
      resolved = true;
      activeGoogleLoginWindows = Math.max(0, activeGoogleLoginWindows - 1);
      if (!loginWin.isDestroyed()) loginWin.close();
      resolve({ ok: true, autoClosed });
    };

    loginWin.webContents.on('did-navigate', (_ev, navUrl) => {
      if (/^https:\/\/accounts\.google\.com\//i.test(navUrl)) {
        passedGoogleLogin = true;
        return;
      }
      if (isGemini && passedGoogleLogin && /^https:\/\/(gds|myaccount)\.google\.com\//i.test(navUrl)) {
        loginWin.loadURL(continueUrl);
        return;
      }
      if (isGemini && passedGoogleLogin && /^https:\/\/gemini\.google\.com\//i.test(navUrl)) {
        setTimeout(() => cleanup(true), 600);
      }
    });

    loginWin.loadURL(startUrl);
    loginWin.on('closed', () => cleanup(false));
  });
});

ipcMain.handle('config:get', () => currentConfig);

ipcMain.handle('config:save', (_e, newConfig) => {
  const prevHk = currentConfig.settings.globalHotkey;
  const prevSnipHk = currentConfig.settings.screenshotHotkey;
  const prevWebAuthn = currentConfig.settings.disableWebAuthn;
  currentConfig = migrateConfig(newConfig);
  saveConfigAtomic(currentConfig, false);
  currentConfig.providers.forEach((p) => {
    configureSession(session.fromPartition(p.partition));
  });
  if (prevHk !== currentConfig.settings.globalHotkey || prevSnipHk !== currentConfig.settings.screenshotHotkey) {
    registerHotkeys();
  }
  return {
    ok: true,
    activeHotkey,
    activeScreenshotHotkey,
    restartNeeded: prevWebAuthn !== currentConfig.settings.disableWebAuthn,
    config: currentConfig
  };
});

ipcMain.handle('config:reset-selectors', () => {
  currentConfig.selectors = clone(DEFAULT_SELECTORS);
  saveConfigAtomic(currentConfig, true);
  return currentConfig;
});

ipcMain.handle('config:reset-providers', () => {
  const customs = currentConfig.providers.filter((p) => !p.builtin);
  currentConfig.providers = [...clone(DEFAULT_PROVIDERS), ...customs];
  saveConfigAtomic(currentConfig, true);
  currentConfig.providers.forEach((p) => {
    configureSession(session.fromPartition(p.partition));
  });
  return currentConfig;
});

// ---- Screenshot IPC ----
ipcMain.handle('screenshot:start', () => startScreenshotCapture(true));

ipcMain.handle('snip:get-data', () => {
  if (!pendingSnip) return null;
  return { dataUrl: pendingSnip.dataUrl };
});

ipcMain.on('snip:ready-to-show', () => {
  if (!snipperWindow || snipperWindow.isDestroyed()) return;
  if (pendingSnip?.bounds) snipperWindow.setBounds(pendingSnip.bounds);
  snipperWindow.setAlwaysOnTop(true, 'screen-saver');
  snipperWindow.show();
  snipperWindow.focus();
  snipperWindow.moveTop();
});

ipcMain.on('snip:cancel', () => {
  pendingSnip = null;
  closeSnipper();
  if (mainWindow && wasVisibleBeforeSnip) {
    mainWindow.show();
    mainWindow.focus();
  }
});

ipcMain.on('snip:complete-rect', (_e, rect) => {
  const capture = pendingSnip;
  pendingSnip = null;
  closeSnipper();
  ensureDirs();

  if (!capture || !capture.image || capture.image.isEmpty()) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.webContents.send('screenshot:error', 'Keine Screenshot-Daten vorhanden.');
    }
    return;
  }

  try {
    let finalImg = capture.image;
    if (rect && !rect.full) {
      const sz = capture.image.getSize();
      const x = Math.max(0, Math.min(sz.width - 1, Math.round(rect.xRatio * sz.width)));
      const y = Math.max(0, Math.min(sz.height - 1, Math.round(rect.yRatio * sz.height)));
      const width = Math.max(1, Math.min(sz.width - x, Math.round(rect.wRatio * sz.width)));
      const height = Math.max(1, Math.min(sz.height - y, Math.round(rect.hRatio * sz.height)));
      finalImg = capture.image.crop({ x, y, width, height });
    }

    clipboard.writeImage(finalImg);

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const fileName = `screenshot-${stamp}.png`;
    const filePath = path.join(BRIDGE_DIR, fileName);
    fs.writeFileSync(filePath, finalImg.toPNG());

    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('screenshot:ready', { fileName, filePath });
        }
      }, 220);
    }
  } catch (err) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.webContents.send('screenshot:error', err.message || String(err));
    }
  }
});

ipcMain.handle('webview:paste', (_e, wcId) => {
  try {
    const wc = webContents.fromId(Number(wcId));
    if (!wc || wc.isDestroyed()) return false;
    wc.focus();
    wc.paste();
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('bridge:copy-image-to-clipboard', (_e, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return false;
    const img = nativeImage.createFromPath(filePath);
    if (img.isEmpty()) return false;
    clipboard.writeImage(img);
    return true;
  } catch {
    return false;
  }
});

// ---- Auto-Updater IPC ----
ipcMain.handle('updater:check', async () => {
  if (!autoUpdater || !app.isPackaged) {
    return { ok: false, message: 'Auto-Updater ist erst in der gebauten .exe aktiv (nicht im npm-start Modus).' };
  }
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err.message };
  }
});

ipcMain.handle('updater:download', async () => {
  if (!autoUpdater || !app.isPackaged) return { ok: false };
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err.message };
  }
});

ipcMain.handle('updater:install', () => {
  if (!autoUpdater || !app.isPackaged) return;
  createAutoBackup('pre-update');
  isQuitting = true;
  autoUpdater.quitAndInstall(false, true);
});

// ---- Chat-Archiv IPC ----
ipcMain.handle('archive:save', (_e, { title, providerId, providerName, url, markdown }) => {
  ensureDirs();
  const id = String(Date.now());
  const cleanTitle = (title || `Chat mit ${providerName}`).replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const slug = cleanTitle.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, '-').replace(/^-|-$/g, '').slice(0, 42) || 'chat';
  const fileName = `${id}-${slug}.md`;
  const filePath = path.join(ARCHIVE_DIR, fileName);
  const savedAt = new Date().toISOString();

  const content = [
    '---',
    `id: ${id}`,
    `title: ${cleanTitle}`,
    `providerId: ${providerId || 'unknown'}`,
    `providerName: ${providerName || 'Unbekannt'}`,
    `url: ${url || ''}`,
    `savedAt: ${savedAt}`,
    '---',
    '',
    markdown || ''
  ].join('\n');

  fs.writeFileSync(filePath, content, 'utf8');
  return { ok: true, id, fileName, filePath, title: cleanTitle };
});

ipcMain.handle('archive:search', (_e, { query = '', providerId = 'all' } = {}) => {
  ensureDirs();
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  return fs
    .readdirSync(ARCHIVE_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const fullPath = path.join(ARCHIVE_DIR, f);
      try {
        const raw = fs.readFileSync(fullPath, 'utf8');
        return parseArchiveMarkdown(fullPath, raw);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .filter((item) => {
      if (providerId && providerId !== 'all' && item.providerId !== providerId) return false;
      if (!terms.length) return true;
      const haystack = `${item.title} ${item.providerName} ${item.body}`.toLowerCase();
      return terms.every((t) => haystack.includes(t));
    })
    .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime())
    .map((item) => ({
      id: item.id,
      fileName: item.fileName,
      filePath: item.filePath,
      title: item.title,
      providerId: item.providerId,
      providerName: item.providerName,
      url: item.url,
      savedAt: item.savedAt,
      length: item.body.length,
      snippet: buildSnippet(item.body, terms)
    }));
});

ipcMain.handle('archive:read', (_e, filePath) => {
  if (!filePath || !filePath.startsWith(ARCHIVE_DIR) || !fs.existsSync(filePath)) {
    return null;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  return parseArchiveMarkdown(filePath, raw);
});

ipcMain.handle('archive:delete', (_e, filePath) => {
  if (filePath && filePath.startsWith(ARCHIVE_DIR) && fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  return true;
});

ipcMain.handle('archive:to-bridge', (_e, filePath) => {
  ensureDirs();
  if (!filePath || !filePath.startsWith(ARCHIVE_DIR) || !fs.existsSync(filePath)) return { ok: false };
  const baseName = path.basename(filePath);
  const dst = path.join(BRIDGE_DIR, baseName);
  fs.copyFileSync(filePath, dst);
  return { ok: true, name: baseName, path: dst };
});

ipcMain.handle('archive:open-folder', () => {
  ensureDirs();
  return shell.openPath(ARCHIVE_DIR);
});

// ---- Backup & Restore IPC ----
ipcMain.handle('backup:open-data-dir', () => shell.openPath(DATA_DIR));

ipcMain.handle('backup:export-json', async () => {
  const stamp = new Date().toISOString().slice(0, 10);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Konfiguration & Prompts exportieren',
    defaultPath: `ai-hub-config-${stamp}.json`,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  fs.writeFileSync(filePath, JSON.stringify(currentConfig, null, 2), 'utf8');
  return { ok: true, filePath };
});

ipcMain.handle('backup:import-json', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Konfiguration & Prompts importieren',
    properties: ['openFile'],
    filters: [{ name: 'JSON Backup', extensions: ['json'] }]
  });
  if (canceled || !filePaths?.[0]) return { canceled: true };

  try {
    const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    createAutoBackup('pre-import');
    currentConfig = migrateConfig(raw);
    saveConfigAtomic(currentConfig, false);
    registerHotkeys();
    return { ok: true, config: currentConfig };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

function copyDirSafe(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    try {
      if (entry.isDirectory()) copyDirSafe(s, d);
      else fs.copyFileSync(s, d);
    } catch {}
  }
}

ipcMain.handle('backup:create-zip', async () => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Vollständiges Daten-Backup (ZIP) speichern',
    defaultPath: `AI-Command-Hub-Backup-${stamp}.zip`,
    filters: [{ name: 'ZIP Archiv', extensions: ['zip'] }]
  });
  if (canceled || !filePath) return { canceled: true };

  const stagingDir = path.join(os.tmpdir(), `ai-hub-zip-${Date.now()}`);
  fs.mkdirSync(stagingDir, { recursive: true });

  try {
    if (fs.existsSync(CONFIG_PATH)) fs.copyFileSync(CONFIG_PATH, path.join(stagingDir, 'config.json'));
    copyDirSafe(BRIDGE_DIR, path.join(stagingDir, 'ai-bridge-files'));
    copyDirSafe(ARCHIVE_DIR, path.join(stagingDir, 'archive'));
    copyDirSafe(AUTO_BACKUP_DIR, path.join(stagingDir, 'backups-auto'));

    await new Promise((resolve, reject) => {
      execFile('tar.exe', ['-a', '-c', '-f', filePath, '-C', stagingDir, '.'], (err) => {
        if (!err) return resolve();
        const psCmd = `Compress-Archive -Path '${stagingDir}\\*' -DestinationPath '${filePath}' -Force`;
        execFile('powershell.exe', ['-NoProfile', '-Command', psCmd], (psErr) => {
          if (psErr) reject(psErr);
          else resolve();
        });
      });
    });

    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
  }
});

ipcMain.handle('backup:write-session-bat', async () => {
  const batPath = path.join(DATA_DIR, 'FULL-BACKUP-MIT-LOGINS.bat');
  const content = `@echo off
chcp 65001 >nul
echo ======================================================
echo  AI Command Hub - Komplett-Backup inkl. Logins & Archiv
echo ======================================================
echo.
echo Bitte stelle sicher, dass AI Command Hub komplett beendet ist (auch im Tray!).
pause
set "SRC=%APPDATA%\\AI-Command-Hub-Data"
set "STAMP=%DATE:~6,4%-%DATE:~3,2%-%DATE:~0,2%_%TIME:~0,2%-%TIME:~3,2%"
set "STAMP=%STAMP: =0%"
set "TMP=%TEMP%\\AIHubFullBackup_%STAMP%"
set "OUT=%USERPROFILE%\\Desktop\\AI-Hub-FULL-BACKUP-%STAMP%.zip"

robocopy "%SRC%" "%TMP%" /E /XD "Cache" "Code Cache" "GPUCache" "DawnGraphiteCache" "DawnWebGPUCache" "Service Worker" "Crashpad" >nul
tar.exe -a -c -f "%OUT%" -C "%TMP%" .
rmdir /s /q "%TMP%"
echo.
echo Fertig! Gespeichert auf dem Desktop:
echo %OUT%
pause
`;
  fs.writeFileSync(batPath, content, 'utf8');
  shell.showItemInFolder(batPath);
  return { ok: true, batPath };
});

// ---- Bridge & Clipboard IPC ----
ipcMain.handle('bridge:save-text', async (_e, { text, filename, ext }) => {
  ensureDirs();
  const safeName = (filename || `handoff-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const cleanExt = ext.startsWith('.') ? ext : `.${ext}`;
  const fullName = safeName.endsWith(cleanExt) ? safeName : `${safeName}${cleanExt}`;
  const filePath = path.join(BRIDGE_DIR, fullName);
  fs.writeFileSync(filePath, text || '', 'utf8');
  return { name: fullName, path: filePath, size: Buffer.byteLength(text || '', 'utf8') };
});

ipcMain.handle('bridge:list-files', async () => {
  ensureDirs();
  return fs
    .readdirSync(BRIDGE_DIR)
    .map((name) => {
      const fullPath = path.join(BRIDGE_DIR, name);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) return null;
        return { name, path: fullPath, size: stat.size, mtime: stat.mtimeMs };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.mtime - a.mtime);
});

ipcMain.handle('bridge:read-file', async (_e, filePath) => {
  const content = fs.readFileSync(filePath, 'utf8');
  return { name: path.basename(filePath), content };
});

ipcMain.handle('bridge:copy-external-file', async (_e, sourcePath) => {
  ensureDirs();
  const baseName = path.basename(sourcePath);
  const targetPath = path.join(BRIDGE_DIR, baseName);
  fs.copyFileSync(sourcePath, targetPath);
  return { name: baseName, path: targetPath };
});

ipcMain.handle('bridge:delete-file', async (_e, filePath) => {
  if (fs.existsSync(filePath) && filePath.startsWith(BRIDGE_DIR)) {
    fs.unlinkSync(filePath);
  }
  return true;
});

ipcMain.handle('bridge:open-folder', () => {
  ensureDirs();
  return shell.openPath(BRIDGE_DIR);
});

ipcMain.handle('clipboard:read', () => clipboard.readText());
ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(text || ''));
ipcMain.handle('shell:open-external', (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url);
});

ipcMain.on('bridge:start-drag', (event, filePath) => {
  if (!fs.existsSync(filePath)) return;
  event.sender.startDrag({ file: filePath, icon: getAppIcon(16) });
});
