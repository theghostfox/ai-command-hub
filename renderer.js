let config = null;
let appInfo = null;
let primaryId = 'chatgpt';
let secondaryId = 'claude';
let splitView = false;
let currentPreviewArchive = null;
const webviews = {};
const currentUrls = {};
const zoomLevels = {};
const muteState = {};

const $ = (id) => document.getElementById(id);

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function estimateTokens(text = '') {
  return Math.ceil((text || '').length / 3.8);
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString('de-DE', {
      day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  } catch {
    return iso || '';
  }
}

function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 3600);
}

function getEnabledProviders() {
  return (config?.providers || []).filter((p) => p.enabled !== false);
}

function getProvider(id) {
  const active = getEnabledProviders();
  return active.find((p) => p.id === id) || active[0] || config.providers[0];
}

// ================= PII- & CLIPBOARD-REINIGER =================
function scrubSensitiveText(text) {
  if (!text) return { cleaned: '', count: 0 };
  let count = 0;
  let cleaned = text.replace(/[\u200B-\u200D\uFEFF]/g, () => { count++; return ''; });

  const rules = [
    { re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, rep: '[EMAIL]' },
    { re: /\b[A-Z]{2}\d{2}[A-Z0-9\s]{12,30}\b/g, rep: '[IBAN]' },
    { re: /\b(?:sk-[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|xai-[a-zA-Z0-9_-]{20,})\b/g, rep: '[API_KEY]' },
    { re: /(?:\+49|0049|0)[1-9]\d{1,4}[\s/-]?\d{3,}[\s/-]?\d{2,}/g, rep: '[TELEFON]' }
  ];

  for (const r of rules) {
    cleaned = cleaned.replace(r.re, () => {
      count++;
      return r.rep;
    });
  }
  return { cleaned, count };
}

// ================= BOOTSTRAP =================
async function boot() {
  config = await window.aiHub.getConfig();
  appInfo = await window.aiHub.getAppInfo();
  $('verBadge').textContent = `v${appInfo.version}`;
  $('scratchpad').value = config.scratchpad || '';
  updateNotesMeta();

  syncProvidersUI();
  renderPrompts();
  refreshFileList();
  refreshArchiveList();
  setupTabs();
  setupShortcuts();

  window.aiHub.onFilesChanged(() => refreshFileList());

  window.aiHub.onQuickPaste(async () => {
    const clip = await window.aiHub.readClipboard();
    if (!clip) return;
    const res = await injectPromptIntoAI(primaryId, clip, false);
    if (res.ok) showToast(`Zwischenablage in ${getProvider(primaryId)?.name} eingefügt`);
  });

  window.aiHub.onScreenshotReady(async ({ fileName }) => {
    await refreshFileList();
    const pasted = await pasteClipboardImageIntoAI(primaryId);
    if (pasted) {
      showToast(`📸 Screenshot in ${getProvider(primaryId).name} eingefügt (auch unter „Dateien“: ${fileName})`);
    } else {
      showToast(`📸 Screenshot im Clipboard & in „Dateien“ (${fileName}) – drücke Strg+V`);
    }
  });

  window.aiHub.onScreenshotError((msg) => showToast(`Screenshot-Fehler: ${msg}`));

  window.aiHub.onUpdaterStatus((payload) => {
    $('updaterStatusLine').textContent = payload.message || '';
    const banner = $('updateBanner');
    const dlBtn = $('btnBannerDownload');
    const instBtn = $('btnBannerInstall');

    if (payload.state === 'available') {
      $('updateBannerText').textContent = `🚀 ${payload.message} (Deine Daten bleiben sicher erhalten)`;
      dlBtn.style.display = 'inline-block';
      instBtn.style.display = 'none';
      banner.classList.add('show');
    } else if (payload.state === 'downloading') {
      $('updateBannerText').textContent = `⬇️ ${payload.message}`;
      dlBtn.style.display = 'none';
      instBtn.style.display = 'none';
      banner.classList.add('show');
    } else if (payload.state === 'downloaded') {
      $('updateBannerText').textContent = `✅ ${payload.message} – Backup wird vor Neustart automatisch erstellt`;
      dlBtn.style.display = 'none';
      instBtn.style.display = 'inline-block';
      banner.classList.add('show');
    } else if (payload.state === 'up-to-date' || payload.state === 'error') {
      showToast(payload.message);
    }
  });
}

function syncUrlBar() {
  const url = currentUrls[primaryId] || getProvider(primaryId)?.url || '';
  if (document.activeElement !== $('urlBar')) {
    $('urlBar').value = url;
  }
}

function syncProvidersUI() {
  const nav = $('aiNav');
  const stage = $('stage');
  const targetSelect = $('handoffTarget');
  const archiveFilter = $('archiveFilterProvider');
  const broadcastWrap = $('broadcastTargets');

  const enabledProviders = getEnabledProviders();
  const prevTarget = targetSelect.value;
  const prevArchiveFilter = archiveFilter.value;
  const prevChecked = new Set(
    Array.from(broadcastWrap.querySelectorAll('input:checked')).map((el) => el.value)
  );

  nav.innerHTML = '';
  targetSelect.innerHTML = '';
  archiveFilter.innerHTML = '<option value="all">Alle KIs</option>';
  broadcastWrap.innerHTML = '';

  const enabledIds = new Set(enabledProviders.map((p) => p.id));

  Object.keys(webviews).forEach((id) => {
    if (!enabledIds.has(id)) {
      $(`pane-${id}`)?.remove();
      delete webviews[id];
      delete currentUrls[id];
    }
  });

  if (!enabledIds.has(primaryId)) primaryId = enabledProviders[0].id;
  if (!enabledIds.has(secondaryId)) {
    const other = enabledProviders.find((p) => p.id !== primaryId);
    secondaryId = other ? other.id : primaryId;
    if (enabledProviders.length < 2) splitView = false;
  }

  config.providers.forEach((p) => {
    const fOpt = document.createElement('option');
    fOpt.value = p.id;
    fOpt.textContent = p.enabled === false ? `${p.name} (deaktiviert)` : p.name;
    archiveFilter.appendChild(fOpt);
  });

  enabledProviders.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.className = 'ai-btn';
    btn.dataset.id = p.id;
    btn.innerHTML = `
      <span><span class="dot" style="background:${escapeHtml(p.color || '#6366f1')}"></span>${escapeHtml(p.name)}</span>
      <span class="shortcut-hint">${idx < 9 ? `^${idx + 1}` : ''}</span>
    `;
    btn.addEventListener('click', () => {
      primaryId = p.id;
      if (splitView && secondaryId === primaryId) {
        const other = enabledProviders.find((x) => x.id !== primaryId);
        if (other) secondaryId = other.id;
      }
      renderLayout();
    });
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (p.id === primaryId) return;
      secondaryId = p.id;
      splitView = true;
      renderLayout();
      showToast(`Split-View: ${getProvider(primaryId).name} | ${p.name}`);
    });
    nav.appendChild(btn);

    if (!webviews[p.id]) {
      const pane = document.createElement('div');
      pane.className = 'pane';
      pane.id = `pane-${p.id}`;
      pane.dataset.baseUrl = p.url;
      pane.innerHTML = `
        <div class="pane-header" id="header-${p.id}">
          <span id="header-url-${p.id}" class="ellipsis">${escapeHtml(p.name)} — ${escapeHtml(p.url)}</span>
          <span style="cursor:pointer;margin-left:8px;white-space:nowrap;" data-focus="${escapeHtml(p.id)}">Fokussieren</span>
        </div>
      `;
      pane.querySelector('[data-focus]').addEventListener('click', () => {
        primaryId = p.id;
        renderLayout();
      });

      const wv = document.createElement('webview');
      wv.setAttribute('partition', p.partition);
      wv.setAttribute('allowpopups', '');
      if (appInfo?.cleanUA) wv.setAttribute('useragent', appInfo.cleanUA);
      wv.src = p.url;

      currentUrls[p.id] = p.url;

      const updateNavUrl = (url) => {
        if (!url) return;
        currentUrls[p.id] = url;
        const curProv = getProvider(p.id);
        const hdr = $(`header-url-${p.id}`);
        if (hdr) hdr.textContent = `${curProv?.name || p.name} — ${url}`;
        if (p.id === primaryId) syncUrlBar();

        if (p.id === 'gemini' && /^https:\/\/gds\.google\.com\//i.test(url)) {
          wv.loadURL(curProv?.url || p.url);
          showToast('Google-Zwischenseite übersprungen → lade Gemini');
        }
      };

      wv.addEventListener('did-navigate', (e) => updateNavUrl(e.url));
      wv.addEventListener('did-navigate-in-page', (e) => updateNavUrl(e.url));
      wv.addEventListener('did-fail-load', (e) => {
        if (e.isMainFrame && e.errorCode !== -3) {
          showToast(`${p.name}: Seite konnte nicht geladen werden (${e.errorDescription || e.errorCode})`);
        }
      });

      pane.appendChild(wv);
      stage.appendChild(pane);
      webviews[p.id] = wv;
      zoomLevels[p.id] = 1.0;
      muteState[p.id] = false;
    } else {
      const pane = $(`pane-${p.id}`);
      const hdr = $(`header-url-${p.id}`);
      if (hdr) hdr.textContent = `${p.name} — ${currentUrls[p.id] || p.url}`;
      if (pane && pane.dataset.baseUrl !== p.url) {
        pane.dataset.baseUrl = p.url;
        webviews[p.id].loadURL(p.url);
      }
    }

    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    targetSelect.appendChild(opt);

    if (p.id !== 'grokx') {
      const lbl = document.createElement('label');
      const isChecked = prevChecked.size > 0
        ? prevChecked.has(p.id)
        : ['chatgpt', 'claude', 'gemini'].includes(p.id);
      lbl.innerHTML = `<input type="checkbox" value="${escapeHtml(p.id)}" ${isChecked ? 'checked' : ''} /> ${escapeHtml(p.name)}`;
      broadcastWrap.appendChild(lbl);
    }
  });

  if (prevTarget && enabledIds.has(prevTarget)) targetSelect.value = prevTarget;
  if (prevArchiveFilter) archiveFilter.value = prevArchiveFilter;
  renderLayout();
}

