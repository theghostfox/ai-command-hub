# ⚡ AI Command Hub (Windows)

Bündelt ChatGPT, Claude, Gemini, Grok / Grok (X) sowie eigene Web-KIs in einer lokalen Desktop-App mit 1-Click Handoff, Screenshot-to-AI, durchsuchbarem Chat-Archiv und Auto-Updater.

## Änderungen in v3.0.4 (Gemini-1211-Tiefenfix)
- **Kein Header-Eingriff im Normalbetrieb + Storage-Access erlaubt:** Erlaubt `storage-access` & `top-level-storage-access` (für Google-Subdomains/WAA) und lässt alle HTTP-Header außerhalb des temporären Login-Fensters zu 100 % unverändert.
- **Vertrauenswürdige Eingaben (`isTrusted: true`):** Multi-Send, Handoff und Prompt-Vorlagen nutzen jetzt natives Chromium `insertText` und echte OS-Mausklicks/Tastendrücke (`sendInputEvent`) statt synthetischem `btn.click()`, damit BotGuard/Integritätsprüfungen nicht anschlagen.
- **Cache/SW-Leerung (`🧹`) & Einzel-Session-Reset (`🔄`):** Bereinigt hängen gebliebene Service Worker, IndexedDB & BotGuard-Tokens aus früheren Versionen gezielt für eine KI, ohne andere Logins zu verlieren.
- **Pop-out-Fenster (`🪟`) & DevTools (`🛠️` / `F12`):** Öffnet jede KI bei Bedarf in einem echten Top-Level-`BrowserWindow` (umgeht `<webview>`-GuestView-Einschränkungen) mit derselben Session.
