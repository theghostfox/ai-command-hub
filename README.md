# ⚡ AI Command Hub (Windows)

Bündelt ChatGPT, Claude, Gemini, Grok / Grok (X) sowie eigene Web-KIs in einer lokalen Desktop-App mit 1-Click Handoff, Screenshot-to-AI, durchsuchbarem Chat-Archiv und Auto-Updater.

## Änderungen in v3.0.2
- **Kein Hängenbleiben mehr bei Redirects & OAuth-Popups:** In-App-Popups für alle KI-, Google-, OpenAI-, Anthropic-, X- und Captcha-Domains teilen jetzt sauber dieselbe Session statt extern abgebrochen zu werden; kein `setUserAgent`-Wechsel mehr mitten in laufenden Navigationen.
- **Google-Login & „Profilbild einstellen“-Fix:** `🔑 Login` leitet direkt über `ServiceLogin?continue=https://gemini.google.com/app` weiter und überspringt Google-Zwischenseiten (`gds.google.com`) automatisch.
- **Kein Windows-USB-Sicherheitsschlüssel-Popup:** Deaktiviert standardmäßig den bei unsignierten Electron-Apps fehlerhaften WebAuthn-Passkey-Prompt (in den Einstellungen umschaltbar), sodass Google direkt Passwort/2FA nutzt.
- **Browser-Komfort:** Neue **URL-Leiste**, **Vorwärts (`→`)**- und **Home (`🏠`)**-Buttons in der Topbar sowie konsistentes `webview-preload.js`.
