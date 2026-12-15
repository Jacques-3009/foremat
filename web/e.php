<?php
declare(strict_types=1);
/* Einladung unter /e/CODE: die Seite kommt mit dem Manifest dieses Turniers aus dem HTML (Home-Bildschirm),
   und mit Vorschau-Angaben (Name, Icon) für WhatsApp, Telegram & Co. Diese Vorschau liest die Adresse ohne JavaScript. */
foreach (['engine', 'store', 'input', 'auth', 'courses', 'formats', 'rounds', 'push', 'report'] as $f) require __DIR__ . "/lib/$f.php";

$c = $_GET['c'] ?? '';
if (!preg_match('/^[A-Za-z0-9]{4,20}$/', $c)) { http_response_code(404); exit; }

$name = 'Turnier';
$img = 'static/icon-512.png'; // Foremat-Logo, nur wenn das Turnier kein eigenes Logo hat
try {
    $r = row('SELECT json FROM foremat_rounds WHERE invite=? AND parent IS NULL', [$c]);
    if ($r) {
        $j = json_decode($r['json'], true) ?: [];
        $name = mb_substr((string)($j['name'] ?? 'Turnier'), 0, 80);
        $code = $j['icon'] ?? $j['logo'] ?? null; // Turnier-Icon bevorzugt (quadratisch), sonst Turnier-Logo
        if (is_string($code) && preg_match('/^[A-Za-z0-9]{4,40}$/', $code)) $img = 'api.php?p=logo/' . $code;
    }
} catch (Throwable $e) { /* Vorschau ohne Name, die Seite funktioniert trotzdem */ }

$base = 'https://' . ($_SERVER['HTTP_HOST'] ?? 'www.foremat.de') . '/'; // Foremat liegt im Stammverzeichnis der Domain
$h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
$meta = "<title>{$h('Einladung: ' . $name)} – Foremat</title>\n"
    . '<meta property="og:site_name" content="Foremat">' . "\n"
    . '<meta property="og:type" content="website">' . "\n"
    . '<meta property="og:title" content="' . $h('Einladung: ' . $name) . '">' . "\n"
    . '<meta property="og:description" content="Melde dich mit E-Mail-Adresse und HCPI an.">' . "\n"
    . '<meta property="og:url" content="' . $h($base . 'e/' . $c) . '">' . "\n"
    . '<meta property="og:image" content="' . $h($base . $img) . '">' . "\n"
    . '<meta name="twitter:card" content="summary">' . "\n";

$html = file_get_contents(__DIR__ . '/index.html');
$html = str_replace('<link rel="manifest" href="static/manifest.json">', '<link rel="manifest" href="api.php?p=manifest/einladung-' . $c . '">', $html);
$html = str_replace('<title>Foremat</title>', $meta, $html);
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache');
echo $html;
