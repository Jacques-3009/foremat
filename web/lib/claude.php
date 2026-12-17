<?php
/* Liest Scans und Fotos von Scorekarten und Vorgabentabellen mit Claude aus. */
declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Core\Exceptions\AuthenticationException;
use Anthropic\Core\Exceptions\RateLimitException;

const PROMPTS = [
    'scorecard' => <<<'T'
        Lies diese Golf-Scorekarte aus. Sie kann in jeder Sprache sein.
        - holes: alle Löcher in Reihenfolge (9 oder 18) mit Par und Stroke Index (Vorgabenverteilung, HCP, Hdcp, Index).
        - tees: ein Eintrag je Abschlag und Geschlecht, wenn CR, Slope oder Par sich unterscheiden. name ist die Farbe oder Bezeichnung auf Deutsch (bei Zahlen wie 54 die Zahl), gender ist "M" oder "W", sonst null.
        - lengths: Länge je Loch in Reihenfolge, ohne Zwischensummen; leere Liste, wenn nicht angegeben.
        - unit ist "m" oder "yd". country ist der ISO-Code mit zwei Buchstaben, wenn eindeutig erkennbar.
        - Was nicht lesbar ist oder nicht auf der Karte steht, ist null. Nichts schätzen.
        T,
    'handicap' => <<<'T'
        Lies diese Golf-Vorgabentabelle (Course-Handicap-Tabelle) aus. Sie kann in jeder Sprache sein.
        - Gibt es je Abschlag mehrere Spalten nach Prozent (z. B. 100 %, 95 %, 85 %), zählt nur die mit 100 %.
        - tables: ein Eintrag je Abschlag und Geschlecht. name ist die Farbe oder Bezeichnung auf Deutsch, gender ist "M" oder "W", sonst null.
        - rows: jede Zeile mit Handicap-Index von/bis und dem Course Handicap (Spielvorgabe). Plus-Handicaps (z. B. +2,1) als negative Zahl (-2.1), auch beim Course Handicap. hi_from ist immer die kleinere Zahl.
        - Enthält das Dokument nur Course Rating und Slope, bleiben rows leer.
        - Was nicht lesbar ist oder fehlt, ist null. Nichts schätzen oder berechnen.
        T,
    'facility' => <<<'T'
        Lies diese Scorekarte einer 27-Loch-Anlage aus (drei Schleifen A, B und C mit je 9 Löchern). Sie kann in jeder Sprache sein.
        - par: Par je Loch für jede Schleife A, B und C (je 9 Werte).
        - si: Stroke Index je Kombination (AB, AC, BC) und Schleife. Je Schleife 9 Werte in der Reihenfolge ihrer Löcher. Fehlt eine Kombination oder Schleife, ist sie null.
        - lengths: je Zeile der Scorekarte (z. B. je Abschlag) die Länge je Loch für A, B und C mit name als Bezeichnung der Zeile. Nur vollständige Zeilen mit 27 Längen, sonst weglassen.
        - Was nicht lesbar ist oder fehlt, ist null. Nichts schätzen oder berechnen.
        T,
];

function obj(array $props): array
{
    return ['type' => 'object', 'properties' => $props, 'required' => array_keys($props), 'additionalProperties' => false];
}