function renderLayout() {
  const enabledProviders = getEnabledProviders();

  document.querySelectorAll('.ai-btn').forEach((btn) => {
    btn.classList.remove('active', 'secondary');
    if (btn.dataset.id === primaryId) btn.classList.add('active');
    else if (splitView && btn.dataset.id === secondaryId) btn.classList.add('secondary');
  });

  enabledProviders.forEach((p) => {
    const pane = $(`pane-${p.id}`);
    const header = $(`header-${p.id}`);
    if (!pane) return;
    const isVisible = p.id === primaryId || (splitView && p.id === secondaryId);
    pane.classList.toggle('visible', isVisible);
    header.classList.toggle('focused', p.id === primaryId);
  });

  $('activeLabel').textContent = getProvider(primaryId)?.name || 'KI';
  $('toggleSplitBtn').textContent = splitView ? '◫ Split-View: AN' : '◫ Split-View: AUS';
  $('btnMute').textContent = muteState[primaryId] ? '🔇' : '🔊';
  syncUrlBar();

  if ($('handoffTarget').value === primaryId) {
    const alt = enabledProviders.find((p) => p.id !== primaryId);
    if (alt) $('handoffTarget').value = alt.id;
  }
}

// ================= NATIVES, VERTRAUENSWUERDIGES EINFUEGEN & SENDEN (isTrusted: true) =================
async function pasteClipboardImageIntoAI(providerId) {
  const wv = webviews[providerId];
  if (!wv) return false;
  const inputSels = config.selectors.inputs;

  try {
    wv.focus();
    await new Promise((r) => setTimeout(r, 120));

    await wv.executeJavaScript(`
      (function(selectors) {
        for (const sel of selectors) {
          try {
            const el = document.querySelector(sel);
            if (!el) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width > 10 && rect.height > 10) {
              el.click();
              el.focus();
              return true;
            }
          } catch {}
        }
        return false;
      })(${JSON.stringify(inputSels)});
    `, true);

    await new Promise((r) => setTimeout(r, 100));

    const wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : null;
    if (wcId) {
      const ok = await window.aiHub.pasteIntoWebview(wcId);
      if (ok) return true;
    }
    wv.paste();
    return true;
  } catch {
    return false;
  }
}

