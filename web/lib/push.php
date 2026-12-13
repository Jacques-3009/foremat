<?php
/* Push-Nachrichten an angemeldete Spieler (Web Push, RFC 8291/8292) ohne fremde Bibliothek.
   Anlässe: Start in etwa einer Stunde mit den Flight-Partnern, Start in 15 Minuten, Turnier gestartet, Ergebnis bestätigen. */
declare(strict_types=1);

/* Nur die Push-Dienste der Browserhersteller, damit niemand den Server fremde Adressen aufrufen lässt */
const PUSH_HOSTS = '~^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/[\x21-\x7e]{1,900}$~D';
const REMIND_MINUTES = 60; // der Zeitdienst ruft alle 5 Minuten auf, die Erinnerung kommt also 56 bis 60 Minuten vorher
const REMIND_SOON = 17; // zweite Erinnerung, kommt 13 bis 17 Minuten vorher
/* Länder mit mehreren Zeitzonen, bei denen fast alle Plätze in einer liegen. Sonst zählt die Zeitzone des Handys. */
const ZONES = ['ES' => 'Europe/Madrid', 'PT' => 'Europe/Lisbon', 'NZ' => 'Pacific/Auckland', 'CN' => 'Asia/Shanghai', 'CL' => 'America/Santiago', 'EC' => 'America/Guayaquil'];

