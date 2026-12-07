<?php
/* Foremat - Schnittstelle. Aufruf: api.php?p=rounds/ABC&m=PUT (m ersetzt PUT/DELETE, die manche Webhoster sperren). */
declare(strict_types=1);
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

require __DIR__ . '/lib/engine.php';
require __DIR__ . '/lib/store.php';

const FIELD = 'Bitte prüfe: ';

function out(mixed $data): never
{
    echo json_encode($data, JSON_THROW_ON_ERROR);
    exit;
}

function fail(int $status, string $msg): never
{
    throw new Problem($msg, $status);
}

function code(int $n): string
{
    $abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $s = '';
    while (strlen($s) < $n) $s .= $abc[random_int(0, 31)];
    return $s;
}

// ---------- Eingaben prüfen ----------

function body(): array
{
    $d = json_decode(file_get_contents('php://input') ?: '', true);
    return is_array($d) ? $d : fail(422, 'Ungültige Anfrage.');
}

function number(mixed $v, float $min, float $max, string $what, bool $int = true): int|float
{
    if ((!is_int($v) && !is_float($v)) || $v < $min || $v > $max || ($int && floor($v) != $v)) fail(422, FIELD . $what);
    return $int ? (int)$v : (float)$v;
}

function text(mixed $v, int $max, string $what): string
{
    if (!is_string($v) || trim($v) === '' || strlen($v) > $max * 4 || !preg_match('//u', $v)) fail(422, FIELD . $what);
    return trim($v);
}

function choice(mixed $v, array $allowed, string $what): mixed
{
    return in_array($v, $allowed, true) ? $v : fail(422, FIELD . $what);
}

function items(mixed $v, int $min, int $max, string $what): array
{
    if (!is_array($v) || !array_is_list($v) || count($v) < $min || count($v) > $max || array_filter($v, fn($x) => !is_array($x))) fail(422, FIELD . $what);
    return $v;
}

function ident(mixed $v): ?string
{
    return is_string($v) && preg_match('/^[A-Za-z0-9]{1,20}$/', $v) ? $v : null;
}

// ---------- Admin-Anmeldung ----------

function pin_hash_stored(): ?string
{
    return row('SELECT v FROM foremat_meta WHERE k=?', ['pin'])['v'] ?? null;
}

/* Erste PIN nur direkt am eigenen Rechner festlegen, nie über Netzwerk oder Webserver. */
function is_local(): bool
{
    return PHP_SAPI === 'cli-server' && in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)
        && preg_match('/^(localhost|127\.0\.0\.1)(:\d+)?$/', $_SERVER['HTTP_HOST'] ?? '') && !isset($_SERVER['HTTP_X_FORWARDED_FOR']);
}

function logged_in(): bool
{
    $t = $_SERVER['HTTP_X_TOKEN'] ?? '';
    return $t !== '' && row('SELECT 1 AS x FROM foremat_sessions WHERE token=? AND created>?', [hash('sha256', $t), time() - 90 * 86400]) !== null;
}

function my_session(): string
{
    return hash('sha256', $_SERVER['HTTP_X_TOKEN'] ?? '');
}

function organizer(): void
{
    if (!logged_in()) fail(401, 'Bitte als Admin anmelden.');
}

function new_session(): never
{
    $t = bin2hex(random_bytes(32));
    run('DELETE FROM foremat_sessions WHERE created<?', [time() - 90 * 86400]);
    run('INSERT INTO foremat_sessions(token,created) VALUES(?,?)', [hash('sha256', $t), time()]);
    out(['token' => $t]);
}