async function injectPromptIntoAI(providerId, text, autoSubmit = false) {
  const wv = webviews[providerId];
  if (!wv) return { ok: false, reason: 'Webview fehlt' };

  const inputSels = config.selectors.inputs;
  const btnSels = config.selectors.submitButtons;

  try {
    // 1. Eingabefeld im Webview lokalisieren, fokussieren & leeren
    const prep = await wv.executeJavaScript(`
      (function(inputSelectors) {
        let input = null;
        for (const sel of inputSelectors) {
          try {
            const el = document.querySelector(sel);
            if (!el) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width > 10 && rect.height > 10) { input = el; break; }
          } catch {}
        }
        if (!input) return { ok: false, reason: 'Eingabefeld nicht gefunden (eingeloggt?)' };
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
        return { ok: true };
      })(${JSON.stringify(inputSels)});
    `, true);

    if (!prep || !prep.ok) return prep || { ok: false, reason: 'Eingabefeld nicht gefunden' };

    const wcId = typeof wv.getWebContentsId === 'function' ? wv.getWebContentsId() : null;
    if (!wcId) return { ok: false, reason: 'Webview-ID nicht verfügbar' };

    // 2. Natives insertText ueber Chromium-Main-Prozess (isTrusted: true!)
    wv.focus();
    const insRes = await window.aiHub.nativeInjectPrompt({ wcId, text, autoSubmit: false });
    if (!insRes.ok) return insRes;

    // 3. Falls autoSubmit: Senden-Button-Koordinaten messen & echten OS-Mausklick senden (isTrusted: true!)
    if (autoSubmit) {
      await new Promise((r) => setTimeout(r, 260));
      const clickPoint = await wv.executeJavaScript(`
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

      return await window.aiHub.nativeInjectPrompt({ wcId, text: '', autoSubmit: true, clickPoint });
    }

    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

async function extractTextFromAI(providerId) {
  const wv = webviews[providerId];
  if (!wv) return '';
  const respSels = config.selectors.responses;

  const script = `
    (function(selectors) {
      const selected = window.getSelection()?.toString()?.trim();
      if (selected && selected.length > 5) return selected;

      for (const sel of selectors) {
        try {
          const nodes = Array.from(document.querySelectorAll(sel))
            .filter(el => el.innerText && el.innerText.trim().length > 10);
          if (nodes.length > 0) return nodes[nodes.length - 1].innerText.trim();
        } catch {}
      }
      return '';
    })(${JSON.stringify(respSels)});
  `;

  try {
    return await wv.executeJavaScript(script, true);
  } catch {
    return '';
  }
}

async function extractFullChatFromAI(providerId) {
  const wv = webviews[providerId];
  if (!wv) return null;

  const script = `
    (function() {
      const title = (document.title || '').replace(/\\s*[-|·]\\s*(ChatGPT|Claude|Gemini|Grok).*$/i, '').trim();
      const url = window.location.href;
      const turns = [];

      const gptNodes = document.querySelectorAll('[data-message-author-role]');
      if (gptNodes.length > 0) {
        gptNodes.forEach(el => {
          const role = el.getAttribute('data-message-author-role') === 'user' ? 'User' : 'AI';
          const text = (el.innerText || '').trim();
          if (text) turns.push({ role, text });
        });
      }

      if (turns.length === 0) {
        const gemNodes = document.querySelectorAll('user-query, model-response');
        if (gemNodes.length > 0) {
          gemNodes.forEach(el => {
            const role = el.tagName.toLowerCase() === 'user-query' ? 'User' : 'AI';
            const text = (el.innerText || '').trim();
            if (text) turns.push({ role, text });
          });
        }
      }

      if (turns.length === 0) {
        const claudeNodes = document.querySelectorAll('[data-testid="user-message"], .font-claude-response, .font-claude-message');
        if (claudeNodes.length > 0) {
          claudeNodes.forEach(el => {
            const isUser = el.getAttribute('data-testid') === 'user-message';
            const text = (el.innerText || '').trim();
            if (text) turns.push({ role: isUser ? 'User' : 'AI', text });
          });
        }
      }

      if (turns.length === 0) {
        const bubbles = Array.from(document.querySelectorAll('.message-bubble, article, .prose, .markdown'))
          .filter(el => el.innerText && el.innerText.trim().length > 12);
        if (bubbles.length > 0) {
          const seen = new Set();
          bubbles.forEach((el, idx) => {
            const text = el.innerText.trim();
            if (!seen.has(text)) {
              seen.add(text);
              turns.push({ role: idx % 2 === 0 ? 'Nachricht' : 'Antwort', text });
            }
          });
        } else {
          const mainText = (document.querySelector('main')?.innerText || document.body.innerText || '').trim();
          if (mainText) turns.push({ role: 'Verlauf', text: mainText });
        }
      }

      const markdown = turns
        .map(t => '### ' + t.role + '\\n\\n' + t.text)
        .join('\\n\\n---\\n\\n');

      return { title, url, markdown, turnCount: turns.length };
    })();
  `;

  try {
    return await wv.executeJavaScript(script, true);
  } catch {
    return null;
  }
}

async function extractCodeBlocksFromAI(providerId) {
  const wv = webviews[providerId];
  if (!wv) return [];
  const respSels = config.selectors.responses;

  const script = `
    (function(selectors) {
      let scope = document;
      for (const sel of selectors) {
        try {
          const nodes = Array.from(document.querySelectorAll(sel));
          if (nodes.length > 0) { scope = nodes[nodes.length - 1]; break; }
        } catch {}
      }
      let pres = Array.from(scope.querySelectorAll('pre'));
      if (pres.length === 0) pres = Array.from(document.querySelectorAll('pre')).slice(-6);

      return pres.map((pre) => {
        const codeEl = pre.querySelector('code') || pre;
        const cls = codeEl.className || '';
        const match = cls.match(/language-([a-z0-9_+-]+)/i);
        const lang = match ? match[1].toLowerCase() : 'txt';
        return { lang, code: (codeEl.innerText || '').trim() };
      }).filter(b => b.code.length > 0);
    })(${JSON.stringify(respSels)});
  `;

  try {
    return await wv.executeJavaScript(script, true);
  } catch {
    return [];
  }
}

function langToExt(lang) {
  const map = {
    python: '.py', py: '.py', javascript: '.js', js: '.js', typescript: '.ts', ts: '.ts',
    json: '.json', html: '.html', css: '.css', kotlin: '.kt', kt: '.kt', bash: '.sh',
    sh: '.sh', powershell: '.ps1', markdown: '.md', md: '.md', yaml: '.yml', yml: '.yml',
    sql: '.sql', xml: '.xml', bat: '.bat'
  };
  return map[lang] || '.txt';
}

// ================= CHAT-ARCHIV LOGIK =================
async function archiveCurrentChat() {
  const provider = getProvider(primaryId);
  const extracted = await extractFullChatFromAI(primaryId);
  if (!extracted || !extracted.markdown || extracted.markdown.length < 10) {
    return showToast('Konnte keinen Chat-Verlauf auslesen (Chat geöffnet?).');
  }

  const customTitle = $('archiveTitleInput').value.trim();
  const title = customTitle || extracted.title || `${provider.name}-Chat ${new Date().toLocaleDateString('de-DE')}`;

  const res = await window.aiHub.saveArchive({
    title,
    providerId: provider.id,
    providerName: provider.name,
    url: extracted.url,
    markdown: extracted.markdown
  });

  if (res.ok) {
    $('archiveTitleInput').value = '';
    await refreshArchiveList();
    showToast(`💾 Archiviert: „${res.title}“ (${extracted.turnCount} Abschnitte)`);
  }
}

async function refreshArchiveList() {
  const query = $('archiveSearchInput').value.trim();
  const providerId = $('archiveFilterProvider').value;
  const items = await window.aiHub.searchArchive({ query, providerId });
  const box = $('archiveList');
  box.innerHTML = '';

  if (items.length === 0) {
    box.innerHTML = `<span style="font-size:11px;color:var(--muted);padding:4px;">${query ? 'Keine Treffer im Archiv.' : 'Noch keine Chats archiviert. Klicke oben auf „💾“.'}</span>`;
    return;
  }

  items.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'item-card';
    card.innerHTML = `
      <div class="item-meta">
        <span><strong>${escapeHtml(item.providerName)}</strong></span>
        <span>${escapeHtml(formatDate(item.savedAt))}</span>
      </div>
      <div class="item-title">${escapeHtml(item.title)}</div>
      <div class="item-snippet">${escapeHtml(item.snippet)}</div>
      <div class="row" style="margin-top:2px;">
        <button class="btn btn-small btn-primary" data-view style="flex:1;">👁️ Öffnen</button>
        <button class="btn btn-small" data-handoff title="Als Kontext in aktive KI einfügen">🔄 Handoff</button>
        <button class="btn btn-small" data-bridge title="Als .md in Bridge-Ablage kopieren">📁</button>
        <button class="btn btn-small btn-danger" data-del title="Löschen">×</button>
      </div>
    `;

    card.querySelector('[data-view]').addEventListener('click', () => openArchivePreview(item.filePath));

    card.querySelector('[data-handoff]').addEventListener('click', async () => {
      const full = await window.aiHub.readArchive(item.filePath);
      if (!full) return;
      const wrapped = `[Archivierter Chat: „${full.title}“ (${full.providerName})]\nBitte nutze diesen gespeicherten Gesprächsverlauf als Kontext:\n\n---\n${full.body}\n---`;
      const res = await injectPromptIntoAI(primaryId, wrapped, false);
      if (res.ok) showToast(`Archiv-Chat in ${getProvider(primaryId).name} eingefügt`);
      else {
        await window.aiHub.writeClipboard(wrapped);
        showToast('Im Clipboard (Strg+V)');
      }
    });

    card.querySelector('[data-bridge]').addEventListener('click', async () => {
      const res = await window.aiHub.archiveToBridge(item.filePath);
      if (res.ok) {
        await refreshFileList();
        showToast(`${res.name} in Bridge-Ablage kopiert`);
      }
    });

    card.querySelector('[data-del]').addEventListener('click', async () => {
      await window.aiHub.deleteArchive(item.filePath);
      refreshArchiveList();
      showToast('Archiv-Eintrag gelöscht');
    });

    box.appendChild(card);
  });
}

async function openArchivePreview(filePath) {
  const full = await window.aiHub.readArchive(filePath);
  if (!full) return;
  currentPreviewArchive = full;
  $('archiveModalTitle').textContent = full.title;
  $('archiveModalMeta').textContent = `${full.providerName} · Gespeichert am ${formatDate(full.savedAt)} · ${full.body.length} Zeichen`;
  $('archiveModalBody').textContent = full.body;
  $('btnArchiveModalUrl').style.display = full.url ? 'inline-block' : 'none';
  $('archiveModal').classList.add('open');
}

$('btnSaveArchive').addEventListener('click', archiveCurrentChat);
$('btnArchiveTop').addEventListener('click', archiveCurrentChat);
$('btnOpenArchiveDir').addEventListener('click', () => window.aiHub.openArchiveFolder());

let searchTimer = null;
$('archiveSearchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refreshArchiveList, 160);
});
$('archiveFilterProvider').addEventListener('change', refreshArchiveList);

$('btnCloseArchiveModal').addEventListener('click', () => $('archiveModal').classList.remove('open'));
$('archiveModal').addEventListener('click', (e) => {
  if (e.target.id === 'archiveModal') $('archiveModal').classList.remove('open');
});
$('btnArchiveModalCopy').addEventListener('click', async () => {
  if (!currentPreviewArchive) return;
  await window.aiHub.writeClipboard(currentPreviewArchive.body);
  showToast('Archivierter Chat kopiert');
});
$('btnArchiveModalHandoff').addEventListener('click', async () => {
  if (!currentPreviewArchive) return;
  const wrapped = `[Archivierter Chat: „${currentPreviewArchive.title}“ (${currentPreviewArchive.providerName})]\n\n---\n${currentPreviewArchive.body}\n---`;
  $('archiveModal').classList.remove('open');
  const res = await injectPromptIntoAI(primaryId, wrapped, false);
  if (res.ok) showToast(`In ${getProvider(primaryId).name} eingefügt`);
  else {
    await window.aiHub.writeClipboard(wrapped);
    showToast('Im Clipboard (Strg+V)');
  }
});
$('btnArchiveModalBridge').addEventListener('click', async () => {
  if (!currentPreviewArchive) return;
  const res = await window.aiHub.archiveToBridge(currentPreviewArchive.filePath);
  if (res.ok) {
    await refreshFileList();
    showToast(`In Bridge kopiert: ${res.name}`);
  }
});
$('btnArchiveModalUrl').addEventListener('click', () => {
  if (currentPreviewArchive?.url) window.aiHub.openExternal(currentPreviewArchive.url);
});

// ================= HANDOFF, SYNTHESE & CODE-SCAN =================
$('btnRequestSummary').addEventListener('click', async () => {
  const summaryPrompt = config.prompts.find((p) => p.id === 'handoff-default')?.body ||
    'Fasse unser Gespräch verlustfrei (Ziel, Stand, Code/Fakten, Regeln, nächster Schritt) für eine andere KI zusammen.';
  const res = await injectPromptIntoAI(primaryId, summaryPrompt, true);
  if (res.ok) showToast(`Handoff-Summary bei ${getProvider(primaryId).name} angefordert`);
  else showToast(`Fehler: ${res.reason}`);
});

$('btnSendHandoff').addEventListener('click', async () => {
  const targetId = $('handoffTarget').value;
  let text = await extractTextFromAI(primaryId);
  if (!text) text = await window.aiHub.readClipboard();
  if (!text) return showToast('Kein Text gefunden.');

  const wrapped = `[Kontext-Übergabe von ${getProvider(primaryId).name}]\nBitte übernimm diesen Stand nahtlos und warte auf meine nächste Anweisung (oder schlage den nächsten Schritt vor):\n\n---\n${text}\n---`;
  primaryId = targetId;
  renderLayout();
  setTimeout(async () => {
    const res = await injectPromptIntoAI(targetId, wrapped, false);
    if (res.ok) showToast(`Übergabe in ${getProvider(targetId).name} eingefügt`);
    else {
      await window.aiHub.writeClipboard(wrapped);
      showToast('In Zwischenablage gelegt (Strg+V)');
    }
  }, 150);
});

$('btnSecondOpinion').addEventListener('click', async () => {
  const targetId = $('handoffTarget').value;
  let text = await extractTextFromAI(primaryId);
  if (!text) text = await window.aiHub.readClipboard();
  if (!text) return showToast('Kein Text gefunden.');

  const wrapped = `Hier ist eine Antwort von ${getProvider(primaryId).name}. Prüfe sie kritisch auf Fehler, Lücken, Sicherheitsprobleme und zeige ggf. eine bessere Lösung:\n\n---\n${text}\n---`;
  primaryId = targetId;
  renderLayout();
  setTimeout(async () => {
    const res = await injectPromptIntoAI(targetId, wrapped, true);
    if (res.ok) showToast(`Second Opinion an ${getProvider(targetId).name} gesendet`);
    else showToast(`Fehler: ${res.reason}`);
  }, 150);
});

$('btnSynthesize').addEventListener('click', async () => {
  const targetId = $('handoffTarget').value;
  const textA = await extractTextFromAI(primaryId);
  const textB = splitView ? await extractTextFromAI(secondaryId) : await window.aiHub.readClipboard();
  if (!textA || !textB) {
    return showToast('Für Synthese Split-View nutzen oder 2. Antwort im Clipboard haben.');
  }

  const nameA = getProvider(primaryId).name;
  const nameB = splitView ? getProvider(secondaryId).name : 'Zwischenablage';
  const prompt = `Vergleiche folgende zwei KI-Antworten, eliminiere Fehler/Widersprüche und kombiniere die jeweils stärksten Punkte zu einer optimalen Gesamtlösung:\n\n=== Antwort A (${nameA}) ===\n${textA}\n\n=== Antwort B (${nameB}) ===\n${textB}`;

  primaryId = targetId;
  renderLayout();
  setTimeout(async () => {
    const res = await injectPromptIntoAI(targetId, prompt, false);
    if (res.ok) showToast(`Synthese-Prompt in ${getProvider(targetId).name} bereitgestellt`);
    else {
      await window.aiHub.writeClipboard(prompt);
      showToast('Synthese-Prompt im Clipboard (Strg+V)');
    }
  }, 150);
});

$('btnScanCode').addEventListener('click', async () => {
  const blocks = await extractCodeBlocksFromAI(primaryId);
  const box = $('codeBlockList');
  box.innerHTML = '';

  if (blocks.length === 0) {
    box.innerHTML = '<span style="font-size:11px;color:var(--muted);">Keine Code-Blöcke gefunden.</span>';
    return;
  }

  blocks.forEach((b, i) => {
    const ext = langToExt(b.lang);
    const el = document.createElement('div');
    el.className = 'item-card';
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;">
        <span style="font-size:11px;font-weight:600;">Block #${i + 1} (${escapeHtml(b.lang)} → ${ext})</span>
        <div class="row">
          <button class="btn btn-small" data-copy>Kopieren</button>
          <button class="btn btn-small btn-primary" data-save>→ Datei</button>
        </div>
      </div>
      <div class="code-preview">${escapeHtml(b.code.slice(0, 260))}</div>
    `;
    el.querySelector('[data-copy]').addEventListener('click', async () => {
      await window.aiHub.writeClipboard(b.code);
      showToast(`Code-Block #${i + 1} kopiert`);
    });
    el.querySelector('[data-save]').addEventListener('click', async () => {
      const saved = await window.aiHub.saveTextAsFile({
        text: b.code,
        filename: `${primaryId}-snippet-${i + 1}`,
        ext
      });
      await refreshFileList();
      showToast(`Gespeichert: ${saved.name}`);
    });
    box.appendChild(el);
  });
});