function b64u(string $s): string
{
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

function unb64u(mixed $s): string
{
    return is_string($s) ? (string)base64_decode(strtr($s, '-_', '+/')) : '';
}

// ---------- Nach der Antwort erledigen ----------

/* Merkt eine Aufgabe vor, die erst nach der Antwort an das Handy läuft. Ohne Argument: alle vorgemerkten Aufgaben. */
function later(?callable $job = null): array
{
    static $jobs = [];
    if ($job) $jobs[] = $job;
    return $jobs;
}

function after_response(): void
{
    try {
        $tick = row('SELECT v FROM foremat_meta WHERE k=?', ['tick'])['v'] ?? '0';
        $due = (int)$tick < time() - 60 && run('UPDATE foremat_meta SET v=? WHERE k=? AND v=?', [(string)time(), 'tick', $tick])->rowCount() === 1; // nur ein Aufruf je Minute
        if (!$due && !later()) return;
        ignore_user_abort(true);
        if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
        else flush();
        foreach (later() as $job) $job();
        if ($due) remind();
    } catch (Throwable $e) {
        error_log('Foremat Push: ' . $e);
    }
}

// ---------- Schlüssel und Verschlüsselung ----------

const EC = ['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1', 'config' => __DIR__ . '/openssl.cnf'];

function ec_key(): OpenSSLAsymmetricKey
{
    $k = openssl_pkey_new(EC);
    return $k ?: throw new RuntimeException('Schlüssel: ' . openssl_error_string());
}

/* Öffentlicher Schlüssel als 65 Byte */
function ec_raw(OpenSSLAsymmetricKey $k): string
{
    $d = openssl_pkey_get_details($k)['ec'];
    return "\x04" . str_pad($d['x'], 32, "\0", STR_PAD_LEFT) . str_pad($d['y'], 32, "\0", STR_PAD_LEFT);
}

function ec_public(string $raw): OpenSSLAsymmetricKey|false
{
    return strlen($raw) === 65 && $raw[0] === "\x04" ? openssl_pkey_get_public("-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $raw), 64, "\n") . "-----END PUBLIC KEY-----\n") : false;
}

/* Schlüssel dieses Servers, entsteht beim ersten Gebrauch */
function vapid(): OpenSSLAsymmetricKey
{
    $get = fn() => row('SELECT v FROM foremat_meta WHERE k=?', ['vapid'])['v'] ?? null;
    $pem = $get();
    if (!$pem) {
        if (!openssl_pkey_export(ec_key(), $new, null, EC)) throw new RuntimeException('Schlüssel: ' . openssl_error_string());
        run((is_mysql() ? 'INSERT IGNORE' : 'INSERT OR IGNORE') . ' INTO foremat_meta(k,v) VALUES(?,?)', ['vapid', $new]);
        $pem = $get();
    }
    return openssl_pkey_get_private($pem) ?: throw new RuntimeException('VAPID-Schlüssel nicht lesbar');
}

/* Schlüssel für den Browser, null = dieser Server kann keine Push-Nachrichten verschicken */
function push_key(): ?string
{
    try {
        return function_exists('curl_multi_init') && function_exists('openssl_pkey_derive') ? b64u(ec_raw(vapid())) : null;
    } catch (Throwable $e) {
        error_log('Foremat Push: ' . $e->getMessage());
        return null;
    }
}

/* Inhalt nach RFC 8291. $salt und $key nur für den Test mit festen Werten */
function push_encrypt(string $text, string $p256dh, string $auth, ?string $salt = null, ?OpenSSLAsymmetricKey $key = null): string
{
    $salt ??= random_bytes(16);
    $key ??= ec_key();
    $mine = ec_raw($key);
    $secret = openssl_pkey_derive(ec_public($p256dh), $key, 32);
    if ($secret === false) throw new RuntimeException('Push-Schlüssel: ' . openssl_error_string());
    $ikm = hash_hkdf('sha256', str_pad($secret, 32, "\0", STR_PAD_LEFT), 32, "WebPush: info\0$p256dh$mine", $auth);
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
    $c = openssl_encrypt("$text\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
    return $salt . pack('N', 4096) . chr(65) . $mine . $c . $tag;
}

/* Ausweis des Servers für den Push-Dienst (VAPID) */
function push_auth(string $endpoint, OpenSSLAsymmetricKey $key): string
{
    $u = parse_url($endpoint);
    $jwt = b64u('{"typ":"JWT","alg":"ES256"}') . '.' . b64u(json_encode(['aud' => "{$u['scheme']}://{$u['host']}" . (isset($u['port']) ? ":{$u['port']}" : ''), 'exp' => time() + 43200, 'sub' => 'mailto:' . (config()['admin_mail'] ?? 'anfrage@foremat.de')], JSON_UNESCAPED_SLASHES));
    openssl_sign($jwt, $der, $key, OPENSSL_ALGO_SHA256);
    $r = substr($der, 4, ord($der[3])); // DER: 30 len 02 len r 02 len s
    $s = substr($der, 6 + strlen($r), ord($der[5 + strlen($r)]));
    $sig = implode('', array_map(fn($n) => str_pad(ltrim($n, "\0"), 32, "\0", STR_PAD_LEFT), [$r, $s]));
    return "vapid t=$jwt." . b64u($sig) . ', k=' . b64u(ec_raw($key));
}

// ---------- Versand ----------

/* $list: [[Zeile aus foremat_push, Titel, Text, Ziel in der App], …] */
function push_send(array $list, int $ttl = 21600): void
{
    if (!$list || !push_key()) return;
    $key = vapid();
    foreach (array_chunk($list, 40) as $part) {
        $multi = curl_multi_init();
        $open = [];
        foreach ($part as [$s, $title, $text, $url]) {
            try {
                $body = push_encrypt(json_encode(['title' => $title, 'body' => $text, 'url' => $url], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), unb64u($s['p256dh']), unb64u($s['auth']));
            } catch (Throwable $e) {
                run('DELETE FROM foremat_push WHERE id=?', [$s['id']]);
                continue;
            }
            $c = curl_init($s['endpoint']);
            curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 8, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_HTTPHEADER => ['Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm', "TTL: $ttl", 'Urgency: high', 'Authorization: ' . push_auth($s['endpoint'], $key)]]);
            curl_multi_add_handle($multi, $c);
            $open[] = [$c, $s['id']];
        }
        do {
            $state = curl_multi_exec($multi, $busy);
            if ($busy) curl_multi_select($multi, 1);
        } while ($busy && $state === CURLM_OK);
        foreach ($open as [$c, $id]) {
            $code = curl_getinfo($c, CURLINFO_RESPONSE_CODE);
            if (in_array($code, [404, 410], true)) run('DELETE FROM foremat_push WHERE id=?', [$id]); // Handy hat die Nachrichten abgeschaltet
            elseif ($code < 200 || $code > 299) error_log("Foremat Push: Antwort $code " . curl_error($c) . ' ' . substr((string)curl_multi_getcontent($c), 0, 200));
            curl_multi_remove_handle($multi, $c);
        }
        curl_multi_close($multi);
    }
}

function push_subs(string $root, array $players): array
{
    return array_filter(rows('SELECT * FROM foremat_push WHERE round_id=?', [$root]), fn($s) => in_array($s['player'], $players, true));
}

/* Spieler schaltet die Nachrichten für sein Turnier ein oder aus: {sub: {endpoint, keys: {p256dh, auth}}, tz, on, hello} */
function set_push(string $code, array $d): never
{
    $r = invited($code);
    $p = invited_player($r) ?? fail(401, 'Bitte melde dich noch einmal an.');
    $sub = is_array($d['sub'] ?? null) ? $d['sub'] : [];
    $end = is_string($sub['endpoint'] ?? null) ? $sub['endpoint'] : '';
    if (!preg_match(PUSH_HOSTS, $end) && !(PHP_SAPI === 'cli-server' && getenv('FOREMAT_PUSH_TEST') && str_starts_with($end, getenv('FOREMAT_PUSH_TEST')))) fail(422, 'Dieser Browser wird für Benachrichtigungen nicht unterstützt.');
    $id = substr(hash('sha256', "$end|{$p['id']}"), 0, 40);
    if (($d['on'] ?? null) !== true) {
        run('DELETE FROM foremat_push WHERE id=?', [$id]);
        out(['ok' => true]);
    }
    $keys = is_array($sub['keys'] ?? null) ? $sub['keys'] : [];
    if (!ec_public(unb64u($keys['p256dh'] ?? null)) || strlen(unb64u($keys['auth'] ?? null)) !== 16) fail(422, 'Die Benachrichtigungen lassen sich auf diesem Gerät nicht einschalten.');
    $tz = in_array($d['tz'] ?? null, DateTimeZone::listIdentifiers(), true) ? $d['tz'] : null;
    if (!row('SELECT id FROM foremat_push WHERE id=?', [$id]) && row('SELECT COUNT(*) AS n FROM foremat_push WHERE player=?', [$p['id']])['n'] >= 5) {
        run('DELETE FROM foremat_push WHERE id=?', [row('SELECT id FROM foremat_push WHERE player=? ORDER BY created LIMIT 1', [$p['id']])['id']]); // höchstens 5 Geräte, das älteste weicht
    }
    put('foremat_push', ['id' => $id], ['player' => $p['id'], 'round_id' => $r['id'], 'endpoint' => $end, 'p256dh' => $keys['p256dh'], 'auth' => $keys['auth'], 'tz' => $tz, 'created' => time()]);
    if (($d['hello'] ?? null) === true) {
        throttle("push:{$p['id']}", 10, 3600);
        later(fn() => push_send([[row('SELECT * FROM foremat_push WHERE id=?', [$id]), $r['rd']['name'], 'Benachrichtigungen sind eingeschaltet. Wir erinnern dich vor deinem Start.', "#/einladung/{$r['invite']}"]]));
    }
    out(['ok' => true]);
}

/* Test: schickt sofort eine Benachrichtigung an das Gerät, das gerade eingeschaltet ist */
function push_test(string $code, array $d): never
{
    $r = invited($code);
    $p = invited_player($r) ?? fail(401, 'Bitte melde dich noch einmal an.');
    $end = is_string($d['endpoint'] ?? null) ? $d['endpoint'] : '';
    $row = row('SELECT * FROM foremat_push WHERE id=?', [substr(hash('sha256', "$end|{$p['id']}"), 0, 40)]) ?? fail(404, 'Auf diesem Gerät sind die Benachrichtigungen nicht eingeschaltet.');
    throttle("pushtest:{$p['id']}", 5, 600);
    later(fn() => push_send([[$row, $r['rd']['name'], 'Test: So erinnern wir dich vor deinem Start. Alles funktioniert.', "#/einladung/{$r['invite']}"]]));
    out(['ok' => true]);
}

// ---------- Anlässe ----------

function push_started(string $id): void
{
    $r = get_round($id);
    $root = get_round(root_id($r));
    $list = [];
    foreach ($r['rd']['flights'] as $i => $f) {
        $s = start_of($r['rd'], $i);
        foreach (push_subs($root['id'], array_column($f['players'], 'id')) as $x) {
            $list[] = [$x, $r['rd']['name'], 'Das Turnier ist gestartet. Du spielst in Flight ' . ($i + 1) . ($s['time'] ? ", Start {$s['time']} Uhr an Tee {$s['tee']}" : '') . '. Hier trägst du die Scores ein.', "#/f/{$f['code']}"];
        }
    }
    push_send($list);
}

/* Ergebnis gespeichert: alle im Flight, die es bestätigen dürfen */
function push_confirm(string $id, string $flight): void
{
    $r = get_round($id);
    $i = flight_index($r['rd'], $flight);
    $c = $i === null ? null : cards($r)[$i];
    if (card_status($c) !== 'saved') return;
    $f = $r['rd']['flights'][$i];
    $may = array_filter(array_column($f['players'], 'id'), fn($p) => may_confirm($c, row('SELECT id,email FROM foremat_squad WHERE id=?', [$p])));
    push_send(array_map(fn($s) => [$s, 'Bitte Ergebnis bestätigen', "{$c['by_name']} hat das Ergebnis von Flight " . ($i + 1) . " gespeichert ({$r['rd']['name']}).", "#/f/{$f['code']}"], push_subs(root_id($r), $may)));
}

/* Zeitzone des Platzes */
function zone_of(string $country, ?string $phone): DateTimeZone
{
    if (isset(ZONES[$country])) return new DateTimeZone(ZONES[$country]);
    $now = new DateTime();
    $all = array_map(fn($z) => new DateTimeZone($z), preg_match('/^[A-Z]{2}$/D', $country) ? DateTimeZone::listIdentifiers(DateTimeZone::PER_COUNTRY, $country) : []);
    $same = count(array_unique(array_map(fn($z) => $z->getOffset($now), $all))) === 1;
    return $same ? $all[0] : new DateTimeZone($phone ?: 'Europe/Berlin');
}

/* Erinnert Spieler, deren Flight in höchstens REMIND_MINUTES und noch einmal in höchstens REMIND_SOON Minuten startet.
   Wer erst kurz vorher eingeteilt wird, bekommt nur die zweite Erinnerung. Läuft höchstens einmal je Minute, angestoßen durch beliebige Aufrufe. */
function remind(): void
{
    run('DELETE FROM foremat_sent WHERE created<?', [time() - 3 * 86400]);
    $list = $soon = [];
    foreach (rows('SELECT DISTINCT round_id FROM foremat_push') as $x) {
        $days = days($x['round_id']);
        if (!$days || strtotime(end($days)['rd']['date']) < time() - 14 * 86400) { // zwei Wochen nach dem Turnier sind die Geräte-Adressen überflüssig
            run('DELETE FROM foremat_push WHERE round_id=?', [$x['round_id']]);
            continue;
        }
        foreach ($days as $d) {
            $rd = $d['rd'];
            if ($rd['finished'] || abs(strtotime($rd['date']) - time()) > 2 * 86400) continue;
            foreach ($rd['flights'] as $i => $f) {
                $s = start_of($rd, $i);
                if (!$s['time']) continue;
                foreach (push_subs($x['round_id'], array_column($f['players'], 'id')) as $sub) {
                    $left = (int)round(((new DateTime("{$rd['date']} {$s['time']}", zone_of($rd['course']['country'], $sub['tz'])))->getTimestamp() - time()) / 60);
                    if ($left < 1 || $left > REMIND_MINUTES) continue;
                    $near = $left <= REMIND_SOON;
                    $key = substr(hash('sha256', "{$sub['id']}|{$d['id']}|{$s['time']}" . ($near ? '|bald' : '')), 0, 40);
                    if (run((is_mysql() ? 'INSERT IGNORE' : 'INSERT OR IGNORE') . ' INTO foremat_sent(id,created) VALUES(?,?)', [$key, time()])->rowCount() !== 1) continue;
                    $go = '#/einladung/' . array_column($days, 'invite', 'id')[$x['round_id']];
                    if ($near) {
                        $soon[] = [$sub, 'Dein Start erfolgt in ' . ($left >= 13 ? 15 : $left) . ($left === 1 ? ' Minute' : ' Minuten'), "Bitte begib dich langsam zu deiner Teebox (Tee {$s['tee']}) und sei pünktlich. {$rd['name']}, {$s['time']} Uhr", $go];
                        continue;
                    }
                    $mates = array_map(fn($p) => trim(($p['first'] ?? '') . ' ' . ($p['last'] ?? '')) ?: $p['name'], array_values(array_filter($f['players'], fn($p) => $p['id'] !== $sub['player'])));
                    $with = $mates ? ' mit ' . (count($mates) > 1 ? implode(', ', array_slice($mates, 0, -1)) . ' und ' . end($mates) : $mates[0]) : '';
                    $list[] = [$sub, 'Dein Flight startet in ' . ($left >= 55 ? 'einer Stunde' : "$left " . ($left === 1 ? 'Minute' : 'Minuten')), "{$rd['name']}: {$s['time']} Uhr, Tee {$s['tee']}. Flight " . ($i + 1) . "$with.", $go];
                }
            }
        }
    }
    push_send($list, 1800);
    push_send($soon, 900);
    remind_mail();
}

/* E-Mail-Erinnerung 24 Stunden vor der ersten Tee Time des Turniertags: an jeden Teilnehmer mit E-Mail-Adresse im Kader,
   einmal je Spieler und Turniertag. Nennt Turnier, Format und die Flighteinteilung. Ohne Mailversand (mail_on) passiert nichts. */
function remind_mail(): void
{
    if (!mail_on()) return;
    foreach (rows('SELECT id FROM foremat_rounds WHERE parent IS NULL') as $x) {
        $days = days($x['id']);
        $people = array_column(squad($x['id']), null, 'id');
        $invite = array_column($days, 'invite', 'id')[$x['id']] ?? null;
        foreach ($days as $d) {
            $rd = $d['rd'];
            if ($rd['finished'] || !$rd['flights']) continue;
            $starts = $first = [];
            foreach ($rd['flights'] as $i => $f) {
                $starts[$i] = start_of($rd, $i);
                if ($starts[$i]['time']) $first[] = (new DateTime("{$rd['date']} {$starts[$i]['time']}", zone_of($rd['course']['country'], null)))->getTimestamp();
            }
            if (!$first) continue;
            $tee = min($first);
            if (time() < $tee - 86400 || time() >= $tee) continue; // Fenster: 24 Stunden vor der ersten Tee Time bis zum Start
            $name = fn($id) => trim(($people[$id]['first'] ?? '') . ' ' . ($people[$id]['last'] ?? '')) ?: ($people[$id]['name'] ?? '');
            $blind = !empty(FORMATS[$rd['format']]['blind']);
            $plan = [];
            foreach ($rd['flights'] as $i => $f) {
                $head = 'Flight ' . ($i + 1) . ($starts[$i]['time'] ? ' · ' . $starts[$i]['time'] . ' Uhr' : '') . ($starts[$i]['tee'] ? ', Tee ' . $starts[$i]['tee'] : '');
                $plan[] = $head . "\n  " . implode("\n  ", array_map(fn($p) => $name($p['id']), $f['players']));
            }
            $format = FORMATS[$rd['format']]['name'] ?? $rd['format'];
            foreach ($rd['flights'] as $i => $f) {
                foreach ($f['players'] as $p) {
                    $sq = $people[$p['id']] ?? null;
                    if (!$sq || trim((string)($sq['email'] ?? '')) === '') continue;
                    $key = substr(hash('sha256', "mail|{$p['id']}|{$d['id']}|{$rd['date']}"), 0, 40);
                    if (run((is_mysql() ? 'INSERT IGNORE' : 'INSERT OR IGNORE') . ' INTO foremat_sent(id,created) VALUES(?,?)', [$key, time()])->rowCount() !== 1) continue;
                    $mates = $blind ? [] : array_values(array_filter(array_map(fn($q) => $q['id'] !== $p['id'] ? $name($q['id']) : null, $f['players'])));
                    $text = 'Hallo ' . ($sq['first'] ?: $sq['name']) . ",\n\nin 24 Stunden startet dein Turnier: {$rd['name']}.\n\n"
                        . 'Datum: ' . date('d.m.Y', strtotime($rd['date'])) . "\n"
                        . 'Format: ' . $format . "\n"
                        . 'Deine Gruppe: Flight ' . ($i + 1) . ($starts[$i]['time'] ? ', Start ' . $starts[$i]['time'] . ' Uhr' : '') . ($starts[$i]['tee'] ? ', Tee ' . $starts[$i]['tee'] : '') . "\n"
                        . ($mates ? 'Mit dir im Flight: ' . implode(', ', $mates) . "\n" : '')
                        . "\nFlighteinteilung:\n" . implode("\n\n", $plan) . "\n\n"
                        . 'Alle Infos und die Ausschreibung: ' . app_link('einladung/' . $invite) . "\n\nViel Erfolg wünscht dir das Turnierteam.\n";
                    send_mail($sq['email'], 'Erinnerung: ' . $rd['name'] . ' beginnt morgen', $text);
                }
            }
        }
    }
}