/* Prüft die PIN und bremst Rateversuche. */
function check_pin(string $pin): void
{
    run('DELETE FROM foremat_fails WHERE ts<?', [time() - 300]);
    $id = code(16);
    run('INSERT INTO foremat_fails(id,ts) VALUES(?,?)', [$id, time()]); // zählt vorab, damit parallele Versuche nicht durchrutschen
    if (row('SELECT COUNT(*) AS n FROM foremat_fails')['n'] > 10) {
        run('DELETE FROM foremat_fails WHERE id=?', [$id]);
        fail(429, 'Zu viele Versuche. Bitte in fünf Minuten noch einmal probieren.');
    }
    $own = (string)(config()['pin'] ?? '');
    $ok = $own !== '' ? hash_equals(hash('sha256', $own), hash('sha256', $pin)) : password_verify($pin, pin_hash_stored() ?? '');
    if (!$ok) fail(403, 'Die PIN stimmt nicht.');
    run('DELETE FROM foremat_fails WHERE id=?', [$id]);
}

function share_url(): string
{
    if (!is_local()) return ''; // der Browser nimmt seine eigene Adresse
    $s = @stream_socket_client('udp://192.0.2.1:9', $e, $m, 1); // sendet nichts, ermittelt nur die eigene Netzwerkadresse
    $ip = $s ? preg_replace('/:\d+$/', '', (string)stream_socket_get_name($s, false)) : '';
    return $ip ? "http://$ip:{$_SERVER['SERVER_PORT']}/" : '';
}

// ---------- Plätze ----------

function save_course(array $d, string $id): array
{
    $holes = [];
    foreach (items($d['holes'] ?? null, 9, 18, 'Löcher') as $i => $h) {
        $holes[] = ['par' => number($h['par'] ?? null, 3, 6, 'Par (Loch ' . ($i + 1) . ')'), 'si' => number($h['si'] ?? null, 1, 18, 'Stroke Index (Loch ' . ($i + 1) . ')')];
    }
    $n = count($holes);
    if ($n !== 9 && $n !== 18) fail(422, 'Ein Platz braucht 9 oder 18 Löcher.');
    if (count(array_unique(array_column($holes, 'si'))) !== $n) fail(422, 'Jeder Stroke Index darf nur einmal vorkommen.');
    $tees = [];
    foreach (items($d['tees'] ?? null, 1, 20, 'mindestens ein Abschlag') as $i => $t) {
        $name = text($t['name'] ?? null, 40, 'Name (Abschlag ' . ($i + 1) . ')');
        $table = [];
        foreach (items($t['table'] ?? [], 0, 200, "Vorgabentabelle ($name)") as $r) {
            $w = "Vorgabentabelle ($name)";
            $table[] = ['from' => number($r['from'] ?? null, -10, 54, $w, false), 'to' => number($r['to'] ?? null, -10, 54, $w, false), 'ch' => number($r['ch'] ?? null, -20, 90, $w)];
        }
        $cr = isset($t['cr']) ? number($t['cr'], 20, 90, "Course Rating ($name)", false) : null;
        $slope = isset($t['slope']) ? number($t['slope'], 55, 155, "Slope ($name)") : null;
        if (!($cr && $slope) && !$table) fail(422, "Abschlag $name: Bitte CR und Slope oder eine Vorgabentabelle angeben.");
        $len = is_array($t['lengths'] ?? null) ? array_values($t['lengths']) : [];
        if (count($len) !== 0 && count($len) !== $n) fail(422, "Abschlag $name: Bitte alle Längen eintragen oder keine.");
        $len = array_map(fn($x) => number($x, 1, 999, "Längen ($name), alle oder keine"), $len);
        $tid = ident($t['id'] ?? null);
        if (!$tid || in_array($tid, array_column($tees, 'id'), true)) $tid = code(6);
        $tees[] = ['id' => $tid, 'name' => $name, 'gender' => choice($t['gender'] ?? null, [null, 'M', 'W'], "Geschlecht ($name)"), 'cr' => $cr, 'slope' => $slope,
            'par' => number($t['par'] ?? null, 27, 80, "Par ($name)"), 'lengths' => $len, 'table' => $table];
    }
    if (!preg_match('/^[A-Z]{2}$/D', is_string($d['country'] ?? null) ? $d['country'] : '')) fail(422, FIELD . 'Land');
    $c = ['id' => $id, 'name' => text($d['name'] ?? null, 100, 'Name des Platzes'), 'country' => $d['country'], 'unit' => choice($d['unit'] ?? null, ['m', 'yd'], 'Einheit'), 'holes' => $holes, 'tees' => $tees];
    put('foremat_courses', ['id' => $id], ['json' => json_encode($c, JSON_THROW_ON_ERROR)]);
    return $c;
}