// ================= PROMPT-BIBLIOTHEK =================
async function expandTemplate(body) {
  let out = body;
  if (out.includes('{{clipboard}}')) {
    const clip = await window.aiHub.readClipboard();
    out = out.replaceAll('{{clipboard}}', clip || '');
  }
  if (out.includes('{{selection}}')) {
    let sel = await extractTextFromAI(primaryId);
    if (!sel) sel = await window.aiHub.readClipboard();
    out = out.replaceAll('{{selection}}', sel || '');
  }
  return out;
}

function renderPrompts() {
  const list = $('promptList');
  list.innerHTML = '';

  config.prompts.forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'item-card';
    card.innerHTML = `
      <div class="item-title">${escapeHtml(p.title)}</div>
      <div class="item-snippet ellipsis">${escapeHtml(p.body)}</div>
      <div class="row">
        <button class="btn btn-small" data-ins style="flex:1;">Einfügen</button>
        <button class="btn btn-small btn-primary" data-send style="flex:1;">Senden</button>
        <button class="btn btn-small" data-cast title="In Broadcast-Feld übernehmen">📢</button>
        <button class="btn btn-small btn-danger" data-del title="Löschen">×</button>
      </div>
    `;
    card.querySelector('[data-ins]').addEventListener('click', async () => {
      const res = await injectPromptIntoAI(primaryId, await expandTemplate(p.body), false);
      showToast(res.ok ? 'Prompt eingefügt' : `Fehler: ${res.reason}`);
    });
    card.querySelector('[data-send]').addEventListener('click', async () => {
      const res = await injectPromptIntoAI(primaryId, await expandTemplate(p.body), true);
      showToast(res.ok ? 'Prompt gesendet' : `Fehler: ${res.reason}`);
    });
    card.querySelector('[data-cast]').addEventListener('click', async () => {
      $('broadcastInput').value = await expandTemplate(p.body);
      updateBroadcastMeta();
      $('broadcastInput').focus();
    });
    card.querySelector('[data-del]').addEventListener('click', async () => {
      config.prompts.splice(idx, 1);
      await window.aiHub.saveConfig(config);
      renderPrompts();
      showToast('Prompt gelöscht');
    });
    list.appendChild(card);
  });
}

