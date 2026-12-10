# ⚡ AI Command Hub

Ein lokaler Windows-Desktop-Client (Electron), der deine laufenden **KI-Web-Abos** (**ChatGPT, Claude, Gemini, Grok / Grok auf X** sowie eigene Web-KIs oder lokale LLMs) in einer Oberfläche bündelt – ohne zusätzliche API-Kosten und mit direkten Werkzeugen für den Wechsel zwischen mehreren Modellen.

> **Lokal & datensparsam:** Es gibt kein eigenes Backend und keine Telemetrie. Alle Logins, Prompts, Notizen, Dateien und archivierten Chats bleiben ausschließlich lokal auf deinem PC unter `%APPDATA%\AI-Command-Hub-Data`.

---

## ✨ Features

### Multi-KI & Vergleich
* **Alle Abos parallel & persistent:** ChatGPT, Claude, Gemini und Grok laufen in isolierten Sessions. Beim Tab-Wechsel wird nichts neu geladen – laufende Antworten streamen im Hintergrund weiter.
* **Split-View:** Zwei KIs direkt nebeneinander nutzen (Rechtsklick auf eine KI in der linken Leiste öffnet sie als zweite Spalte).
* **Multi-Send (Broadcast):** Einen Prompt einmal tippen (`Strg+Enter`) und gleichzeitig an 2–4 angehakte KIs senden (öffnet bei 2 Zielen optional automatisch den Split-View).
* **Flexible Seitenleiste:** Voreingestellte KIs lassen sich in den Einstellungen deaktivieren (spart RAM bei erhaltenen Logins), umbenennen, farblich anpassen, umsortieren oder um eigene URLs (z. B. Perplexity, DeepSeek, NotebookLM, lokales Ollama/OpenWebUI) ergänzen.

### ⚖️ Automatisierter Cross-Check (Delta-Ansicht)
* Überprüft eine Antwort von **Modell A** per Klick durch ein wählbares **Modell B** in drei Modi:
  * **Faktencheck** (falsche Zahlen, veraltete Infos, unbelegte Behauptungen)
  * **Code-Review** (Bugs, Race Conditions, Security, Edge-Cases, fehlende Imports)
  * **Logik & Blindspots** (Widersprüche, versteckte Annahmen, fehlende Gegenargumente)
* **Reines Delta-UI:** Links wird Antwort A mit farbig hervorgehobenen Problemstellen angezeigt, rechts ausschließlich die nach Schweregrad (`critical`, `warning`, `note`) sortierten Befunde – ohne Lob oder Wiederholungen (oder `NO_SIGNIFICANT_DIFF`, wenn nichts zu beanstanden ist).
* **1-Klick-Export:** Erzeugt direkt eine korrigierte Zusammenfassung inklusive Delta-Liste für die Zwischenablage.

### 🔄 Handoff, Dateien & Screenshots
* **1-Click Handoff & Synthese:** Fordert eine strukturierte Übergabe-Zusammenfassung an, reicht sie sauber formatiert an die Ziel-KI weiter oder kombiniert zwei Antworten aus dem Split-View zu einer Gesamtlösung.
* **📸 Screenshot-to-AI (`Strg+Shift+S`):** Bildschirmbereich per Overlay ausschneiden – der Ausschnitt wird automatisch als `.png` in der Bridge-Ablage gesichert und direkt ins Eingabefeld der aktiven KI eingefügt.
* **📁 Text ↔ Datei-Bridge & Code-Extraktor:** Liest Code-Blöcke mit passender Dateiendung aus der letzten Antwort aus, speichert Antworten oder die Zwischenablage als Datei und erlaubt echtes Drag-&-Drop aus der Seitenleiste direkt in den Datei-Upload der nächsten KI.
* **📚 Lokales Chat-Archiv:** Speichert komplette Gesprächsverläufe als lokale Markdown-Dateien, durchsucht sie im Volltext über alle Anbieter hinweg und übergibt alte Chats per Klick wieder als Kontext oder in den Cross-Check.
* **⚡ Prompt-Bibliothek, Scratchpad & PII-Filter:** Wiederverwendbare Vorlagen mit `{{selection}}`- und `{{clipboard}}`-Platzhaltern, persistenter Notizblock mit grober Token-Schätzung sowie 1-Klick-Bereinigung sensibler Muster (E-Mails, IBANs, Telefonnummern, API-Keys, Zero-Width-Zeichen).