function get_course(string $id): ?array
{
    $r = row('SELECT json FROM foremat_courses WHERE id=?', [$id]);
    return $r ? json_decode($r['json'], true) : null;
}

// ---------- Runden ----------

function make_round(array $d, ?array $old = null): array
{
    $format = is_string($d['format'] ?? null) && isset(FORMATS[$d['format']]) ? $d['format'] : fail(422, 'Unbekannte Spielform.');
    $fmt = FORMATS[$format];
    $scoring = is_array($fmt['scoring'] ?? null) ? choice($d['scoring'] ?? null, $fmt['scoring'], 'Wertung') : 'stableford';
    $size = isset($fmt['sizes']) ? choice($d['teamSize'] ?? null, array_keys($fmt['sizes']), 'Teamgröße') : null;
    $cid = is_string($d['course'] ?? null) ? $d['course'] : '';
    $course = get_course($cid) ?? ($old && $old['course']['id'] === $cid ? $old['course'] : fail(422, 'Bitte einen Golfplatz wählen.'));
    $teeIds = array_column($course['tees'], 'id');
    $oldFlights = array_column($old['flights'] ?? [], null, 'id');
    $oldPlayers = [];
    foreach ($oldFlights as $f) array_push($oldPlayers, ...array_column($f['players'], 'id'));
    $seen = $flights = [];
    foreach (items($d['flights'] ?? null, 1, 40, 'Flights') as $i => $f) {
        $nr = 'Flight ' . ($i + 1);
        $fid = ident($f['id'] ?? null);
        $known = $fid && !in_array($fid, $seen, true) ? $oldFlights[$fid] ?? null : null;
        $fid = $known ? $fid : code(6);
        $seen[] = $fid;
        $players = [];
        foreach (items($f['players'] ?? null, 1, 4, "Spieler ($nr)") as $j => $p) {
            $name = text($p['name'] ?? null, 60, "Name ($nr, Spieler " . ($j + 1) . ')');
            if (!in_array($p['tee'] ?? null, $teeIds, true)) fail(422, "$name: Bitte einen Abschlag wählen.");
            $pid = ident($p['id'] ?? null);
            if (!$pid || !in_array($pid, $oldPlayers, true) || in_array($pid, $seen, true)) $pid = code(8);
            $seen[] = $pid;
            $players[] = ['id' => $pid, 'name' => $name, 'hi' => number($p['hi'] ?? null, -10, 54, "Handicap-Index ($name)", false), 'tee' => $p['tee'],
                'team' => $size === 4 ? 1 : number($p['team'] ?? 1, 1, 2, "Team ($name)"), 'gender' => choice($p['gender'] ?? null, ['M', 'W'], "Damen/Herren ($name)")];
        }
        if ($format === 'match' && count($players) % 2) fail(422, "$nr: Das Lochspiel braucht 2 oder 4 Spieler.");
        if (isset($fmt['team'])) {
            [$lo, $hi] = $size === 4 ? [3, 4] : ($size === 2 ? [2, 2] : $fmt['team']);
            $teams = array_column($players, 'team');
            $sizes = [count(array_keys($teams, 1, true)), count(array_keys($teams, 2, true))];
            foreach ($sizes as $s) {
                if ($s && ($s < $lo || $s > $hi)) fail(422, "$nr: Jedes Team braucht " . ($lo === $hi ? $lo : "$lo bis $hi") . ' Spieler.');
            }
            if (($fmt['kind'] === 'match' || $fmt['kind'] === 'aggregate' || $scoring === 'match') && $sizes !== [2, 2]) fail(422, "$nr: Hier spielen zwei Teams mit je 2 Spielern.");
        }
        $flights[] = ['id' => $fid, 'code' => $known['code'] ?? code(12), 'players' => $players];
    }
    if (!preg_match('/^\d{4}-\d\d-\d\d$/D', is_string($d['date'] ?? null) ? $d['date'] : '')) fail(422, FIELD . 'Datum');
    $rd = ['name' => text($d['name'] ?? null, 100, 'Name der Runde'), 'date' => $d['date'], 'format' => $format, 'scoring' => $scoring, 'teamSize' => $size,
        'allowance' => number($d['allowance'] ?? null, 0, 100, 'Vorgabenanteil'), 'holes' => choice($d['holes'] ?? 'all', ['all', 'front', 'back'], 'Löcher'),
        'course' => $course, 'flights' => $flights, 'finished' => $old['finished'] ?? false];
    build_units($rd); // meldet Spieler, deren Index nicht abgedeckt ist
    return $rd;
}

