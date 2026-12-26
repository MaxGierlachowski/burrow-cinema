# Burrow Cinema Plugin für Jellyfin

Der Admin trägt Radarr und Sonarr einmal in Jellyfin ein. Danach können alle Benutzer dieses Jellyfin Servers in Burrow Cinema Titel suchen und anfragen, ohne selbst etwas einzurichten. Die API Keys verlassen den Server nicht.

## Installieren

Voraussetzung ist Jellyfin 10.11 oder 12 und ein Admin Konto.

1. In Jellyfin **Dashboard**, **Plugins** öffnen, dort die **Repositories** verwalten und ein neues hinzufügen:
   * Name: `Burrow Cinema`
   * Adresse: `https://maxgierlachowski.github.io/burrow-cinema/jellyfin/manifest.json`
2. In der Plugin Liste **Burrow Cinema** suchen und installieren.
3. Jellyfin neu starten.
4. Unter **Dashboard**, **Plugins**, **Burrow Cinema** die Einstellungen öffnen und für Radarr und Sonarr Adresse und API Key eintragen. Den Key findet man dort jeweils unter **Settings, General, Security**.
5. **Testen und speichern**. Steht dort „Verbunden“ mit einer Version, ist alles fertig.

Die Adresse muss **vom Jellyfin Server aus** erreichbar sein, nicht vom Handy. Läuft alles in Docker im selben Netzwerk, reicht der Containername, zum Beispiel `http://radarr:7878` und `http://sonarr:8989`. `localhost` meint in Docker den Jellyfin Container selbst und passt dann nicht.

Schritt 4 geht auch in Burrow Cinema unter **Einstellungen**, wenn man dort als Jellyfin Admin angemeldet ist.

## Benutzen

Benutzer melden sich wie immer an. Burrow Cinema fragt beim Start, ob das Plugin da ist, und benutzt es automatisch. In den Einstellungen steht dann nur noch, dass Radarr und Sonarr eingerichtet sind. Nach der Installation die App einmal ganz schließen und neu öffnen.

### Umstieg von eigenen Keys

1. Burrow Cinema auf allen Geräten aktualisieren. Ältere Versionen kennen das Plugin nicht und verlieren die Verbindung, sobald ein aktualisiertes Gerät die alten Keys aus dem Profil entfernt.
2. Plugin einrichten. Beim nächsten Start löscht die App die alten Keys aus dem Jellyfin Profil und vom Gerät, für jeden Dienst, den das Plugin übernimmt.
3. Haben alle Benutzer die App einmal geöffnet, die API Keys in Radarr und Sonarr neu erzeugen und die neuen im Plugin eintragen. Die alten lagen auf den Geräten.

## Wer was darf

| Aktion | Wer |
|---|---|
| Suchen, anfragen, Profil ändern, Version wählen, Status ansehen, Download abbrechen | alle angemeldeten Benutzer |
| Eine eigene Anfrage gleich wieder zurücknehmen (Titel ohne Dateien, vor weniger als einem Tag hinzugefügt) | alle angemeldeten Benutzer |
| Dateien und Titel löschen | wer in Jellyfin Medien **aus allen Bibliotheken** löschen darf |
| Adresse und Keys eintragen oder trennen | Jellyfin Admins |

Das Recht zum Löschen steht in Jellyfin unter **Dashboard**, **Benutzer** beim jeweiligen Konto. Ein Recht nur für einzelne Bibliotheken zählt nicht, weil Radarr und Sonarr die Bibliotheken von Jellyfin nicht kennen. Änderungen gelten sofort, die App zeigt den Knopf „Dateien“ nach dem nächsten Start an.

Radarr und Sonarr wissen nicht, welcher Benutzer etwas angefragt hat. Einen laufenden Download oder eine frische Anfrage kann deshalb auch ein anderer Benutzer abbrechen.

## Wie es funktioniert

```
Burrow Cinema  ──Jellyfin Anmeldung──▶  Jellyfin mit Plugin  ──API Key──▶  Radarr, Sonarr
```

* Die App ruft `/BurrowCinema/Arr/radarr/api/…` auf dem Jellyfin Server auf, mit der normalen Anmeldung des Benutzers. Das Plugin setzt den API Key ein und leitet weiter. Jede Jellyfin Instanz ist für sich eingerichtet, ein eigener Server von Burrow Cinema ist nicht nötig.
* Die Keys liegen in der Plugin Konfiguration auf dem Jellyfin Server. Jellyfin zeigt sie nur Admins, das Plugin selbst gibt sie nie heraus.
* Durchgelassen werden nur Aufrufe, die Burrow Cinema braucht (`src/ArrRules.cs`). Die Einstellungen von Radarr und Sonarr, in denen auch der API Key steht, bleiben gesperrt.
* Beim Ändern eines Titels übernimmt das Plugin nur Profil, Tags, Überwachung und Staffeln, nicht den Speicherort. Download Adressen der Indexer werden aus den Antworten entfernt, weil darin Keys stehen können.
* Der Burrow Cinema Server benutzt für Claude (MCP) denselben Weg.

## Wenn etwas nicht klappt

| Meldung | Ursache |
|---|---|
| `Not reachable from the Jellyfin server` | Adresse stimmt nicht oder Jellyfin erreicht sie nicht, siehe Docker Hinweis oben |
| `The API key is not valid` | Key in Radarr oder Sonarr neu kopieren |
| `This is the address of another app` | Adressen von Radarr und Sonarr vertauscht |
| Suche nach Versionen bricht nach etwa einer Minute ab | Der Reverse Proxy vor Jellyfin wartet zu kurz, sein Zeitlimit auf 3 Minuten erhöhen |
| Plugin nach einem großen Jellyfin Update deaktiviert | Im Plugin Katalog die neue Version installieren und Jellyfin neu starten |

## Entwickeln

* Bauen: `dotnet build src -c Release` (.NET SDK 10, baut für Jellyfin 10.11 und 12)
* Testen: `node test.mjs 12.4` und `node test.mjs 10.11.11`, startet ein echtes Jellyfin in Docker
* Veröffentlichen: `<Release>` in `src/Jellyfin.Plugin.BurrowCinema.csproj` erhöhen und auf `main` pushen. `deploy.yml` baut mit `pack.sh` Zips und Manifest auf die Website. Ohne neue Nummer bietet Jellyfin kein Update an.

Das Plugin steht unter der [GPLv3](LICENSE), wie es Jellyfin für Plugins verlangt.
