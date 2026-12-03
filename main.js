const {
  app,
  BrowserWindow,
  ipcMain,
  clipboard,
  shell,
  nativeImage,
  session,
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
const { pathToFileURL } = require('url');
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
const SCHEMA_VERSION = 4;
const CLEAN_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
// Firefox-UA NUR auf accounts.google.com (Login-Formular), NICHT auf Nachfolge-/Profilbild-Seiten!
const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0';
const GOOGLE_SIGNIN_RE = /^https:\/\/accounts\.google\.com\//i;
const WEBVIEW_PRELOAD_PATH = path.join(__dirname, 'webview-preload.js');
const WEBVIEW_PRELOAD_URL = pathToFileURL(WEBVIEW_PRELOAD_PATH).href;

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
  providers: [
    { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/', partition: 'persist:chatgpt', color: '#10a37f', builtin: true },
    { id: 'claude', name: 'Claude', url: 'https://claude.ai/', partition: 'persist:claude', color: '#d97757', builtin: true },
    { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app', partition: 'persist:gemini', color: '#4285f4', builtin: true },
    { id: 'grok', name: 'Grok', url: 'https://grok.com/', partition: 'persist:grok', color: '#e5e7eb', builtin: true },
    { id: 'grokx', name: 'Grok (X)', url: 'https://x.com/i/grok', partition: 'persist:grokx', color: '#9ca3af', builtin: true }
  ],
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

function migrateConfig(raw) {
  const base = clone(DEFAULT_CONFIG);
  if (!raw || typeof raw !== 'object') return base;

  return {
    schemaVersion: SCHEMA_VERSION,
    settings: { ...base.settings, ...(raw.settings || {}) },
    providers: Array.isArray(raw.providers) && raw.providers.length > 0 ? raw.providers : base.providers,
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

// Chromium-Flags vor app.whenReady setzen
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
if (currentConfig.settings.disableWebAuthn !== false) {
  // Verhindert den Windows-Sicherheitsdialog "USB-Sicherheitsschlüssel einstecken" bei unsignierter App
  app.commandLine.appendSwitch('disable-features', 'WebAuthentication');
} else {
  app.commandLine.appendSwitch('aihub-allow-webauthn');
}

// ================= 2b. ANTI-DETECT & POPUP/REDIRECT-ROUTING =================
function configureSessionAntiDetect(ses) {
  if (!ses || ses.__antiDetectApplied) return;
  ses.__antiDetectApplied = true;
  ses.setUserAgent(CLEAN_UA);

  const major = (process.versions.chrome || '134').split('.')[0];
  const chromeChUa = `"Google Chrome";v="${major}", "Chromium";v="${major}", "Not_A Brand";v="24"`;
  const chromeChUaFull = `"Google Chrome";v="${process.versions.chrome}", "Chromium";v="${process.versions.chrome}", "Not_A Brand";v="24.0.0.0"`;

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    const isGoogleSignin = GOOGLE_SIGNIN_RE.test(details.url);

    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'x-requested-with') {
        delete headers[key];
      } else if (isGoogleSignin && lower.startsWith('sec-ch-ua')) {
        delete headers[key];
      } else if (!isGoogleSignin && lower === 'sec-ch-ua') {
        headers[key] = chromeChUa;
      } else if (!isGoogleSignin && lower === 'sec-ch-ua-full-version-list') {
        headers[key] = chromeChUaFull;
      }
    }

    headers['User-Agent'] = isGoogleSignin ? FIREFOX_UA : CLEAN_UA;
    callback({ cancel: false, requestHeaders: headers });
  });
}

// Domains, die IMMER innerhalb der App (mit gleicher Session/Cookies) statt im externen Browser oeffnen muessen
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

    // Auch Custom-Provider-Domains intern erlauben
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
async function startScreenshotCapture(hideMainFirst = true) {
  if (snipperWindow && !snipperWindow.isDestroyed()) {
    snipperWindow.focus();
    return;
  }

  wasVisibleBeforeSnip = mainWindow ? mainWindow.isVisible() : false;
  if (hideMainFirst && mainWindow && wasVisibleBeforeSnip) {
    mainWindow.hide();
    await new Promise((r) => setTimeout(r, 220));
  }

  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const sf = display.scaleFactor || 1;
    const capWidth = Math.round(display.size.width * sf);
    const capHeight = Math.round(display.size.height * sf);

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: capWidth, height: capHeight }
    });

    const source =
      sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];

    if (!source) {
      if (mainWindow && wasVisibleBeforeSnip) mainWindow.show();
      return;
    }

    const dataUrl = source.thumbnail.toDataURL();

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
      show: false,
      backgroundColor: '#000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    snipperWindow.setAlwaysOnTop(true, 'screen-saver');
    snipperWindow.loadFile('snipper.html');

    snipperWindow.webContents.once('did-finish-load', () => {
      if (!snipperWindow || snipperWindow.isDestroyed()) return;
      snipperWindow.webContents.send('snip:init', { dataUrl });
      snipperWindow.show();
      snipperWindow.focus();
    });

    snipperWindow.on('closed', () => {
      snipperWindow = null;
    });
  } catch (err) {
    if (mainWindow && wasVisibleBeforeSnip) mainWindow.show();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('screenshot:error', err.message);
    }
  }
}