function get_round(string $id, bool $lock = false): array
{
    $r = row('SELECT id,code,json,version,created FROM foremat_rounds WHERE id=?' . ($lock ? for_update() : ''), [$id]) ?? fail(404, 'Runde nicht gefunden.');
    return ['rd' => json_decode($r['json'], true), 'version' => (int)$r['version']] + $r;
}

function store_round(string $id, string $view, array $rd, int $version, int $created): void
{
    put('foremat_rounds', ['id' => $id], ['code' => $view, 'json' => json_encode($rd, JSON_THROW_ON_ERROR), 'version' => $version, 'created' => $created]);
    run('DELETE FROM foremat_flights WHERE round_id=?', [$id]);
    foreach ($rd['flights'] as $f) run('INSERT INTO foremat_flights(code,round_id,flight) VALUES(?,?,?)', [$f['code'], $id, $f['id']]);
}

function change_round(string $id, callable $fn): void
{
    tx(function () use ($id, $fn) {
        $r = get_round($id, true);
        store_round($id, $r['code'], $fn($r['rd']), $r['version'] + 1, (int)$r['created']);
    });
}

// ---------- Live ----------

/* [Runden-ID, Flight-ID oder null] zu einem Flight- oder Zuschauer-Code */
function resolve(string $c): array
{
    if ($r = row('SELECT round_id,flight FROM foremat_flights WHERE code=?', [$c])) return [$r['round_id'], $r['flight']];
    $r = row('SELECT id FROM foremat_rounds WHERE code=?', [$c]) ?? fail(404, 'Diesen Code gibt es nicht.');
    return [$r['id'], null];
}

function flight_index(array $rd, ?string $flight): ?int
{
    $i = array_search($flight, array_column($rd['flights'], 'id'), true);
    return $i === false ? null : $i;
}

function live_state(string $id, ?string $flight, int $known = 0): array
{
    $r = get_round($id); // Version zuerst lesen, dann die Scores: so geht nie eine Änderung verloren
    if ($known === $r['version']) return ['version' => $known, 'same' => true];
    $rd = $r['rd'];
    $units = build_units($rd);
    $scores = [];
    foreach (rows('SELECT unit,hole,strokes FROM foremat_scores WHERE round_id=? AND strokes IS NOT NULL', [$id]) as $s) $scores[$s['unit']][(int)$s['hole']] = (int)$s['strokes'];
    $fi = flight_index($rd, $flight);
    $mine = [];
    foreach ($units as $u) {
        if ($u['flight'] === $fi) $mine[] = ['id' => $u['id'], 'name' => $u['name'], 'ph' => fmt_hcp($u['ph']), 'tee' => $u['teeName'], 'shots' => $u['shots'], 'lengths' => $u['lengths'], 'scores' => (object)($scores[$u['id']] ?? [])];
    }
    $c = $rd['course'];
    return ['version' => $r['version'], 'code' => $r['code'], 'name' => $rd['name'], 'date' => $rd['date'], 'finished' => $rd['finished'], 'format' => FORMATS[$rd['format']]['name'] . ($rd['scoring'] === 'match' ? ' (Lochspiel)' : ''), 'gross' => isset(FORMATS[$rd['format']]['gross']),
        'course' => ['name' => $c['name'], 'country' => $c['country'], 'unit' => $c['unit'], 'holes' => $c['holes']], 'played' => played_holes($rd),
        'flight' => $fi === null ? null : $fi + 1, 'units' => $mine, 'board' => board($rd, $units, $scores)];
}

