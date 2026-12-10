# ⚡ AI Command Hub (Windows)

Bündelt ChatGPT, Claude, Gemini, Grok / Grok (X) sowie eigene Web-KIs in einer lokalen Desktop-App mit automatisiertem Cross-Check-Workflow (Delta-UI), Screenshot-to-AI, durchsuchbarem Chat-Archiv und Auto-Updater.

## Neu in v3.0.5: Automatisierter Cross-Check-Workflow (Delta-Ansicht)
- **⚖️ Cross-Check an jeder Antwort:** Direkt in der Topbar, im Handoff-Tab, auf jeder Karte im Chat-Archiv sowie in der Archiv-Vorschau.
- **3 Prüfmodi:** `Faktencheck`, `Code-Review` und `Logik & Blindspots` mit deterministischem JSON-Schema (`severity`, `original_excerpt`, `issue`, `correction`) bzw. `NO_SIGNIFICANT_DIFF`.
- **Zuverlässiges Streaming-Tracking:** `MutationObserver` + Stop-Button-Erkennung + 2,2-s-Stabilitäts-Timeout im Ziel-Webview, Abbruch-Button (`crosscheck:cancel`), Doppel-Run-Sperre und Fallback-Anzeige bei unstrukturiertem Output.
- **Split-Delta-UI:** Links Antwort A mit farbig hervorgehobenen Textstellen, rechts ausschließlich die gefilterten Befunde nach Schweregrad sortiert inkl. **„Als korrigierte Zusammenfassung kopieren“**.
