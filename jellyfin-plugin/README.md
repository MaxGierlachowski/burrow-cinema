# Burrow Cinema Plugin für Jellyfin

Das Plugin macht Jellyfin zum Server von Burrow Cinema. Ein eigener Server daneben ist nicht mehr nötig.

* **Radarr, Sonarr und TMDB:** Der Admin trägt sie einmal in Jellyfin ein. Danach können alle Benutzer dieses Jellyfin Servers entdecken, suchen und anfragen, ohne selbst etwas einzurichten. Die Zugänge verlassen den Server nicht.
* **Auslosungen, geteilte Ordner und Swipe Antworten** liegen auf dem Jellyfin Server.
* **Claude** lässt sich direkt mit Jellyfin verbinden (MCP).

## Installieren

Voraussetzung ist Jellyfin 10.11 oder 12 und ein Admin Konto.

1. In Jellyfin **Dashboard**, **Plugins** öffnen, dort die **Repositories** verwalten und ein neues hinzufügen:
   * Name: `Burrow Cinema`
   * Adresse: `https://maxgierlachowski.github.io/burrow-cinema/jellyfin/manifest.json`
2. In der Plugin Liste **Burrow Cinema** suchen und installieren.
3. Jellyfin neu starten.
4. Unter **Dashboard**, **Plugins**, **Burrow Cinema** die Einstellungen öffnen und Radarr, Sonarr und TMDB eintragen, jeweils mit **Testen und speichern**:
   * Radarr und Sonarr: Adresse und API Key. Den Key findet man dort unter **Settings, General, Security**.
   * TMDB, für die Seite Entdecken: API Key oder API Lesezugriffstoken. Beides gibt es kostenlos auf [themoviedb.org](https://www.themoviedb.org/settings/api) in den Einstellungen des Kontos unter **API**.
5. Steht überall „Verbunden“, ist alles fertig. Was fehlt, blendet die App einfach aus.

Die Adresse von Radarr und Sonarr muss **vom Jellyfin Server aus** erreichbar sein, nicht vom Handy. Läuft alles in Docker im selben Netzwerk, reicht der Containername, zum Beispiel `http://radarr:7878` und `http://sonarr:8989`. `localhost` meint in Docker den Jellyfin Container selbst und passt dann nicht.

Eintragen geht nur hier in Jellyfin. In Burrow Cinema gibt es dafür keine Felder mehr, auch nicht für Admins.

### Aktualisieren

Jellyfin installiert neue Versionen selbst, wenn das für Plugins eingeschaltet ist, sonst unter **Dashboard**, **Plugins**. Danach Jellyfin neu starten. Auslosungen und geteilte Ordner brauchen mindestens Version 1.1.

## Benutzen

Benutzer melden sich wie immer an. Burrow Cinema fragt beim Start, ob das Plugin da ist, und benutzt es automatisch. Nach der Installation die App einmal ganz schließen und neu öffnen.

### Umstieg vom alten Burrow Cinema Server

Früher lagen Auslosungen, geteilte Ordner, Swipe Antworten und die Claude Anbindung auf einem eigenen Server.

1. Den alten Server auf den neuesten Stand bringen und weiterlaufen lassen.
2. Plugin aktualisieren, Jellyfin neu starten und in den Plugin Einstellungen unter **Daten vom alten Burrow Cinema Server** dessen Adresse eintragen und **Übernehmen** drücken. Am besten sofort, denn bis dahin fehlen in der neuen App die alten Auslosungen und die Titel geteilter Ordner. Was schon im Plugin liegt, bleibt unverändert, ein zweites Mal schadet also nicht.
3. Burrow Cinema auf allen Geräten aktualisieren. Ältere Versionen schreiben noch auf den alten Server. Kam dort später noch etwas dazu, einfach noch einmal übernehmen.
4. In Claude den alten Connector entfernen und den neuen hinzufügen, siehe unten.

### Umstieg von eigenen Keys

1. Burrow Cinema auf allen Geräten aktualisieren. Ältere Versionen kennen das Plugin nicht und verlieren die Verbindung, sobald ein aktualisiertes Gerät die alten Keys aus dem Profil entfernt.
2. Plugin einrichten. Beim nächsten Start löscht die App die alten Keys aus dem Jellyfin Profil und vom Gerät, für jeden Dienst, den das Plugin übernimmt.
3. Haben alle Benutzer die App einmal geöffnet, die API Keys in Radarr und Sonarr neu erzeugen und die neuen im Plugin eintragen. Die alten lagen auf den Geräten.

## Claude verbinden

In Claude unter **Einstellungen**, **Connectors** einen eigenen Connector mit der Adresse `https://<jellyfin-adresse>/BurrowCinema/mcp` hinzufügen. Sie steht auch in den Plugin Einstellungen und in Burrow Cinema unter **Einstellungen**. Claude öffnet eine Anmeldeseite, dort meldet sich jeder mit seinem Jellyfin Konto an.

* Jellyfin muss dafür **aus dem Internet über https** erreichbar sein. Der Reverse Proxy muss `X-Forwarded-Proto` und den Host weitergeben, wie es die Anleitung von Jellyfin zeigt.
* Claude handelt mit den Rechten dieses Benutzers. Ein Zugriff gilt eine Stunde und wird bis zu 90 Tage erneuert.
* Die Verbindung steht in Jellyfin unter **Geräte** als *Burrow Cinema MCP* und lässt sich dort trennen.

## Wer was darf

| Aktion | Wer |
|---|---|
| Suchen, anfragen, Profil ändern, Version wählen, Status ansehen, Download abbrechen | alle angemeldeten Benutzer |
| Eine eigene Anfrage gleich wieder zurücknehmen (Titel ohne Dateien, vor weniger als einem Tag hinzugefügt) | alle angemeldeten Benutzer |
| Dateien und Titel löschen | wer in Jellyfin Medien **aus allen Bibliotheken** löschen darf |
| Auslosung sehen und abstimmen | wer eingeladen ist, fremde Stimmen erst nach dem Ende |
| Auslosung beenden oder löschen | wer sie angelegt hat |
| Geteilten Ordner sehen und Titel ändern | alle Mitglieder des Ordners |
| Swipe Antworten und Geschmack sehen und ändern | nur der Benutzer selbst |
| Zugänge eintragen oder trennen, alte Daten übernehmen | Jellyfin Admins |

Das Recht zum Löschen steht in Jellyfin unter **Dashboard**, **Benutzer** beim jeweiligen Konto. Ein Recht nur für einzelne Bibliotheken zählt nicht, weil Radarr und Sonarr die Bibliotheken von Jellyfin nicht kennen. Änderungen gelten sofort, die App zeigt den Knopf „Dateien“ nach dem nächsten Start an.

Radarr und Sonarr wissen nicht, welcher Benutzer etwas angefragt hat. Einen laufenden Download oder eine frische Anfrage kann deshalb auch ein anderer Benutzer abbrechen.

## Wie es funktioniert

```
Burrow Cinema  ──Jellyfin Anmeldung──▶  Jellyfin mit Plugin  ──API Key──▶  Radarr, Sonarr, TMDB
```

* Die App ruft `/BurrowCinema/Arr/radarr/api/…` auf dem Jellyfin Server auf, mit der normalen Anmeldung des Benutzers. Das Plugin setzt den API Key ein und leitet weiter. Jede Jellyfin Instanz ist für sich eingerichtet, ein eigener Server von Burrow Cinema ist nicht nötig.
* Die Keys liegen in der Plugin Konfiguration auf dem Jellyfin Server. Jellyfin zeigt sie nur Admins, das Plugin selbst gibt sie nie heraus.
* Durchgelassen werden nur Aufrufe, die Burrow Cinema braucht (`src/Arr/ArrRules.cs`, `src/Tmdb/TmdbController.cs`). Die Einstellungen von Radarr und Sonarr, in denen auch der API Key steht, bleiben gesperrt.
* Beim Ändern eines Titels übernimmt das Plugin nur Profil, Tags, Überwachung und Staffeln, nicht den Speicherort. Download Adressen der Indexer werden aus den Antworten entfernt, weil darin Keys stehen können.
* Antworten von TMDB merkt sich das Plugin sechs Stunden.
* Auslosungen, geteilte Ordner, Swipe Antworten und die Claude Verbindungen liegen in `burrowcinema.db` im Datenordner von Jellyfin. Die Datei gehört ins Backup. Darin steht für jede Claude Verbindung auch ein Jellyfin Token, also wie die Datenbank von Jellyfin selbst behandeln. Ordner, die niemand teilt, stehen weiter im Jellyfin Profil.
* Nur Support Chat und selbst abgeschickte Absturzprotokolle gehen an den Entwickler, nicht über das Plugin.

## Wenn etwas nicht klappt

| Meldung | Ursache |
|---|---|
| `Vom Jellyfin Server aus nicht erreichbar` | Adresse stimmt nicht oder Jellyfin erreicht sie nicht, siehe Docker Hinweis oben |
| `Der API Key ist ungültig` | Key in Radarr oder Sonarr neu kopieren |
| `Unter dieser Adresse läuft eine andere App` | Adressen von Radarr und Sonarr vertauscht |
| `Der TMDB Token ist ungültig` | Key oder Token auf themoviedb.org neu kopieren |
| `Der alte Server ist von Jellyfin aus nicht erreichbar` | Adresse aus Sicht des Jellyfin Servers eintragen, siehe Docker Hinweis oben |
| `Der alte Server antwortet mit 404` | Der alte Server ist noch nicht aktualisiert |
| Claude findet die Anmeldung nicht | Jellyfin ist nicht über https aus dem Internet erreichbar, oder der Proxy gibt `X-Forwarded-Proto` nicht weiter |
| Suche nach Versionen bricht nach etwa einer Minute ab | Der Reverse Proxy vor Jellyfin wartet zu kurz, sein Zeitlimit auf 3 Minuten erhöhen |
| Plugin nach einem großen Jellyfin Update deaktiviert | Im Plugin Katalog die neue Version installieren und Jellyfin neu starten |

## Entwickeln

* Bauen: `dotnet build src -c Release` (.NET SDK 10, baut für Jellyfin 10.11 und 12)
* Testen: `node test.mjs 12.4` und `node test.mjs 10.11.11`, startet ein echtes Jellyfin in Docker
* Veröffentlichen: `<Release>` in `src/Jellyfin.Plugin.BurrowCinema.csproj` erhöhen und auf `main` pushen. `deploy.yml` baut mit `pack.sh` Zips und Manifest auf die Website. Ohne neue Nummer bietet Jellyfin kein Update an.

Das Plugin steht unter der [GPLv3](LICENSE), wie es Jellyfin für Plugins verlangt.
