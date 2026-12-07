<?php
// Kopie als config.php speichern und ausfüllen. Nur für den Webserver, lokal nicht nötig.
// Werte in einfachen Anführungszeichen lassen. Diese Datei nie weitergeben.
return [
    'db_host' => '',      // Datenbankserver laut STRATO-Kundenlogin, z. B. rdbms.strato.de
    'db_name' => '',
    'db_user' => '',
    'db_password' => '',
    'pin' => '',          // Admin-PIN, mindestens 8 Zeichen, schwer zu erraten
    'url' => '',          // Adresse der App, z. B. https://foremat.de
    'mail_from' => '',    // Absender für Bestätigungs- und Passwort-Mails, z. B. noreply@foremat.de (Postfach muss bei STRATO existieren)
    'admin_mail' => 'anfrage@foremat.de', // hierhin schreiben Organisatoren, wenn ein Golfplatz fehlt
    'privacy_url' => '',  // Link zur Datenschutzerklärung
    'imprint_url' => '',  // Link zum Impressum
    'claude_key' => '',   // freiwillig: API-Schlüssel für Scans und Fotos
];