$('btnAddPrompt').addEventListener('click', async () => {
  const title = $('newPromptTitle').value.trim();
  const body = $('newPromptBody').value.trim();
  if (!title || !body) return showToast('Titel und Prompt-Text ausfüllen.');
  config.prompts.unshift({ id: `p-${Date.now()}`, title, body });
  await window.aiHub.saveConfig(config);
  $('newPromptTitle').value = '';
  $('newPromptBody').value = '';
  renderPrompts();
  showToast('Prompt gespeichert');
});

// ================= DATEI-BRIDGE =================
async function saveToBridge(source) {
  let text = source === 'reply' ? await extractTextFromAI(primaryId) : await window.aiHub.readClipboard();
  if (!text) return showToast('Kein Text vorhanden.');
  const filename = $('fileNameInput').value.trim() || `${primaryId}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`;
  const ext = $('fileExtSelect').value;
  const saved = await window.aiHub.saveTextAsFile({ text, filename, ext });
  $('fileNameInput').value = '';
  await refreshFileList();
  showToast(`Gespeichert: ${saved.name}`);
}

$('btnReplyToFile').addEventListener('click', () => saveToBridge('reply'));
$('btnClipToFile').addEventListener('click', () => saveToBridge('clip'));
$('btnOpenFolder').addEventListener('click', () => window.aiHub.openBridgeFolder());

async function refreshFileList() {
  const files = await window.aiHub.listFiles();
  const list = $('fileList');
  list.innerHTML = '';

  files.forEach((f) => {
    const isImage = /\.(png|jpe?g|webp|gif)$/i.test(f.name);
    const chip = document.createElement('div');
    chip.className = 'chip draggable';
    chip.draggable = true;
    chip.title = 'Mit Maus in ein KI-Fenster ziehen = Dateianhang hochladen';
    chip.innerHTML = `
      <span class="ellipsis">${isImage ? '🖼️' : '📎'} ${escapeHtml(f.name)}</span>
      ${isImage
        ? '<button class="btn btn-small" data-paste-img title="Bild direkt in aktive KI einfügen">→KI</button>'
        : '<button class="btn btn-small" data-paste title="Inhalt als Text einfügen">→Txt</button>'}
      <button class="btn btn-small" data-del title="Löschen">×</button>
    `;
    chip.addEventListener('dragstart', (e) => {
      e.preventDefault();
      window.aiHub.startFileDrag(f.path);
    });

    const pasteImgBtn = chip.querySelector('[data-paste-img]');
    if (pasteImgBtn) {
      pasteImgBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const copied = await window.aiHub.copyImageToClipboard(f.path);
        if (!copied) return showToast('Bild konnte nicht geladen werden.');
        const ok = await pasteClipboardImageIntoAI(primaryId);
        showToast(ok ? `🖼️ ${f.name} in ${getProvider(primaryId).name} eingefügt` : 'Bild liegt im Clipboard (Strg+V)');
      });
    }

    const pasteBtn = chip.querySelector('[data-paste]');
    if (pasteBtn) {
      pasteBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const { name, content } = await window.aiHub.readFile(f.path);
        const block = `Datei \`${name}\`:\n\`\`\`\n${content}\n\`\`\``;
        const res = await injectPromptIntoAI(primaryId, block, false);
        if (res.ok) showToast(`${name} eingefügt`);
        else {
          await window.aiHub.writeClipboard(block);
          showToast('Im Clipboard (Strg+V)');
        }
      });
    }
    chip.querySelector('[data-del]').addEventListener('click', async (e) => {
      e.stopPropagation();
      await window.aiHub.deleteFile(f.path);
      refreshFileList();
    });
    list.appendChild(chip);
  });
}