function save_scores(string $c, array $list): array
{
    [$id, $flight] = resolve($c);
    if (!$flight) fail(403, 'Mit diesem Code kannst du nur zuschauen.');
    tx(function () use ($id, $flight, $list) {
        $rd = get_round($id, true)['rd'];
        if ($rd['finished']) fail(409, 'Die Runde ist abgeschlossen.');
        $fi = flight_index($rd, $flight);
        $allowed = array_column(array_filter(build_units($rd), fn($u) => $u['flight'] === $fi), 'id');
        $played = played_holes($rd);
        foreach ($list as $s) {
            $strokes = isset($s['strokes']) ? number($s['strokes'], 0, 20, 'Schläge') : null;
            // age: Sekunden seit der Eingabe, damit Nachträge aus dem Funkloch nichts Neueres überschreiben
            $ts = microtime(true) - number($s['age'] ?? 0, 0, 1e9, 'Zeit', false);
            if (!in_array($s['unit'] ?? null, $allowed, true) || !in_array($s['hole'] ?? null, $played, true)) continue; // Spieler wurde inzwischen umgesetzt
            $key = ['round_id' => $id, 'unit' => $s['unit'], 'hole' => $s['hole']];
            $old = row('SELECT ts FROM foremat_scores WHERE round_id=? AND unit=? AND hole=?' . for_update(), array_values($key));
            if (!$old || $ts >= (float)$old['ts']) put('foremat_scores', $key, ['strokes' => $strokes, 'ts' => $ts]);
        }
        run('UPDATE foremat_rounds SET version=version+1 WHERE id=?', [$id]);
    });
    return live_state($id, $flight);
}

/* Flight-Code => Anzahl Handys, die sich in den letzten 45 Sekunden gemeldet haben */
function phones_online(): array
{
    return array_column(rows('SELECT code,COUNT(*) AS n FROM foremat_phones WHERE seen>? GROUP BY code', [time() - 45]), 'n', 'code');
}

function admin_state(): array
{
    $on = phones_online();
    $open = [];
    $all = rows('SELECT id,code,json FROM foremat_rounds ORDER BY created DESC');
    foreach ($all as $r) {
        $rd = json_decode($r['json'], true);
        if ($rd['finished']) continue;
        $count = []; // Einheit => eingetragene Löcher
        $played = played_holes($rd);
        foreach (rows('SELECT unit,hole FROM foremat_scores WHERE round_id=? AND strokes IS NOT NULL', [$r['id']]) as $s) {
            if (in_array((int)$s['hole'], $played, true)) $count[$s['unit']] = ($count[$s['unit']] ?? 0) + 1;
        }
        $flights = array_map(fn($f) => ['code' => $f['code'], 'names' => array_column($f['players'], 'name'), 'phones' => (int)($on[$f['code']] ?? 0), 'done' => null], $rd['flights']);
        foreach (build_units($rd) as $u) {
            $n = $count[$u['id']] ?? 0;
            $flights[$u['flight']]['done'] = min($flights[$u['flight']]['done'] ?? $n, $n);
        }
        $open[] = ['id' => $r['id'], 'code' => $r['code'], 'name' => $rd['name'], 'date' => $rd['date'], 'course' => $rd['course']['name'], 'format' => FORMATS[$rd['format']]['name'], 'holes' => count($played), 'flights' => $flights];
    }
    return ['open' => $open, 'rounds' => count($all), 'courses' => (int)row('SELECT COUNT(*) AS n FROM foremat_courses')['n'],
        'devices' => (int)row('SELECT COUNT(*) AS n FROM foremat_sessions WHERE created>?', [time() - 90 * 86400])['n'], 'pinInConfig' => !empty(config()['pin']), 'claude' => has_claude(), 'mysql' => is_mysql()];
}

