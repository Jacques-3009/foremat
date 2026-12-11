# Foremat

Golf-Spielformen auf jedem Platz, mit Live-Scoring über mehrere Flights. PHP 8.1 oder neuer, MySQL/MariaDB auf dem Webhosting, SQLite lokal.

## Lokal starten

`start.bat` doppelklicken. Der Server läuft in einem minimierten Fenster „Foremat-Server“, das offen bleiben muss.
Beim ersten Start legst du am Rechner deine Admin-PIN fest. Vergessen? `pin-zuruecksetzen.bat` ausführen, dann neu festlegen. Die Daten liegen im Ordner `data`.
Handys im selben WLAN können mitmachen. Fragt Windows nach der Firewall, den Zugriff für private Netzwerke erlauben.

## Rollen und Ablauf

- **Admin** (PIN): legt Golfplätze an, sieht alle Turniere, verwaltet Organisatoren.
- **Organisator** (E-Mail und Passwort, registriert sich selbst): legt eigene Turniere auf vorhandenen Plätzen an. Fehlt ein Platz, schreibt er an `admin_mail`.
- **Spieler**: melden sich über den Einladungslink mit E-Mail und HCPI an, ohne eigenes Konto.

Turnier anlegen, Link verschicken, Spieler sammeln sich im Kader, Flights einteilen, „Turnier starten“. Erst danach lassen sich Scores eintragen.

Mehrtägige Turniere: Jeder Tag hat Datum, Platz, Spielform, Flights und Tageswertung. Kader, Einladung und Logo gelten für alle Tage.
Die Gesamtwertung addiert Stableford-Punkte (nur wenn alle zählenden Tage Zählspiel sind, Schläge zu Par). Brutto-Tage zählen nur zu Brutto.
Zählspiel: Ein gestrichenes Loch zählt 8 Schläge, mehr als 8 zählt kein Loch. Stableford: gestrichen = 0 Punkte.
Netto-Wertung: Damen und Herren getrennt oder gemeinsam. Netto A/B/C: Drittel nach gemeldetem HCPI beim ersten Einsatz; gleicher HCPI kommt in dieselbe Klasse.

## Auf STRATO-Webhosting installieren

1. Im STRATO-Kundenlogin unter „Datenbanken und Webspace“ PHP 8.2 oder 8.3 einstellen und eine Datenbank anlegen.
   Achtung: Die PHP-Version kann auch andere Websites im selben Paket betreffen.
2. Den Ordner `STRATO-Upload` verwenden: eine Kopie von `web` ohne `lib/vendor`, dazu `config.php` (Vorlage: `web/config.example.php`) mit Datenbankdaten und PIN.
   `config.php` nicht in `web` legen, sonst nutzt auch der lokale Start die Serverdatenbank.
   Für Bestätigungs- und Passwort-Mails außerdem `url` und `mail_from` (ein vorhandenes Postfach). Ohne sie gelten neue Konten ohne Bestätigung, das ist im Internet nicht zu empfehlen.
   Impressum und Datenschutz sind in `web/index.html` auf tema.golf verlinkt.
3. Den **Inhalt** von `STRATO-Upload` per SFTP in einen eigenen Ordner auf dem Webspace laden, z. B. `foremat`.
   `lib/vendor` (über 5.000 Dateien) wird nur für Scans und Fotos gebraucht und kann sonst wegbleiben.
   Auch die Dateien `.htaccess` und `lib/.htaccess` müssen mit.
4. Eine Subdomain mit SSL-Zertifikat auf den Ordner legen und öffnen. Die Tabellen (`foremat_…`) entstehen von selbst.

Lokale Daten und Serverdaten sind getrennt. Golfplätze überträgst du in der Admin-Ansicht über „Sicherung“ und „Golfplätze übernehmen“.

## Scans und Fotos einlesen

PDFs mit echtem Text liest der Browser selbst. Für Scans und Fotos braucht es einen API-Schlüssel von platform.claude.com:
auf dem Server als `claude_key` in `config.php`, lokal in einer Datei `claude-key.txt` neben `start.bat`.
Solche Dateien werden zum Auslesen an Anthropic übertragen, und es entstehen Kosten pro Datei.
Nach einem frischen Klon von GitHub vorher in `web/lib` den Befehl `composer install` ausführen.

## Vorgaben

- Liegt der Handicap-Index in der Vorgabentabelle des Abschlags, gilt die Tabelle. Sonst: Index × Slope / 113 + CR − Par.
- Der Vorgabenanteil folgt den WHS-Empfehlungen und ist je Runde änderbar.
- 9 Löcher auf einem 18-Loch-Platz: halbes Course Handicap (Näherung).
- Gleichstand: Stechen über die Scorekarte (schwerste oder letzte 9, 6, 3, 1 Löcher) oder geteilter Platz. In der Gesamtwertung entscheidet zuerst der letzte Tag.