const dz = $('dropzone');
dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
dz.addEventListener('drop', async (e) => {
  e.preventDefault();
  dz.classList.remove('dragover');
  for (const file of e.dataTransfer.files) {
    const filePath = window.aiHub.getDroppedFilePath(file);
    if (filePath) await window.aiHub.copyExternalFile(filePath);
  }
  await refreshFileList();
  showToast('Datei(en) hinzugefügt');
});

// ================= SCRATCHPAD =================
let notesSaveTimer = null;
function updateNotesMeta() {
  const val = $('scratchpad').value;
  $('notesMeta').textContent = `${val.length} Zeichen · ~${estimateTokens(val)} Tok`;
}

$('scratchpad').addEventListener('input', () => {
  updateNotesMeta();
  clearTimeout(notesSaveTimer);
  notesSaveTimer = setTimeout(async () => {
    config.scratchpad = $('scratchpad').value;
    await window.aiHub.saveConfig(config);
  }, 500);
});

$('btnAppendReply').addEventListener('click', async () => {
  const txt = await extractTextFromAI(primaryId);
  if (!txt) return showToast('Keine Antwort gefunden.');
  const cur = $('scratchpad').value;
  $('scratchpad').value = `${cur ? cur + '\n\n---\n' : ''}### ${getProvider(primaryId).name}\n${txt}`;
  $('scratchpad').dispatchEvent(new Event('input'));
  showToast('Ins Scratchpad übernommen');
});

$('btnScrubNotes').addEventListener('click', () => {
  const { cleaned, count } = scrubSensitiveText($('scratchpad').value);
  $('scratchpad').value = cleaned;
  $('scratchpad').dispatchEvent(new Event('input'));
  showToast(`Datenschutz-Filter: ${count} Muster bereinigt`);
});

$('btnNotesToAI').addEventListener('click', async () => {
  const txt = $('scratchpad').value.trim();
  if (!txt) return showToast('Scratchpad ist leer.');
  const res = await injectPromptIntoAI(primaryId, txt, false);
  showToast(res.ok ? `In ${getProvider(primaryId).name} eingefügt` : `Fehler: ${res.reason}`);
});

$('btnNotesToFile').addEventListener('click', async () => {
  const txt = $('scratchpad').value.trim();
  if (!txt) return showToast('Scratchpad ist leer.');
  const saved = await window.aiHub.saveTextAsFile({
    text: txt,
    filename: `scratchpad-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`,
    ext: '.md'
  });
  await refreshFileList();
  showToast(`Gespeichert: ${saved.name}`);
});

// ================= TOPBAR, NAVIGATION, POP-OUT, CACHE & BROADCAST =================
$('btnScreenshotTop').addEventListener('click', async () => {
  const res = await window.aiHub.startScreenshot();
  if (res && !res.ok && res.error) showToast(`Screenshot-Fehler: ${res.error}`);
});
$('btnBannerDownload').addEventListener('click', () => window.aiHub.downloadUpdate());
$('btnBannerInstall').addEventListener('click', () => window.aiHub.installUpdate());
$('btnBannerClose').addEventListener('click', () => $('updateBanner').classList.remove('show'));

$('toggleSplitBtn').addEventListener('click', () => {
  const enabled = getEnabledProviders();
  if (enabled.length < 2) return showToast('Für Split-View müssen mindestens 2 KIs aktiviert sein.');
  splitView = !splitView;
  if (splitView && secondaryId === primaryId) {
    const other = enabled.find((p) => p.id !== primaryId);
    if (other) secondaryId = other.id;
  }
  renderLayout();
});

$('toggleBridgeBtn').addEventListener('click', () => $('bridgePanel').classList.toggle('hidden'));
$('btnBack').addEventListener('click', () => { if (webviews[primaryId]?.canGoBack()) webviews[primaryId].goBack(); });
$('btnForward').addEventListener('click', () => { if (webviews[primaryId]?.canGoForward()) webviews[primaryId].goForward(); });
$('btnReload').addEventListener('click', () => webviews[primaryId]?.reload());
$('btnHome').addEventListener('click', () => {
  const p = getProvider(primaryId);
  if (p && webviews[primaryId]) {
    webviews[primaryId].loadURL(p.url);
    showToast(`Lade ${p.name}-Startseite...`);
  }
});

$('btnPopout').addEventListener('click', async () => {
  const p = getProvider(primaryId);
  if (!p) return;
  await window.aiHub.openPopout({
    id: p.id,
    name: p.name,
    url: currentUrls[p.id] || p.url,
    partition: p.partition
  });
  showToast(`🪟 ${p.name} im echten Top-Level-Fenster geöffnet`);
});

$('btnCleanCache').addEventListener('click', async () => {
  const p = getProvider(primaryId);
  if (!p) return;
  const res = await window.aiHub.clearCacheAndSW(p.partition);
  if (res.ok) {
    webviews[primaryId]?.loadURL(p.url);
    showToast(`🧹 Cache & Service Worker für ${p.name} geleert (Login bleibt erhalten)`);
  } else {
    showToast(`Fehler beim Leeren: ${res.error}`);
  }
});

$('btnDevTools').addEventListener('click', async () => {
  const wv = webviews[primaryId];
  const wcId = typeof wv?.getWebContentsId === 'function' ? wv.getWebContentsId() : null;
  if (wcId) await window.aiHub.openDevTools(wcId);
});

$('urlBar').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    let val = $('urlBar').value.trim();
    if (!val) return;
    if (!/^https?:\/\//i.test(val)) val = `https://${val}`;
    webviews[primaryId]?.loadURL(val);
    $('urlBar').blur();
  }
});

$('btnLoginWin').addEventListener('click', async () => {
  const p = getProvider(primaryId);
  showToast(`Öffne Login-Fenster für ${p.name}...`);
  await window.aiHub.openLoginWindow({
    partition: p.partition,
    providerId: p.id,
    providerName: p.name,
    providerUrl: p.url
  });
  webviews[primaryId]?.loadURL(p.url);
  showToast(`${p.name} wird mit der aktuellen Session neu geladen`);
});

