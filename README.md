# ⚡ AI Command Hub (Windows)

Bündelt ChatGPT, Claude, Gemini, Grok / Grok (X) sowie eigene Web-KIs in einer lokalen Desktop-App mit 1-Click Handoff, Screenshot-to-AI, durchsuchbarem Chat-Archiv und Auto-Updater.

## Änderungen in v3.0.1
- **Google-Login-Fix:** Entfernt Electron-verratende `Sec-CH-UA`-Header, nutzt auf Google-Auth-Domains automatisch einen kompatiblen Firefox-User-Agent und bietet zusätzlich den **🔑 Login**-Button in der Topbar für ein separates Login-Fenster derselben Session.
- **Stabiler GitHub-Release-Workflow:** Verhindert doppelte Release-Anlagen und lädt `.exe`, `.blockmap` und `latest.yml` zuverlässig hoch.
