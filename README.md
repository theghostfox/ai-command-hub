# ⚡ AI Command Hub (Windows)

Bündelt ChatGPT, Claude, Gemini, Grok / Grok (X) sowie eigene Web-KIs in einer lokalen Desktop-App mit 1-Click Handoff, Screenshot-to-AI, durchsuchbarem Chat-Archiv und Auto-Updater.

## Änderungen in v3.0.3
- **Gemini Fehler (1211) behoben:** Entfernt JS-Prototype-Eingriffe (`webview-preload.js`), die Googles Integritätsprüfung (BotGuard) gestört haben, und beschränkt den Firefox-Kompatibilitätsmodus strikt auf das explizite `🔑 Login`-Fenster – Hintergrund-Session-Refreshs (`RotateCookies` / `ListAccounts`) laufen wieder sauber als natives Chrome.
- **Screenshot-to-AI komplett überarbeitet:** Pull-basierte Initialisierung ohne Race Condition, DPI-sicheres Fenster-Positionieren, natives C++-Cropping via `nativeImage.crop`, natives Main-Process-Paste (`webContents.paste()`) sowie neuer `→KI`-Button an jedem Bild im Tab **📁 Dateien**.
- **Alle KIs in der Seitenleiste bearbeitbar:** Voreingestellte und eigene KIs lassen sich jetzt in den Einstellungen aktivieren/deaktivieren (spart RAM bei erhaltenen Logins), umbenennen, farblich anpassen, mit eigener URL versehen und per `↑`/`↓` umsortieren.