function closeSnipper() {
  if (snipperWindow && !snipperWindow.isDestroyed()) {
    snipperWindow.close();
  }
  snipperWindow = null;
}

// ================= 5. AUTO-UPDATER (GITHUB RELEASES) =================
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
  for (const key of [prefSnip, 'Alt+Shift+S']) {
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

// WICHTIG: Keine setUserAgent-Wechsel mitten in Navigationen (verursachte Haenger bei Redirects!)
// Stattdessen: saubere HTTP-Header pro Session + konsistentes webview-preload.js + korrekte Popups
app.on('web-contents-created', (_event, contents) => {
  configureSessionAntiDetect(contents.session);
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
            preload: WEBVIEW_PRELOAD_PATH,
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
  configureSessionAntiDetect(session.defaultSession);
  currentConfig.providers.forEach((p) => {
    configureSessionAntiDetect(session.fromPartition(p.partition));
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
  cleanUA: CLEAN_UA,
  webviewPreloadUrl: WEBVIEW_PRELOAD_URL
}));

ipcMain.handle('app:quit', () => {
  isQuitting = true;
  app.quit();
});

// Dediziertes Login-Fenster mit automatischer Ziel-Weiterleitung & Auto-Skip bei Google-Profilbild-Zwischenseite
ipcMain.handle('auth:open-login-window', (_e, { partition, providerId, providerName, providerUrl }) => {
  return new Promise((resolve) => {
    const targetPartition = partition || 'persist:gemini';
    const continueUrl = providerUrl || 'https://gemini.google.com/app';
    const isGemini = providerId === 'gemini' || /gemini\.google\.com/i.test(continueUrl);
    const startUrl = isGemini
      ? `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(continueUrl)}`
      : continueUrl;

    configureSessionAntiDetect(session.fromPartition(targetPartition));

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
        preload: WEBVIEW_PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    const finish = (autoClosed = false) => {
      if (resolved) return;
      resolved = true;
      if (!loginWin.isDestroyed()) loginWin.close();
      resolve({ ok: true, autoClosed });
    };

    loginWin.webContents.on('did-navigate', (_ev, navUrl) => {
      if (GOOGLE_SIGNIN_RE.test(navUrl)) {
        passedGoogleLogin = true;
        return;
      }
      // Google-Nudge-Seiten wie "Profilbild einstellen" / "Daten bestaetigen" (gds.google.com) sofort ueberspringen!
      if (isGemini && passedGoogleLogin && /^https:\/\/(gds|myaccount)\.google\.com\//i.test(navUrl)) {
        loginWin.loadURL(continueUrl);
        return;
      }
      // Sobald wir nach erfolgreichem Login wieder auf Gemini sind -> Fenster automatisch schliessen
      if (isGemini && passedGoogleLogin && /^https:\/\/gemini\.google\.com\//i.test(navUrl)) {
        setTimeout(() => finish(true), 600);
      }
    });

    loginWin.loadURL(startUrl);
    loginWin.on('closed', () => {
      if (!resolved) {
        resolved = true;
        resolve({ ok: true, autoClosed: false });
      }
    });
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
    configureSessionAntiDetect(session.fromPartition(p.partition));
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

// ---- Screenshot IPC ----
ipcMain.handle('screenshot:start', () => startScreenshotCapture(true));

ipcMain.on('snip:cancel', () => {
  closeSnipper();
  if (mainWindow && wasVisibleBeforeSnip) {
    mainWindow.show();
    mainWindow.focus();
  }
});

ipcMain.on('snip:complete', (_e, dataUrl) => {
  closeSnipper();
  ensureDirs();

  try {
    const img = nativeImage.createFromDataURL(dataUrl);
    clipboard.writeImage(img);

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const fileName = `screenshot-${stamp}.png`;
    const filePath = path.join(BRIDGE_DIR, fileName);
    fs.writeFileSync(filePath, img.toPNG());

    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('screenshot:ready', { fileName, filePath });
        }
      }, 180);
    }
  } catch (err) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.webContents.send('screenshot:error', err.message);
    }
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
