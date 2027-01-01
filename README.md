# Burrow Cinema

Ein schlanker, mobil optimierter Web Client für Jellyfin. Anmelden mit dem eigenen Jellyfin Account, Filme und Serien durchstöbern, Details ansehen, Titel in Ordner sortieren, fehlende Titel über Radarr und Sonarr anfragen und gemeinsam per Swipe auslosen, was geschaut wird.

## Funktionen
* Login direkt gegen die Jellyfin API
* Bibliothek mit Filmen und Serien, Sortierung, Rating und endlosem Scrollen
* Suche über Jellyfin, Radarr und Sonarr gleichzeitig
* Detailseiten mit Backdrop, Infos, Staffeln und Besetzung
* Ordner für eigene Sammlungen, auch mit Titeln, die noch fehlen. Sie liegen im Jellyfin Profil und sind auf allen Geräten gleich
* Entdecken und Swipen: neue Titel von TMDB, auf Wunsch mit Vorschlägen einer eigenen KI
* Fehlende Filme und Serien direkt in Radarr bzw. Sonarr anfragen, mit Auswahl aus allen Qualitätsprofilen
* Auslosung: gemeinsam mit anderen Jellyfin Benutzern durch Filme und Serien swipen und sehen, worauf alle Lust haben. Der Knopf dafür sitzt in Entdecken und zeigt offene Einladungen
* Hörbücher: eigener Tab mit Weiterhören, Bibliothek aus Audiobookshelf und Anfragen über Shelfarr (mit Sprache und Wahl des Releases). Player mit Kapiteln, Tempo, Schlaf Timer, Mini Player, Sperrbildschirm und Fortschritt, der mit Audiobookshelf abgeglichen wird, auch nach einer Zeit ohne Netz
* Lässt sich auf dem Handy zum Home Bildschirm hinzufügen

## Einrichten: das Plugin für Jellyfin
Alles, was mehrere Benutzer teilen, liegt im [Burrow Cinema Plugin für Jellyfin](jellyfin-plugin/README.md): Radarr, Sonarr und TMDB für alle Benutzer, Hörbücher über Shelfarr und Audiobookshelf, Auslosungen, geteilte Ordner, Swipe Antworten und die Anbindung an Claude. Der Admin installiert es einmal, die Benutzer melden sich nur an. Einen eigenen Server braucht es dafür nicht.

Ohne Plugin ist Burrow Cinema ein normaler Jellyfin Client mit Bibliothek, Suche, Wiedergabe, Bewertungen und eigenen Ordnern.