// ---------- Verteiler ----------

function handle(string $method, string $a, string $b, string $c): never
{
    $get = $method === 'GET';
    $route = "$method $a" . ($b !== '' ? '/*' : '') . ($c !== '' ? "/$c" : '');
    if ($a !== 'live' && !in_array($route, ['GET me', 'POST setup', 'POST login'], true)) organizer();
    switch ($route) {
        case 'GET me':
            $set = !empty(config()['pin']) || pin_hash_stored();
            out(['organizer' => logged_in(), 'pinSet' => (bool)$set, 'canSetup' => !$set && is_local(), 'shareUrl' => share_url(), 'claude' => has_claude(), 'formats' => FORMATS]);
        case 'POST setup':
            if (!empty(config()['pin']) || pin_hash_stored() || !is_local()) fail(403, 'Die PIN lässt sich nur beim ersten Start direkt an diesem Rechner festlegen.');
            $pin = text(body()['pin'] ?? null, 100, 'PIN');
            if (strlen($pin) < 6) fail(422, 'Die PIN braucht mindestens 6 Zeichen.');
            put('foremat_meta', ['k' => 'pin'], ['v' => password_hash($pin, PASSWORD_DEFAULT)]);
            new_session();
        case 'POST login':
            check_pin(text(body()['pin'] ?? null, 100, 'PIN'));
            new_session();
        case 'GET admin':
            out(admin_state());
        case 'POST pin':
            if (!empty(config()['pin'])) fail(409, 'Auf diesem Server steht die PIN in config.php und wird dort geändert.');
            $d = body();
            $new = text($d['new'] ?? null, 100, 'neue PIN');
            if (strlen($new) < 6) fail(422, 'Die neue PIN braucht mindestens 6 Zeichen.');
            check_pin(text($d['old'] ?? null, 100, 'bisherige PIN'));
            put('foremat_meta', ['k' => 'pin'], ['v' => password_hash($new, PASSWORD_DEFAULT)]);
            run('DELETE FROM foremat_sessions WHERE token<>?', [my_session()]);
            out(['ok' => true]);
        case 'POST logout':
            run('DELETE FROM foremat_sessions WHERE token=?', [my_session()]);
            out(['ok' => true]);
        case 'POST logout-others':
            run('DELETE FROM foremat_sessions WHERE token<>?', [my_session()]);
            out(['ok' => true]);
        case 'GET backup':
            out(['app' => 'Foremat', 'date' => date('c'), 'courses' => array_map(fn($r) => json_decode($r['json'], true), rows('SELECT json FROM foremat_courses')),
                'rounds' => array_map(fn($r) => ['id' => $r['id'], 'code' => $r['code'], 'round' => json_decode($r['json'], true)], rows('SELECT id,code,json FROM foremat_rounds')),
                'scores' => rows('SELECT round_id,unit,hole,strokes FROM foremat_scores')]);
        case 'GET courses':
            $list = array_map(fn($r) => json_decode($r['json'], true), rows('SELECT json FROM foremat_courses'));
            usort($list, fn($x, $y) => strcasecmp($x['name'], $y['name']));
            out($list);
        case 'POST courses':
            out(save_course(body(), code(8)));
        case 'PUT courses/*':
            out(save_course(body(), get_course($b) ? $b : fail(404, 'Platz nicht gefunden.')));
        case 'DELETE courses/*':
            run('DELETE FROM foremat_courses WHERE id=?', [$b]);
            out(['ok' => true]);
        case 'POST import/*':
            require __DIR__ . '/lib/claude.php';
            out(ask_claude($b, $_FILES['file'] ?? []));
        case 'GET rounds':
            out(array_map(function ($r) {
                $rd = json_decode($r['json'], true);
                return ['id' => $r['id'], 'code' => $r['code'], 'name' => $rd['name'], 'date' => $rd['date'], 'course' => $rd['course']['name'], 'format' => FORMATS[$rd['format']]['name'],
                    'finished' => $rd['finished'], 'players' => array_sum(array_map(fn($f) => count($f['players']), $rd['flights']))];
            }, rows('SELECT id,code,json FROM foremat_rounds ORDER BY created DESC')));
        case 'POST rounds':
            $rd = make_round(body());
            $id = code(10);
            tx(fn() => store_round($id, code(6), $rd, 1, time()));
            out(['id' => $id]);
        case 'GET rounds/*':
            $r = get_round($b);
            $on = phones_online();
            $phones = [];
            foreach ($r['rd']['flights'] as $f) $phones[$f['id']] = (int)($on[$f['code']] ?? 0);
            out(['id' => $b, 'code' => $r['code'], 'round' => $r['rd'], 'phones' => $phones,
                'units' => array_map(fn($u) => array_intersect_key($u, array_flip(['name', 'flight', 'ph', 'source', 'teeName'])), build_units($r['rd']))]);
        case 'PUT rounds/*':
            $d = body();
            change_round($b, fn($old) => make_round($d, $old));
            out(['id' => $b]);
        case 'POST rounds/*/finish':
            $done = choice(body()['finished'] ?? null, [true, false], 'Status');
            change_round($b, fn($rd) => ['finished' => $done] + $rd);
            out(['ok' => true]);
        case 'DELETE rounds/*':
            tx(function () use ($b) {
                run('DELETE FROM foremat_phones WHERE code IN (SELECT code FROM foremat_flights WHERE round_id=?)', [$b]);
                foreach (['scores', 'flights'] as $t) run("DELETE FROM foremat_$t WHERE round_id=?", [$b]);
                run('DELETE FROM foremat_rounds WHERE id=?', [$b]);
            });
            out(['ok' => true]);
        case 'GET live/*':
            [$id, $flight] = resolve($b);
            $dev = ident(substr((string)($_GET['d'] ?? ''), 0, 20));
            if ($flight && $dev) {
                $p = row('SELECT seen FROM foremat_phones WHERE code=? AND device=?', [$b, $dev]);
                $few = $p || row('SELECT COUNT(*) AS n FROM foremat_phones WHERE code=?', [$b])['n'] < 50;
                if ($few && (!$p || $p['seen'] < time() - 15)) put('foremat_phones', ['code' => $b, 'device' => $dev], ['seen' => time()]);
            }
            out(live_state($id, $flight, (int)($_GET['v'] ?? 0)));
        case 'POST live/*/scores':
            out(save_scores($b, items(body()['items'] ?? null, 1, 200, 'Scores')));
    }
    fail(404, 'Nicht gefunden.');
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method === 'POST' && in_array($_GET['m'] ?? '', ['PUT', 'DELETE'], true)) $method = $_GET['m'];
    $p = array_pad(explode('/', (string)($_GET['p'] ?? ''), 3), 3, '');
    handle($method, $p[0], $p[0] === 'live' ? strtoupper($p[1]) : $p[1], $p[2]);
} catch (Problem $e) {
    http_response_code($e->getCode() ?: 422);
    out(['detail' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('Foremat: ' . $e);
    http_response_code(500);
    out(['detail' => $e instanceof PDOException ? 'Die Datenbank ist nicht erreichbar. Bitte die Angaben in config.php prüfen.' : 'Auf dem Server ist ein Fehler aufgetreten.']);
}
