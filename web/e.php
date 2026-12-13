<?php
declare(strict_types=1);
/* Einladung unter /e/CODE: die Seite kommt mit dem Manifest dieses Turniers aus dem HTML, nicht erst per Script.
   iOS liest das Manifest beim Laden des HTML; nur so behält das Symbol auf dem Home-Bildschirm die Adresse des Turniers. */
$c = $_GET['c'] ?? '';
if (!preg_match('/^[A-Za-z0-9]{4,20}$/', $c)) { http_response_code(404); exit; }
$html = file_get_contents(__DIR__ . '/index.html');
$html = str_replace('<link rel="manifest" href="static/manifest.json">', '<link rel="manifest" href="api.php?p=manifest/einladung-' . $c . '">', $html);
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache');
echo $html;
