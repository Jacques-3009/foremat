# Foremat

Golf-Spielformen auf jedem Platz, mit Live-Scoring über mehrere Flights. PHP 8.1 oder neuer, MySQL/MariaDB auf dem Webhosting, SQLite lokal.

## Lokal starten

`start.bat` doppelklicken. Der Server läuft in einem minimierten Fenster „Foremat-Server“, das offen bleiben muss.
Beim ersten Start legst du am Rechner deine Admin-PIN fest. Vergessen? `pin-zuruecksetzen.bat` ausführen, dann neu festlegen. Die Daten liegen im Ordner `data`.
Handys im selben WLAN können mitmachen. Fragt Windows nach der Firewall, den Zugriff für private Netzwerke erlauben.

## Auf STRATO-Webhosting installieren

1. Im STRATO-Kundenlogin unter „Datenbanken und Webspace“ PHP 8.2 oder 8.3 einstellen und eine Datenbank anlegen.
   Achtung: Die PHP-Version kann auch andere Websites im selben Paket betreffen.
2. In `web` die Datei `config.example.php` als `config.php` kopieren und Datenbankdaten und PIN eintragen.
3. Den **Inhalt** von `web` per SFTP in einen eigenen Ordner auf dem Webspace laden, z. B. `foremat`.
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
- Gleichstand bleibt geteilter Platz, es gibt kein Stechen.

## Tests

`php tests/engine_test.php` und, bei laufendem Server, `python tests/test_api.py http://127.0.0.1:8000 PIN`