function schema(string $kind): array
{
    $null = fn(string $t) => ['anyOf' => [['type' => $t], ['type' => 'null']]];
    $list = fn(array $i) => ['type' => 'array', 'items' => $i];
    $tee = ['name' => ['type' => 'string'], 'gender' => $null('string'), 'cr' => $null('number'), 'slope' => $null('integer'), 'par' => $null('integer')];
    $nums = fn(int $n) => ['anyOf' => [['type' => 'array', 'items' => ['type' => 'integer'], 'minItems' => $n, 'maxItems' => $n], ['type' => 'null']]];
    if ($kind === 'facility') {
        $loop = fn() => obj(['A' => $nums(9), 'B' => $nums(9), 'C' => $nums(9)]);
        return obj([
            'par' => $loop(),
            'si' => obj(['AB' => obj(['A' => $nums(9), 'B' => $nums(9)]), 'AC' => obj(['A' => $nums(9), 'C' => $nums(9)]), 'BC' => obj(['B' => $nums(9), 'C' => $nums(9)])]),
            'lengths' => $list(obj(['name' => $null('string'), 'A' => $nums(9), 'B' => $nums(9), 'C' => $nums(9)])),
        ]);
    }
    return $kind === 'scorecard'
        ? obj(['name' => $null('string'), 'country' => $null('string'), 'unit' => $null('string'), 'holes' => $list(obj(['par' => $null('integer'), 'si' => $null('integer')])),
            'tees' => $list(obj($tee + ['lengths' => $list(['type' => 'integer'])]))])
        : obj(['tables' => $list(obj($tee + ['rows' => $list(obj(['hi_from' => ['type' => 'number'], 'hi_to' => ['type' => 'number'], 'ch' => ['type' => 'integer']]))]))]);
}

function ask_claude(string $kind, array $file): array
{
    if (!isset(PROMPTS[$kind])) fail(404, 'Nicht gefunden.');
    if (!has_claude()) fail(422, 'Für Scans und Fotos ist kein Claude-Zugang eingerichtet.');
    if (($file['error'] ?? 1) !== UPLOAD_ERR_OK || $file['size'] > 15 * 1024 * 1024) fail(413, 'Die Datei ist zu groß oder wurde nicht vollständig übertragen.');
    $data = (string)file_get_contents($file['tmp_name']);
    $mime = match (true) {
        str_contains(substr($data, 0, 1024), '%PDF-') => 'application/pdf',
        str_starts_with($data, "\xff\xd8\xff") => 'image/jpeg',
        str_starts_with($data, "\x89PNG\r\n\x1a\n") => 'image/png',
        str_starts_with($data, 'RIFF') && substr($data, 8, 4) === 'WEBP' => 'image/webp',
        default => fail(422, 'Bitte eine PDF-Datei oder ein Foto (JPG, PNG) hochladen.'),
    };
    set_time_limit(280);
    $http = new GuzzleHttp\Client(['timeout' => 240, 'verify' => Composer\CaBundle\CaBundle::getBundledCaBundlePath()]);
    try {
        $client = new Anthropic\Client(apiKey: claude_key(), requestOptions: ['transporter' => $http, 'maxRetries' => 1]);
        $msg = $client->beta->messages->create(
            model: 'claude-opus-5-5',
            maxTokens: 16000,
            messages: [['role' => 'user', 'content' => [
                ['type' => $mime === 'application/pdf' ? 'document' : 'image', 'source' => ['type' => 'base64', 'mediaType' => $mime, 'data' => base64_encode($data)]],
                ['type' => 'text', 'text' => PROMPTS[$kind]],
            ]]],
            outputConfig: ['effort' => 'high', 'format' => ['type' => 'json_schema', 'schema' => schema($kind)]],
            fallbacks: 'default',
            betas: ['server-side-fallback-2026-07-01'],
        );
    } catch (AuthenticationException) {
        fail(502, 'Der Claude-Zugang wurde abgelehnt. Bitte den API-Schlüssel prüfen.');
    } catch (RateLimitException) {
        fail(503, 'Claude ist gerade ausgelastet. Bitte in einer Minute noch einmal versuchen.');
    } catch (APIStatusException $e) {
        error_log('Foremat, Claude: ' . $e->getMessage());
        fail(502, 'Claude konnte die Datei nicht verarbeiten.');
    } catch (APIConnectionException $e) {
        error_log('Foremat, Claude: ' . $e->getMessage());
        fail(502, 'Keine Verbindung zu Claude.');
    }
    $json = '';
    foreach ($msg->content as $block) {
        if ($block->type === 'text') $json .= $block->text;
    }
    $result = $msg->stopReason === 'end_turn' ? json_decode($json, true) : null;
    return is_array($result) ? $result : fail(422, 'Die Datei konnte nicht ausgelesen werden. Bitte nur die Seite mit der Tabelle hochladen.');
}