function setZoom(delta, reset = false) {
  const next = reset ? 1.0 : Math.min(1.6, Math.max(0.6, (zoomLevels[primaryId] || 1.0) + delta));
  zoomLevels[primaryId] = next;
  try { webviews[primaryId].setZoomFactor(next); } catch {}
  showToast(`Zoom: ${Math.round(next * 100)}%`);
}
$('btnZoomOut').addEventListener('click', () => setZoom(-0.1));
$('btnZoomReset').addEventListener('click', () => setZoom(0, true));
$('btnZoomIn').addEventListener('click', () => setZoom(0.1));

$('btnMute').addEventListener('click', () => {
  muteState[primaryId] = !muteState[primaryId];
  try { webviews[primaryId].setAudioMuted(muteState[primaryId]); } catch {}
  $('btnMute').textContent = muteState[primaryId] ? '🔇' : '🔊';
});

$('btnCopyLast').addEventListener('click', async () => {
  const text = await extractTextFromAI(primaryId);
  if (!text) return showToast('Keine Antwort gefunden (oder Text markieren).');
  await window.aiHub.writeClipboard(text);
  showToast(`Kopiert (${text.length} Zeichen)`);
});

$('btnScrubClip').addEventListener('click', async () => {
  const raw = await window.aiHub.readClipboard();
  if (!raw) return showToast('Zwischenablage ist leer.');
  const { cleaned, count } = scrubSensitiveText(raw);
  await window.aiHub.writeClipboard(cleaned);
  showToast(`Clipboard gesäubert (${count} Treffer entfernt)`);
});

function updateBroadcastMeta() {
  $('broadcastMeta').textContent = `~${estimateTokens($('broadcastInput').value)} Tok`;
}
$('broadcastInput').addEventListener('input', updateBroadcastMeta);

$('btnScrubBroadcast').addEventListener('click', () => {
  const { cleaned, count } = scrubSensitiveText($('broadcastInput').value);
  $('broadcastInput').value = cleaned;
  updateBroadcastMeta();
  showToast(`Prompt gesäubert (${count} Treffer ersetzt)`);
});

async function runBroadcast() {
  const prompt = $('broadcastInput').value.trim();
  if (!prompt) return;
  const selected = Array.from(document.querySelectorAll('#broadcastTargets input:checked')).map((el) => el.value);
  if (selected.length === 0) return showToast('Mindestens eine Ziel-KI anhaken.');

  if (config.settings.autoSplitOnBroadcast && selected.length === 2) {
    primaryId = selected[0];
    secondaryId = selected[1];
    splitView = true;
    renderLayout();
  }

  let sent = 0;
  for (const id of selected) {
    const res = await injectPromptIntoAI(id, prompt, true);
    if (res.ok) sent++;
  }
  $('broadcastInput').value = '';
  updateBroadcastMeta();
  showToast(`Multi-Send: an ${sent}/${selected.length} KIs gesendet`);
}

$('btnBroadcast').addEventListener('click', runBroadcast);
$('broadcastInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.ctrlKey) {
    e.preventDefault();
    runBroadcast();
  }
});

// ================= SETTINGS, PROVIDER-MANAGER & BACKUP =================
async function openSettingsModal() {
  const info = await window.aiHub.getAppInfo();
  $('appInfoBox').innerHTML = `
    <strong>Version:</strong> ${escapeHtml(info.version)} (${info.isPackaged ? 'Installierte .exe' : 'Dev-Modus'}) ·
    <strong>App-Hotkey:</strong> ${escapeHtml(info.activeHotkey)} ·
    <strong>Screenshot:</strong> ${escapeHtml(info.activeScreenshotHotkey)}<br/>
    <strong>Datenordner (update-sicher):</strong> ${escapeHtml(info.dataDir)}
  `;
  $('setTray').checked = !!config.settings.minimizeToTray;
  $('setAutoSplit').checked = !!config.settings.autoSplitOnBroadcast;
  $('setAutoUpdate').checked = config.settings.autoCheckUpdates !== false;
  $('setDisableWebAuthn').checked = config.settings.disableWebAuthn !== false;
  $('setHotkey').value = config.settings.globalHotkey || 'Alt+Space';
  $('setSnipHotkey').value = config.settings.screenshotHotkey || 'Ctrl+Shift+S';
  $('selInputs').value = config.selectors.inputs.join('\n');
  $('selResponses').value = config.selectors.responses.join('\n');
  renderProviderManager();
  $('settingsModal').classList.add('open');
}

function renderProviderManager() {
  const box = $('providerManagerList');
  box.innerHTML = '';

  config.providers.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = `provider-row${p.enabled === false ? ' disabled' : ''}`;
    row.dataset.id = p.id;
    row.innerHTML = `
      <input type="checkbox" data-field="enabled" ${p.enabled !== false ? 'checked' : ''} title="In Seitenleiste aktivieren/deaktivieren" style="width:auto;" />
      <input type="color" data-field="color" value="${escapeHtml(p.color || '#6366f1')}" title="Farbpunkt" />
      <input type="text" data-field="name" value="${escapeHtml(p.name)}" placeholder="Name" style="max-width:130px;" />
      <input type="url" data-field="url" value="${escapeHtml(p.url)}" placeholder="https://..." />
      <button class="btn btn-small" data-clean title="Cache & Service Worker leeren (Login bleibt)">🧹</button>
      <button class="btn btn-small btn-warn" data-reset-sess title="Kompletten Login/Cookies NUR für diese KI zurücksetzen">🔄</button>
      <button class="btn btn-small" data-up title="Nach oben" ${idx === 0 ? 'disabled' : ''}>↑</button>
      <button class="btn btn-small" data-down title="Nach unten" ${idx === config.providers.length - 1 ? 'disabled' : ''}>↓</button>
      ${p.builtin
        ? '<span style="font-size:10px;color:var(--muted);width:24px;text-align:center;" title="Standard-KI">Std</span>'
        : '<button class="btn btn-small btn-danger" data-del title="Eigene KI löschen">×</button>'}
    `;

    row.querySelector('[data-field="enabled"]').addEventListener('change', (e) => {
      row.classList.toggle('disabled', !e.target.checked);
    });

    row.querySelector('[data-clean]').addEventListener('click', async () => {
      const res = await window.aiHub.clearCacheAndSW(p.partition);
      if (res.ok) {
        webviews[p.id]?.loadURL(p.url);
        showToast(`🧹 Cache & SW für ${p.name} geleert`);
      }
    });

    row.querySelector('[data-reset-sess]').addEventListener('click', async () => {
      const ok = confirm(`Cookies & Login wirklich NUR für „${p.name}“ zurücksetzen? (Alle anderen KIs bleiben eingeloggt.)`);
      if (!ok) return;
      const res = await window.aiHub.resetFullSession(p.partition);
      if (res.ok) {
        webviews[p.id]?.loadURL(p.url);
        showToast(`🔄 Session für ${p.name} komplett zurückgesetzt – jetzt frisch einloggen`);
      }
    });

    row.querySelector('[data-up]')?.addEventListener('click', () => {
      if (idx <= 0) return;
      syncProviderEditsFromDOM();
      const [item] = config.providers.splice(idx, 1);
      config.providers.splice(idx - 1, 0, item);
      renderProviderManager();
    });

    row.querySelector('[data-down]')?.addEventListener('click', () => {
      if (idx >= config.providers.length - 1) return;
      syncProviderEditsFromDOM();
      const [item] = config.providers.splice(idx, 1);
      config.providers.splice(idx + 1, 0, item);
      renderProviderManager();
    });

    row.querySelector('[data-del]')?.addEventListener('click', async () => {
      syncProviderEditsFromDOM();
      config.providers = config.providers.filter((x) => x.id !== p.id);
      const res = await window.aiHub.saveConfig(config);
      config = res.config;
      syncProvidersUI();
      renderProviderManager();
      showToast(`${p.name} gelöscht`);
    });

    box.appendChild(row);
  });
}

