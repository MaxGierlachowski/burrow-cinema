# Burrow Cinema Plugin für Jellyfin

Das Plugin macht Jellyfin zum Server von Burrow Cinema. Ein eigener Server daneben ist nicht mehr nötig.

* **Radarr, Sonarr und TMDB:** Der Admin trägt sie einmal in Jellyfin ein. Danach können alle Benutzer dieses Jellyfin Servers entdecken, suchen und anfragen, ohne selbst etwas einzurichten. Die Zugänge verlassen den Server nicht.
* **Auslosungen, geteilte Ordner und Swipe Antworten** liegen auf dem Jellyfin Server.
* **Hörbücher:** Anfragen über [Shelfarr](https://github.com/pedro-revez-silva/shelfarr), Bibliothek und Wiedergabe über [Audiobookshelf](https://www.audiobookshelf.org). Jeder Jellyfin Benutzer hört mit seinem eigenen Fortschritt.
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
5. Für Hörbücher zusätzlich Shelfarr und Audiobookshelf eintragen, siehe [Hörbücher](#hörbücher).
6. Steht überall „Verbunden“, ist alles fertig. Was fehlt, blendet die App einfach aus.

Die Adresse von Radarr und Sonarr muss **vom Jellyfin Server aus** erreichbar sein, nicht vom Handy. Läuft alles in Docker im selben Netzwerk, reicht der Containername, zum Beispiel `http://radarr:7878` und `http://sonarr:8989`. `localhost` meint in Docker den Jellyfin Container selbst und passt dann nicht.

Eintragen geht nur hier in Jellyfin. In Burrow Cinema gibt es dafür keine Felder mehr, auch nicht für Admins.

### Aktualisieren

Jellyfin installiert neue Versionen selbst, wenn das für Plugins eingeschaltet ist, sonst unter **Dashboard**, **Plugins**. Danach Jellyfin neu starten. Auslosungen und geteilte Ordner brauchen mindestens Version 1.1, Hörbücher Version 1.2. Hörbücher löschen, die Markierung fehlender Dateien und die bekannten Hörbuchfassungen kommen mit 1.3; mit älteren Versionen fehlen sie in der App einfach.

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

## Hörbücher

Shelfarr sucht und lädt Hörbücher, Audiobookshelf verwaltet die Bibliothek und merkt sich, wo jemand beim Hören ist. Burrow Cinema spricht mit keinem der beiden direkt, alles läuft über das Plugin.

### Shelfarr einrichten

1. In Shelfarr mit dem Benutzer anmelden, über den die Anfragen laufen sollen, zum Beispiel einem eigenen Benutzer `burrow`.
2. Unter **Profil**, **API Tokens** einen Token mit den Rechten `search:read`, `requests:read` und `requests:write` anlegen und kopieren. Shelfarr zeigt ihn nur einmal.
3. In den Plugin Einstellungen unter **Shelfarr** die Adresse und den Token eintragen und **Testen und speichern**. Der Test prüft auch jedes der drei Rechte.

Im Docker Netzwerk ist die Adresse meist `http://shelfarr:80`. Ein alter, globaler Token aus der Konfiguration von Shelfarr reicht nicht, er gehört zu keinem Benutzer und darf deshalb nichts anfragen.

In Shelfarr stehen alle Anfragen unter diesem einen Benutzer. Wer in Jellyfin angefragt hat, merkt sich das Plugin und schreibt es zusätzlich in die Notiz der Anfrage.

### Audiobookshelf einrichten

1. In Audiobookshelf mit einem **Admin** oder dem Root Konto anmelden.
2. Unter **Einstellungen**, **API Keys** einen neuen Key für dieses Konto anlegen, ohne Ablaufdatum, und kopieren.
3. In den Plugin Einstellungen unter **Audiobookshelf** die Adresse und den Key eintragen und **Testen und speichern**.

Das Plugin braucht den Admin Key nur, um Konten anzulegen und ihnen Keys zu geben. Alles andere, auch das Hören, läuft mit dem Konto des jeweiligen Benutzers.

Gezeigt werden nur Bibliotheken für Bücher und darin nur Bücher mit Audio. Podcasts und reine E Books blendet das Plugin aus.

### Konten in Audiobookshelf

* Beim ersten Hören legt das Plugin für jeden Jellyfin Benutzer ein eigenes Konto an: Typ Benutzer, Zugriff auf alle Bibliotheken, ohne Hochladen, Ändern, Löschen und Herunterladen, mit zufälligem Passwort. Der Key dazu liegt in `burrowcinema.db`.
* Gibt es in Audiobookshelf schon ein Konto mit demselben Namen, nimmt das Plugin es **nicht**, sondern legt eines mit dem Namen `name-burrow` an. Sonst könnte jemand mit einem passend benannten Konto fremden Fortschritt lesen.
* Hat jemand schon ein Konto mit Fortschritt, verknüpft es der Admin in den Plugin Einstellungen unter **Audiobookshelf Konten** mit **Übernehmen**. Das Root Konto lässt sich nicht verknüpfen. Ein Wechsel löscht nichts, das bisherige Konto bleibt in Audiobookshelf erhalten. Nur der Key, den das Plugin dafür hatte, wird abgeschaltet.
* Zurück auf **automatisch** nimmt wieder das Konto, das das Plugin für diesen Benutzer angelegt hatte, mit seinem Fortschritt. Nur wenn es in Audiobookshelf gelöscht wurde, entsteht beim nächsten Hören ein neues.
* Die Konten gehören zur eingetragenen Adresse von Audiobookshelf. Wird eine andere Adresse eingetragen, gilt das als anderer Server: Dort bekommt jeder ein neues Konto. Zurück auf die alte Adresse sind die alten Konten wieder da. Wer nur den Namen des Servers ändert, verliert so die Zuordnung, bis die alte Adresse wieder drin steht.
* Neue Konten sehen keine Bücher, die in Audiobookshelf als **Explicit** markiert sind. Sie fehlen dann einfach in Liste und Suche, ohne Hinweis. Wer sie freigeben will, setzt in Audiobookshelf unter **Einstellungen**, **Benutzer** beim jeweiligen Konto das Recht **Can Access Explicit Content**.
* Wer zusätzlich eine Audiobookshelf App benutzen will, braucht ein Passwort: Das setzt ein Admin in Audiobookshelf unter **Einstellungen**, **Benutzer** beim jeweiligen Konto. Der Fortschritt ist dann in beiden Apps derselbe.
* Wurde ein Key in Audiobookshelf gelöscht, holt das Plugin beim nächsten Aufruf einen neuen. Wurde ein automatisch angelegtes Konto gelöscht, legt es ein neues an. Fehlt ein verknüpftes Konto, meldet die App einen Fehler, bis der Admin neu verknüpft. Ein anderes Konto nimmt das Plugin nie stillschweigend.

### Wiedergabe

* Burrow Cinema spielt die Dateien direkt ab, ohne Umwandlung. Gängige Formate wie MP3, M4B, M4A, AAC, FLAC, Opus und WAV laufen auf allen Geräten. Was ein Gerät nicht abspielen kann, meldet die App, die Datei muss dann in Audiobookshelf umgewandelt werden (beim Buch unter **Bearbeiten**, **Werkzeuge**).
* Die Tonspuren kommen über das Plugin mit einer zufälligen Wiedergabe ID in der Adresse, weil ein Audio Element im Browser keine Anmeldung mitschicken kann. Die ID gilt nur für diesen Benutzer, dieses Gerät und dieses Buch, endet mit der Wiedergabe oder nach sechs Stunden ohne Aufruf und ist kein Login.
* Startet Audiobookshelf neu, öffnet das Plugin die Wiedergabe von selbst wieder. Der Fortschritt geht dabei nicht verloren.
* Fehlen die Dateien eines Buchs (in Audiobookshelf als fehlend oder ungültig markiert), zeigt die App es mit „Datei fehlt auf dem Server“ und ohne Abspielen. Es zählt dann nicht als in der Bibliothek und lässt sich neu anfragen.

### Löschen

* Wer in Jellyfin Medien löschen darf, sieht auf der Seite eines Hörbuchs **Löschen**. Nach einer Bestätigung mit dem Titel entfernt das Plugin mit dem Key aus den Plugin Einstellungen den Eintrag und den Ordner mit den Dateien, für alle Benutzer. Laufende Wiedergaben des Buchs enden.
* Audiobookshelf erlaubt das Löschen nur Konten mit dem Recht **Delete**. Root hat es immer, ein Admin nur, wenn es ihm gegeben wurde. Fehlt es, meldet die App das.
* Audiobookshelf löscht erst den Eintrag und dann die Dateien und schreibt einen Fehler dabei nur ins eigene Log. Das Plugin sieht danach nach, ob der Ordner noch da ist, und die App sagt es dann: Ein späterer Scan würde das Buch wieder aufnehmen.
* Shelfarr merkt sich geladene Bücher selbst und lehnt eine neue Anfrage dafür ab, auch wenn die Dateien weg sind. Über seine API lässt sich das nicht ändern. Die App sagt dann, dass ein Admin das Buch in Shelfarr unter **Bibliothek** entfernen muss.

### Suche und bekannte Hörbuchfassungen

* Die Treffer von Shelfarr zeigen Autor (oder „Autor unbekannt“), Jahr, Reihe, Verlag und Quelle. Passende Treffer mit Autor und Cover stehen oben, gleiche Einträge (gleicher Titel, Autor und Jahr) werden zu einem zusammengefasst.
* Auf der Seite eines Treffers fragt das Plugin die Metadatensuche von Audiobookshelf nach bekannten Hörbuchfassungen in der gewählten Sprache (Audible des jeweiligen Landes, für Deutsch, Englisch, Französisch, Italienisch, Spanisch und Japanisch). Es zeigt nur Fassungen mit demselben Titel und Autor, wartet höchstens acht Sekunden und merkt sich die Antwort zwölf Stunden. Ohne Audiobookshelf oder ohne Antwort fehlt der Abschnitt einfach.
* Dafür gehen Titel und Autor des Treffers vom Server über Audiobookshelf an Audible und Audnexus, nie direkt vom Gerät und nie in die Statistik der App. Das Plugin schreibt sie nicht ins Log; Audiobookshelf selbst nur auf der Stufe Debug.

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
| Hörbücher suchen, in einer Sprache anfragen, eigene Anfragen sehen, abbrechen und ein Release wählen | alle angemeldeten Benutzer |
| Fremde Hörbuch Anfragen sehen oder abbrechen | Jellyfin Admins; andere sehen bei der Suche nur, dass es eine Anfrage in welcher Sprache gibt |
| Hörbücher hören, Fortschritt und „Gehört“ setzen | alle angemeldeten Benutzer, jeder mit seinem eigenen Konto in Audiobookshelf |
| Hörbücher löschen, mit den Dateien und für alle | wer in Jellyfin Medien löschen darf |
| Zugänge eintragen oder trennen, Audiobookshelf Konten verknüpfen, alte Daten übernehmen | Jellyfin Admins |

Das Recht zum Löschen steht in Jellyfin unter **Dashboard**, **Benutzer** beim jeweiligen Konto. Ein Recht nur für einzelne Bibliotheken zählt nicht, weil Radarr und Sonarr die Bibliotheken von Jellyfin nicht kennen. Änderungen gelten sofort, die App zeigt den Knopf „Dateien“ nach dem nächsten Start an. Für Hörbücher gilt dasselbe Recht.

Radarr und Sonarr wissen nicht, welcher Benutzer etwas angefragt hat. Einen laufenden Download oder eine frische Anfrage kann deshalb auch ein anderer Benutzer abbrechen.

## Wie es funktioniert

```
Burrow Cinema  ──Jellyfin Anmeldung──▶  Jellyfin mit Plugin  ──API Key──▶  Radarr, Sonarr, TMDB, Shelfarr
                                                          ──Key je Benutzer──▶  Audiobookshelf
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
| `Dem Shelfarr Token fehlt das Recht …` | In Shelfarr einen Token mit allen drei Rechten anlegen |
| `Der Shelfarr Token gehört zu keinem Benutzer` | Den Token im Profil eines Benutzers anlegen, nicht den globalen aus der Konfiguration nehmen |
| `Der Audiobookshelf API Key muss einem Admin gehören` | Den Key mit einem Admin oder dem Root Konto anlegen |
| `Unter dieser Adresse läuft kein Audiobookshelf` (oder Shelfarr) | Adresse falsch oder vertauscht |
| `Dein Audiobookshelf Konto gibt es nicht mehr` | Ein verknüpftes Konto wurde gelöscht. Unter **Audiobookshelf Konten** neu verknüpfen oder auf automatisch stellen |
| Hörbuch spielt nicht | Das Format läuft auf dem Gerät nicht, in Audiobookshelf nach M4B umwandeln |
| Plugin nach einem großen Jellyfin Update deaktiviert | Im Plugin Katalog die neue Version installieren und Jellyfin neu starten |

## Entwickeln

* Bauen: `dotnet build src -c Release` (.NET SDK 10, baut für Jellyfin 10.11 und 12)
* Testen: `node test.mjs 12.4` und `node test.mjs 10.11.11`, startet ein echtes Jellyfin in Docker
* Veröffentlichen: `<Release>` in `src/Jellyfin.Plugin.BurrowCinema.csproj` erhöhen und auf `main` pushen. `deploy.yml` baut mit `pack.sh` Zips und Manifest auf die Website. Ohne neue Nummer bietet Jellyfin kein Update an.

Das Plugin steht unter der [GPLv3](LICENSE), wie es Jellyfin für Plugins verlangt.