## Claude verbinden (MCP)
Mit dem Plugin bietet Jellyfin unter **`/BurrowCinema/mcp`** einen MCP Server (Streamable HTTP) an. Einrichtung in der [Anleitung des Plugins](jellyfin-plugin/README.md#claude-verbinden).

Danach kann Claude im Namen dieses Benutzers:
* die Bibliothek durchsuchen und nach Genre stöbern
* Details zu Titeln und Staffeln abrufen, ebenso Weiterschauen, nächste Folgen und Neuzugänge
* Filme und Staffeln bewerten und die eigenen Bewertungen lesen, zum Beispiel für Empfehlungen
* als gesehen markieren
* Ordner lesen und Titel hinzufügen
* den Radarr/Sonarr Download Status abfragen
* Titel suchen und anfragen
* Auslosungen anlegen (aus der Bibliothek, auf Wunsch nur ein Genre oder nur ungesehene Titel, oder aus einem Ordner), Benutzer einladen, Start und Ende festlegen
* Auslosungen vorzeitig starten, beenden oder löschen, wenn man sie angelegt hat
* Auslosungen auswerten (Gewinner, Matches, Rangliste) und eine Statistik über alle Auslosungen abrufen

Alles geschieht mit den Rechten des angemeldeten Jellyfin Benutzers. Für Auslosungen gelten dieselben Regeln wie in der App: Man sieht nur die, an denen man teilnimmt, und die Stimmen bleiben verborgen, bis eine Auslosung vorbei ist.

Technisch: OAuth 2.1 mit Discovery, dynamischer Client Registrierung, PKCE (S256), Access Tokens für eine Stunde und rotierenden Refresh Tokens für 90 Tage.

## Web App
Die Web App läuft unter `https://maxgierlachowski.github.io/burrow-cinema/` (Workflow `deploy.yml`, Pages Source „GitHub Actions“) oder im eigenen Container, siehe unten. Weil sie per HTTPS läuft, blockiert der Browser Aufrufe an `http://` Adressen. Jellyfin muss deshalb per **HTTPS** erreichbar sein, zum Beispiel über einen Reverse Proxy. Radarr und Sonarr spricht nur das Plugin an.

## Eigener Container (optional)
Das `Dockerfile` im Hauptordner baut ein Image mit der Web App und dem Node Server aus `server/`. Der Server nimmt den Support Chat und selbst abgeschickte Absturzprotokolle an. Dazu beantwortet er noch die Aufrufe älterer App Versionen (Auslosungen, geteilte Ordner, MCP), bis alle Daten im Plugin liegen. Für neue Installationen wird er nicht gebraucht.

| Variable | Pflicht | Beispiel | Zweck |
|---|---|---|---|
| `JELLYFIN_URL` | ja | `http://jellyfin:8096` | Wie der Container Jellyfin erreicht. Darf eine interne Adresse sein |
| `ALLOWED_ORIGIN` | nein | `https://maxgierlachowski.github.io` | Nur nötig, wenn zusätzlich die GitHub Pages Version diesen Server nutzt |
| `PUBLIC_URL` | nein | `https://kino.example.com` | Nur ältere Claude Verbindungen: öffentliche Adresse des Containers. Ohne sie wird sie aus den Proxy Headern abgeleitet |
| `TMDB_API_KEY` | nein | | Nur ältere App Versionen: TMDB Key für Entdecken |
| `JELLYFIN_PUBLIC_URL` | nein | `https://jellyfin.example.com` | Nur ältere Claude Verbindungen: wie Geräte Jellyfin erreichen, für Poster in Ordnern |

Speicher (Volume) unter **`/data`** einhängen, dort liegt die alte SQLite Datenbank. Der Container hört auf Port `8787` und meldet sich über `/api/health` als gesund. Mit Docker Compose:

```bash
cp .env.example .env        # JELLYFIN_URL eintragen
docker compose up -d --build
```

Bei jedem Push auf `main` wird das Image unter `ghcr.io/maxgierlachowski/burrow-cinema:latest` veröffentlicht (für amd64 und arm64).

## Android App
Im Ordner `app/` liegt eine native App (Expo), die genauso aussieht und funktioniert wie die Web App und dieselbe Logik aus `shared/` nutzt. Dazu kommen native Extras: Haptik, Hörbücher im Hintergrund und auf dem Sperrbildschirm, Benachrichtigungen zu Auslosungen, Hintergrundprüfung auf neue Einladungen, Offline Cache und HTTP Zugriff im Heimnetz.

Das APK zum Installieren liegt bei den [Releases](https://github.com/MaxGierlachowski/burrow-cinema/releases). Der Workflow `android.yml` baut es bei jeder Änderung an `app/` oder `shared/` und veröffentlicht es bei jedem Tag wie `001` als Release. Details in [app/README.md](app/README.md) und [docs/expo-plan.md](docs/expo-plan.md).

## Wo welche Daten liegen
| Daten | Ort |
|---|---|
| Eigene Ordner, Einstellungen, KI Zugang | Im Jellyfin Profil des Benutzers, plus Zwischenspeicher auf dem Gerät |
| Zugänge für Radarr, Sonarr und TMDB | Plugin Konfiguration auf dem Jellyfin Server, nur für Admins |
| Auslosungen, geteilte Ordner, Swipe Antworten und Geschmack | `burrowcinema.db` im Datenordner von Jellyfin, ohne Plugin bleiben Swipe Antworten auf dem Gerät |
| Claude Verbindungen | Ebenfalls `burrowcinema.db`: registrierte Clients, Tokens nur als SHA 256 Hash, dazu der Jellyfin Token der jeweiligen Anmeldung |
| Hörbücher und Hörfortschritt | In Audiobookshelf, ein Konto je Jellyfin Benutzer. Ohne Netz gehörte Stellen warten auf dem Gerät, bis sie gesendet sind |
| Titel und Autor eines Hörbuch Treffers | Gehen beim Öffnen des Treffers vom Jellyfin Server über Audiobookshelf an Audible und Audnexus, für die bekannten Hörbuchfassungen. Nie vom Gerät direkt, nie in die Statistik |
| Jellyfin Login | Nur auf dem jeweiligen Gerät |

Passwörter speichert das Plugin nicht.

## Entwicklung
```bash
npm install
npm run dev      # App auf http://localhost:5173
npm run build    # statischer Build nach dist/

# Server lokal (Node 24)
cd server && npm install
JELLYFIN_URL=https://jellyfin.example.com ALLOWED_ORIGIN=http://localhost:5173 npm start
```

Technik: Vite, React, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, React Router. App: Expo, Expo Router, Uniwind, FlashList, Reanimated. Plugin: C#, SQLite. Server: Node, Hono, SQLite. Gemeinsame Logik in `shared/`. Planung in [PLAN.md](PLAN.md) und [docs/auslosung-plan.md](docs/auslosung-plan.md).