function syncProviderEditsFromDOM() {
  const rows = Array.from(document.querySelectorAll('#providerManagerList .provider-row'));
  if (!rows.length) return;
  const byId = new Map(config.providers.map((p) => [p.id, p]));
  const updated = [];

  for (const row of rows) {
    const orig = byId.get(row.dataset.id);
    if (!orig) continue;
    const enabled = row.querySelector('[data-field="enabled"]').checked;
    const color = row.querySelector('[data-field="color"]').value || orig.color;
    const name = row.querySelector('[data-field="name"]').value.trim() || orig.name;
    let url = row.querySelector('[data-field="url"]').value.trim() || orig.url;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    updated.push({ ...orig, enabled, color, name, url });
  }
  config.providers = updated;
}

$('btnSaveProviders').addEventListener('click', async () => {
  syncProviderEditsFromDOM();
  if (!config.providers.some((p) => p.enabled)) {
    return showToast('Mindestens eine KI muss aktiviert bleiben.');
  }
  const res = await window.aiHub.saveConfig(config);
  config = res.config;
  syncProvidersUI();
  renderProviderManager();
  showToast('KI-Liste & Seitenleiste aktualisiert');
});

$('btnResetProviders').addEventListener('click', async () => {
  config = await window.aiHub.resetProviders();
  syncProvidersUI();
  renderProviderManager();
  showToast('Standard-KIs wiederhergestellt (eigene KIs bleiben erhalten)');
});

$('btnAddCustomAI').addEventListener('click', async () => {
  syncProviderEditsFromDOM();
  const name = $('customName').value.trim();
  let url = $('customUrl').value.trim();
  const color = $('customColor').value || '#a855f7';
  if (!name || !url) return showToast('Name und URL angeben.');
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  const id = `custom_${Date.now()}`;
  config.providers.push({ id, name, url, partition: `persist:${id}`, color, builtin: false, enabled: true });
  const res = await window.aiHub.saveConfig(config);
  config = res.config;
  $('customName').value = '';
  $('customUrl').value = '';
  syncProvidersUI();
  renderProviderManager();
  showToast(`${name} hinzugefügt`);
});

$('btnOpenSettings').addEventListener('click', openSettingsModal);
$('btnCloseSettings').addEventListener('click', () => $('settingsModal').classList.remove('open'));
$('settingsModal').addEventListener('click', (e) => {
  if (e.target.id === 'settingsModal') $('settingsModal').classList.remove('open');
});

$('btnCheckUpdate').addEventListener('click', async () => {
  const res = await window.aiHub.checkForUpdates();
  if (!res.ok && res.message) showToast(res.message);
});

$('btnSaveGeneral').addEventListener('click', async () => {
  config.settings.minimizeToTray = $('setTray').checked;
  config.settings.autoSplitOnBroadcast = $('setAutoSplit').checked;
  config.settings.autoCheckUpdates = $('setAutoUpdate').checked;
  config.settings.disableWebAuthn = $('setDisableWebAuthn').checked;
  config.settings.globalHotkey = $('setHotkey').value.trim() || 'Alt+Space';
  config.settings.screenshotHotkey = $('setSnipHotkey').value.trim() || 'Ctrl+Shift+S';
  const res = await window.aiHub.saveConfig(config);
  config = res.config;
  showToast(
    res.restartNeeded
      ? 'Gespeichert! Für die Sicherheitsschlüssel-Option App einmal neu starten.'
      : `Gespeichert (App: ${res.activeHotkey} | Snip: ${res.activeScreenshotHotkey})`
  );
  openSettingsModal();
});

$('btnSaveSelectors').addEventListener('click', async () => {
  const inputs = $('selInputs').value.split('\n').map((s) => s.trim()).filter(Boolean);
  const responses = $('selResponses').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (inputs.length) config.selectors.inputs = inputs;
  if (responses.length) config.selectors.responses = responses;
  const res = await window.aiHub.saveConfig(config);
  config = res.config;
  showToast('DOM-Selektoren gespeichert');
});

$('btnResetSelectors').addEventListener('click', async () => {
  config = await window.aiHub.resetSelectors();
  $('selInputs').value = config.selectors.inputs.join('\n');
  $('selResponses').value = config.selectors.responses.join('\n');
  showToast('Standard-Selektoren wiederhergestellt');
});

$('btnZipBackup').addEventListener('click', async () => {
  const res = await window.aiHub.createZipBackup();
  if (res.ok) showToast('ZIP-Backup (inkl. Chat-Archiv) erstellt!');
  else if (!res.canceled) showToast(`Backup-Fehler: ${res.error}`);
});

$('btnExportJson').addEventListener('click', async () => {
  const res = await window.aiHub.exportJson();
  if (res.ok) showToast('Config & Prompts exportiert');
});

$('btnImportJson').addEventListener('click', async () => {
  const res = await window.aiHub.importJson();
  if (res.ok) {
    config = res.config;
    $('scratchpad').value = config.scratchpad || '';
    updateNotesMeta();
    syncProvidersUI();
    renderPrompts();
    openSettingsModal();
    showToast('Backup importiert');
  } else if (!res.canceled) {
    showToast(`Import-Fehler: ${res.error}`);
  }
});

$('btnSessionBat').addEventListener('click', async () => {
  const res = await window.aiHub.writeSessionBat();
  if (res.ok) showToast('FULL-BACKUP-MIT-LOGINS.bat erstellt');
});

$('btnOpenDataDir').addEventListener('click', () => window.aiHub.openDataDir());

// ================= TABS & SHORTCUTS =================
function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'archive') refreshArchiveList();
    });
  });
}

function setupShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F12') {
      e.preventDefault();
      $('btnDevTools').click();
      return;
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey) {
      if (e.key >= '1' && e.key <= '9') {
        const p = getEnabledProviders()[Number(e.key) - 1];
        if (p) {
          e.preventDefault();
          primaryId = p.id;
          renderLayout();
        }
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        $('bridgePanel').classList.toggle('hidden');
      }
    } else if (e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      $('toggleSplitBtn').click();
    }
  });
}

boot();
