# ⚡ AI Command Hub (Windows)

Bündelt deine laufenden KI-Web-Abos (**ChatGPT, Claude, Gemini, Grok / Grok auf X** sowie eigene Web-KIs/lokale LLMs) in einer schnellen Desktop-App mit nahtlosem Kontext-Wechsel.

## Features
- **Multi-KI & Split-View:** Alle KIs bleiben dauerhaft im Hintergrund eingeloggt und aktiv (Rechtsklick in der Sidebar = 2. Spalte).
- **1-Click Handoff & Second Opinion:** Fordert per Klick eine kompakte Übergabe-Zusammenfassung an und schiebt sie direkt in die Ziel-KI (inkl. Synthese aus 2 Antworten).
- **📸 Screenshot-to-AI (`Strg+Shift+S`):** Bildschirmbereich ausschneiden, automatisch als `.png` ablegen und direkt ins Eingabefeld der aktiven KI einfügen.
- **📚 Cross-AI Chat-Archiv:** Komplette Chat-Verläufe lokal als Markdown speichern, über alle KIs im Volltext durchsuchen und später per Klick wieder in eine KI übergeben.
- **📁 Datei-Bridge & Code-Extraktor:** Antworten/Code-Blöcke mit 1 Klick als Datei speichern und per echtem Drag-&-Drop in die nächste KI hochladen.
- **⚡ Prompt-Bibliothek, Scratchpad & PII-Filter:** Wiederverwendbare Vorlagen (`{{selection}}`, `{{clipboard}}`), Notizblock mit Token-Schätzer und 1-Klick-Anonymisierung von E-Mails/IBANs/API-Keys.
- **🚀 Auto-Updater ohne Datenverlust:** Alle Daten, Logins, Prompts und das Chat-Archiv liegen getrennt vom Programmcode in `%APPDATA%\AI-Command-Hub-Data`.

## Installation (.exe über GitHub Releases)
1. Öffne rechts unter **Releases** die neueste Version und lade **`AI Command Hub Setup x.x.x.exe`** herunter.
2. Einmalig installieren – künftige Updates meldet die App automatisch oben im blauen Banner.

## Eigene Updates veröffentlichen
Starte einfach **`START-UND-SETUP.bat`** im Projektordner (Menüpunkt 3 für den Erst-Upload, Menüpunkt 4 für spätere Updates) – GitHub Actions baut die `.exe` + `latest.yml` vollautomatisch.