### 🛡️ Updates, Backups & Browser-Werkzeuge
* **Update-sichere Datentrennung & Auto-Updater:** Programmcode und Nutzerdaten sind getrennt. Neue GitHub-Releases lassen sich direkt über das In-App-Update-Banner installieren; vor dem Neustart wird automatisch ein Backup der Konfiguration angelegt.
* **3-stufiges Backup:** Automatische rotierende `config.json`-Backups, JSON-Export/Import, Full-ZIP-Backup (inkl. Bridge-Dateien & Chat-Archiv) sowie ein generierbares Windows-Skript für ein Komplett-Backup inklusive eingeloggter Sessions.
* **Self-Healing Selektoren & Session-Tools:** Falls ein KI-Anbieter sein Web-Layout ändert, lassen sich CSS-Selektoren live in den Einstellungen anpassen. Zusätzlich gibt es pro KI ein separates Login-Fenster (`🔑`), ein echtes Pop-out-Fenster (`🪟`), gezieltes Cache-/Service-Worker-Leeren (`🧹`) und DevTools (`F12`).

---

## 📥 Installation (Windows)

1. Öffne unter [**Releases**](../../releases) die aktuellste Version und lade **`AI-Command-Hub-Setup-x.x.x.exe`** herunter.
2. Führe den Installer aus.
   * *Hinweis zu Windows SmartScreen:* Da das Projekt als privates Open-Source-Tool ohne kostenpflichtiges Code-Signing-Zertifikat gebaut wird, zeigt Windows beim ersten Start in der Regel eine Warnung an → **Weitere Informationen → Trotzdem ausführen**.
3. Einmalig in den gewünschten KI-Tabs anmelden – die Sessions bleiben dauerhaft lokal gespeichert.

*(Alternativ zum Selbstbauen aus dem Quellcode: [Node.js](https://nodejs.org) installieren, Repo klonen und `npm install && npm start` bzw. `npm run build:win` ausführen.)*

---

## ⌨️ Tastenkürzel

| Shortcut | Funktion |
| --- | --- |
| `Alt + Space` *(anpassbar)* | App aus jedem Programm ein-/ausblenden (Tray-Modus) |
| `Strg + Shift + S` *(anpassbar)* | Screenshot-to-AI Overlay starten |
| `Strg + Shift + Alt + V` | Zwischenablage direkt in aktive KI einfügen |
| `Strg + 1` bis `Strg + 9` | Zwischen den aktivierten KIs wechseln |
| `Strg + B` | Rechte Bridge-Seitenleiste ein-/ausblenden |
| `Alt + S` | Split-View ein-/ausschalten |
| `Strg + Enter` *(Broadcast-Leiste)* | Multi-Prompt an ausgewählte KIs senden |
| `F12` | DevTools für die aktive KI öffnen |

---

## ⚠️ Hinweise zur Nutzung

* **Web-Oberflächen ändern sich:** Funktionen wie automatische Antwort-Extraktion, Cross-Check oder Multi-Send greifen auf das DOM der jeweiligen Web-Apps zu. Falls ein Anbieter sein UI umbaut, markiere einfach den gewünschten Text manuell (Markierungen haben immer Vorrang) oder passe die Selektoren unter **⚙️ KIs, Update & Backup** an.
* **Google-Login / VPN:** Sollte Google bei der Erstanmeldung in Gemini blockieren, nutze den **`🔑`**-Button in der Topbar. Bei hängenden Sessions hilft meist **`🧹`** (leert Cache & Service Worker ohne Logout) oder **`🪟`** (öffnet die KI in einem regulären Top-Level-Fenster).
* **Keine offizielle App:** Dieses Projekt steht in keiner Verbindung zu OpenAI, Anthropic, Google oder xAI; es kapselt lediglich deren reguläre Web-Oberflächen in eigenen lokalen Browser-Sessions.
