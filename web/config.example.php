<?php
// Kopie als config.php speichern und ausfüllen. Nur für den Webserver, lokal nicht nötig.
// Werte in einfachen Anführungszeichen lassen. Diese Datei nie weitergeben.
return [
    'db_host' => '',      // Datenbankserver laut STRATO-Kundenlogin, z. B. rdbms.strato.de
    'db_name' => '',
    'db_user' => '',
    'db_password' => '',
    'pin' => '',          // Organisator-PIN, mindestens 8 Zeichen, schwer zu erraten
    'claude_key' => '',   // freiwillig: API-Schlüssel für Scans und Fotos
];