## Tests

`php tests/engine_test.php` und, bei laufendem Server, `python tests/test_api.py http://127.0.0.1:8000 PIN`

Push-Verschlüsselung: `php tests/push_test.php`

## Benachrichtigungen

Spieler schalten sie auf ihrer Einladungsseite ein. Der Server verschickt sie selbst (`web/lib/push.php`), die Schlüssel entstehen beim ersten Gebrauch in der Datenbank.
Die Erinnerung vor dem Start wird bei jedem Aufruf der App geprüft, höchstens einmal je Minute. Damit sie auch kommt, wenn gerade niemand Foremat offen hat, ruft ein Zeitdienst alle 5 Minuten `https://foremat.de/api.php?p=tick` auf.
Benachrichtigungen in allen Spielformen: siehe Kopf von `tests/push_formats_test.py`
Vorbereitete Spieler (nur Name, Rest per Anmeldung): `python tests/prepared_test.py` gegen einen frischen Testserver
Nettoklassen (Anzahl, feste Grenzen): `python tests/netclass_test.py` gegen einen frischen Testserver
Teamwertung (2 oder 3 Teams nach HCPI): `python tests/teamcup_test.py` gegen einen frischen Testserver
Ergebnisse zurücksetzen: `python tests/reset_test.py` gegen einen frischen Testserver
Vorschau der Rollen für den Admin: `python tests/view_test.py` gegen einen frischen Testserver
Spielformen mit Kategorien und eigenen Formen: `python tests/formats_test.py` gegen einen frischen Testserver
Sonder- und Spaßformate (Flagge, Eclectic nach Winter-König-Systematik, Bingo Bango Bongo, Bindfaden, Nassau): `python tests/fun_test.py` gegen einen frischen Testserver
Matchplay und Matchplay mit Vorgabe: `python tests/matchplay_test.py` gegen einen frischen Testserver
3 × 9-Loch-Anlagen (Runden A+B, A+C, B+C, A, B, C als eigene Golfplätze mit `group`/`combo`): `python tests/facility_test.py` gegen einen frischen Testserver. PDF-Leser im Browser: Scorekarte und Spielvorgaben unter Golfplätze → „3 × 9-Loch-Anlage anlegen“, Muster in `Scorekarten/` (Biblis).
Golfplätze nach Land und Region (Feld `region`, Vorschläge in `REGIONS` in app.js): ebenfalls in `tests/facility_test.py`.
Platzprüfung (Knopf „Alle Plätze prüfen“ und „Platz prüfen“, `course_check()` in lib/courses.php): `python tests/coursecheck_test.py` gegen einen frischen Testserver. 9-Loch-Formel rechnet mit ungerundetem halbem Index wie die DGV/EGA-Tabellen.
Flight gegen Flight (jeder Flight ein Team, `flightCup`, flight_board() in lib/rounds.php): `python tests/flightcup_test.py` gegen einen frischen Testserver.
Best-Ball-Varianten (balls: 2 aus 3/4, 1-2-3, alle, Best Ball + Aggregate; 3er-Teams) und Ryder Cup (Teamwertung bei Lochspiel = Matchpunkte): `python tests/bestball_test.py` gegen einen frischen Testserver.
Lochpunkte (Zählweise „holes“ bei Best Ball, Fourball, Aggregate, Best Ball + Aggregate; Best Ball Aggregate immer): 1 je Loch, ½ bei Gleichstand, Rangliste über alle Flights und Tage: `python tests/holes_test.py` gegen einen frischen Testserver.
Lochpunkte ab 3er-Teams: Flight gegen Flight (jeder gegen jeden), Test in `tests/holes_test.py`.
Lochspiel-Anzeige (1UP, AS, 3&1), vorzeitiges Ende, Rangliste nach Matchpunkten; gilt für Matchplay, Lochspiel, Zählweise „holes“ und Best Ball Aggregate.
Lochspiel: Seiten bzw. Flights in eigenen Farben (Ryder Cup: Teamfarben), Klassen sd-* in style.css.
„Best Ball Aggregate“ ist aus der Auswahl genommen (off in engine.php); alte Turniere rechnen weiter.
2. Organisator: Der Admin benennt einen Spieler aus dem Kader (foremat_meta cohost:<Turnier>), Rechte über das eigene Konto mit derselben E-Mail: `python tests/cohost_test.py`.
