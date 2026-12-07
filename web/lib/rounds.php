<?php
/* Turniere: Einstellungen, Einladung, Kader, Flights, Start und Live-Scoring.
   Ablauf: Entwurf (started=false) -> live (started) -> beendet (finished) */
declare(strict_types=1);

// ---------- Laden und Speichern ----------

function get_round(string $id, bool $lock = false): array
{
    $r = row('SELECT * FROM foremat_rounds WHERE id=?' . ($lock ? for_update() : ''), [$id]) ?? fail(404, 'Turnier nicht gefunden.');
    return ['rd' => json_decode($r['json'], true), 'version' => (int)$r['version']] + $r;
}

/* Organisatoren sehen nur ihre eigenen Turniere, der Admin alle. */
function my_round(string $id, bool $lock = false): array
{
    $me = need_user();
    $r = get_round($id, $lock);
    return $me['role'] === 'admin' || $r['owner'] === $me['id'] ? $r : fail(404, 'Turnier nicht gefunden.');
}

function state_of(array $rd): string
{
    return $rd['finished'] ? 'done' : ($rd['started'] ? 'live' : 'draft');
}

function save_round(string $id, array $rd): void
{
    if ($rd['started']) check_ready($rd);
    run('UPDATE foremat_rounds SET json=?, version=version+1 WHERE id=?', [json_encode($rd, JSON_THROW_ON_ERROR), $id]);
    run('DELETE FROM foremat_flights WHERE round_id=?', [$id]);
    foreach ($rd['flights'] as $f) run('INSERT INTO foremat_flights(code,round_id,flight) VALUES(?,?,?)', [$f['code'], $id, $f['id']]);
}

function change_round(string $id, callable $fn): never
{
    tx(fn() => save_round($id, $fn(my_round($id, true)['rd'])));
    out(['id' => $id]);
}

function delete_round(string $id): void
{
    run('DELETE FROM foremat_phones WHERE code IN (SELECT code FROM foremat_flights WHERE round_id=?)', [$id]);
    foreach (['scores', 'flights', 'squad'] as $t) run("DELETE FROM foremat_$t WHERE round_id=?", [$id]);
    run('DELETE FROM foremat_rounds WHERE id=?', [$id]);
}

// ---------- Einstellungen ----------

function default_tee(array $course, string $gender): string
{
    foreach ($course['tees'] as $t) { // üblich sind Gelb für Herren und Rot für Damen
        if ($t['gender'] === $gender && strtolower($t['name']) === ($gender === 'W' ? 'rot' : 'gelb')) return $t['id'];
    }
    foreach ([$gender, null] as $g) {
        foreach ($course['tees'] as $t) if ($t['gender'] === $g) return $t['id'];
    }
    return $course['tees'][0]['id'];
}

function default_team(array $rd, int $i): int
{
    return $rd['teamSize'] === 4 || $i < 2 ? 1 : 2;
}

function settings(array $d, ?array $old = null): array
{
    $format = is_string($d['format'] ?? null) && isset(FORMATS[$d['format']]) ? $d['format'] : fail(422, 'Bitte eine Spielform wählen.');
    $fmt = FORMATS[$format];
    $cid = is_string($d['course'] ?? null) ? $d['course'] : '';
    $course = get_course($cid) ?? ($old && $old['course']['id'] === $cid ? $old['course'] : fail(422, 'Bitte einen Golfplatz wählen.'));
    if (!preg_match('/^\d{4}-\d\d-\d\d$/D', is_string($d['date'] ?? null) ? $d['date'] : '')) fail(422, FIELD . 'Datum');
    $rd = ['name' => text($d['name'] ?? null, 100, 'Name des Turniers'), 'date' => $d['date'], 'format' => $format,
        'scoring' => is_array($fmt['scoring'] ?? null) ? choice($d['scoring'] ?? null, $fmt['scoring'], 'Zählweise') : 'stableford',
        'teamSize' => isset($fmt['sizes']) ? choice($d['teamSize'] ?? null, array_keys($fmt['sizes']), 'Teamgröße') : null,
        'allowance' => number($d['allowance'] ?? null, 0, 100, 'Vorgabenanteil'), 'holes' => choice($d['holes'] ?? 'all', ['all', 'front', 'back'], 'Löcher'),
        'course' => $course, 'flights' => $old['flights'] ?? [], 'started' => $old['started'] ?? false, 'finished' => $old['finished'] ?? false];
    $teams = $old && ($old['format'] !== $format || $old['teamSize'] !== $rd['teamSize']);
    $tees = array_column($course['tees'], 'id');
    foreach ($rd['flights'] as &$f) {
        foreach ($f['players'] as $i => &$p) {
            if (!in_array($p['tee'], $tees, true)) $p['tee'] = default_tee($course, $p['gender']);
            if ($teams) $p['team'] = default_team($rd, $i);
        }
        unset($p);
    }
    return $rd;
}

function create_round(array $d): never
{
    $rd = settings($d);
    $id = code(10);
    run('INSERT INTO foremat_rounds(id,code,json,version,created,owner,invite) VALUES(?,?,?,1,?,?,?)', [$id, code(6), json_encode($rd, JSON_THROW_ON_ERROR), time(), need_user()['id'], code(12)]);
    out(['id' => $id]);
}

/* Prüft, ob die Aufstellung zur Spielform passt. */
function check_ready(array $rd): void
{
    if (!$rd['flights']) fail(422, 'Bitte teile zuerst Spieler aus dem Kader in Flights ein.');
    $fmt = FORMATS[$rd['format']];
    foreach ($rd['flights'] as $i => $f) {
        $nr = 'Flight ' . ($i + 1);
        $teams = array_column($f['players'], 'team');
        if ($rd['format'] === 'match' && count($teams) % 2) fail(422, "$nr: Das Lochspiel braucht 2 oder 4 Spieler.");
        if (!isset($fmt['team'])) continue;
        [$lo, $hi] = $rd['teamSize'] === 4 ? [3, 4] : ($rd['teamSize'] === 2 ? [2, 2] : $fmt['team']);
        $sizes = [count(array_keys($teams, 1, true)), count(array_keys($teams, 2, true))];
        foreach ($sizes as $s) {
            if ($s && ($s < $lo || $s > $hi)) fail(422, "$nr: Jedes Team braucht " . ($lo === $hi ? $lo : "$lo bis $hi") . ' Spieler.');
        }
        if (in_array(kind_of($rd), ['match', 'aggregate'], true) && $sizes !== [2, 2]) fail(422, "$nr: Hier spielen zwei Teams mit je 2 Spielern.");
    }
    build_units($rd); // meldet Spieler, deren Index nicht abgedeckt ist
}

// ---------- Kader und Flights ----------

function squad(string $id): array
{
    return array_map(fn($p) => ['hi' => (float)$p['hi']] + $p, rows('SELECT id,name,email,hi,gender,created FROM foremat_squad WHERE round_id=? ORDER BY created,name', [$id]));
}

function player_fields(array $d): array
{
    $name = text($d['name'] ?? null, 60, 'Name');
    return ['name' => $name, 'hi' => hcpi($d['hi'] ?? null), 'gender' => choice($d['gender'] ?? null, ['M', 'W'], "Damen/Herren ($name)")];
}

function hcpi(mixed $v): float
{
    return round(number($v, -10, 54, 'Handicap-Index (bis 54)', false), 1);
}

function add_player(string $round, array $p, ?string $email): array
{
    if (row('SELECT COUNT(*) AS n FROM foremat_squad WHERE round_id=?', [$round])['n'] >= 160) fail(409, 'Der Kader ist voll (160 Spieler).');
    if ($email && row('SELECT id FROM foremat_squad WHERE round_id=? AND email=?', [$round, $email])) fail(409, 'Diese E-Mail-Adresse ist schon im Kader.');
    $p += ['id' => code(8), 'round_id' => $round, 'email' => $email, 'secret' => bin2hex(random_bytes(16)), 'created' => time()];
    put('foremat_squad', ['id' => $p['id']], array_diff_key($p, ['id' => 1]));
    return $p;
}

/* Übernimmt geänderte Spielerdaten in die Aufstellung. */
function sync_player(array $rd, string $pid, array $new): array
{
    foreach ($rd['flights'] as &$f) {
        foreach ($f['players'] as &$p) {
            if ($p['id'] !== $pid) continue;
            if (($new['gender'] ?? $p['gender']) !== $p['gender']) $p['tee'] = default_tee($rd['course'], $new['gender']);
            $p = array_intersect_key($new, ['name' => 1, 'hi' => 1, 'gender' => 1]) + $p;
        }
        unset($p);
    }
    return $rd;
}

/* Organisator ergänzt oder ändert einen Spieler. */
function save_player(string $id, array $d): never
{
    tx(function () use ($id, $d) {
        $r = my_round($id, true);
        $p = player_fields($d);
        $mail = trim((string)(is_string($d['email'] ?? null) ? $d['email'] : '')) === '' ? null : email($d['email']);
        $pid = ident($d['id'] ?? null);
        if (!$pid) {
            add_player($id, $p, $mail);
            return;
        }
        if (!row('SELECT id FROM foremat_squad WHERE id=? AND round_id=?', [$pid, $id])) fail(404, 'Spieler nicht gefunden.');
        if ($mail && row('SELECT id FROM foremat_squad WHERE round_id=? AND email=? AND id<>?', [$id, $mail, $pid])) fail(409, 'Diese E-Mail-Adresse ist schon im Kader.');
        run('UPDATE foremat_squad SET name=?, hi=?, gender=?, email=? WHERE id=?', [$p['name'], $p['hi'], $p['gender'], $mail, $pid]);
        save_round($id, sync_player($r['rd'], $pid, $p));
    });
    out(['ok' => true]);
}

function remove_player(string $id, array $d): never
{
    tx(function () use ($id, $d) {
        $rd = my_round($id, true)['rd'];
        $pid = ident($d['id'] ?? null) ?? fail(404, 'Spieler nicht gefunden.');
        foreach ($rd['flights'] as &$f) $f['players'] = array_values(array_filter($f['players'], fn($p) => $p['id'] !== $pid));
        unset($f);
        $rd['flights'] = array_values(array_filter($rd['flights'], fn($f) => $f['players']));
        run('DELETE FROM foremat_squad WHERE id=? AND round_id=?', [$pid, $id]);
        run('DELETE FROM foremat_scores WHERE round_id=? AND unit=?', [$id, $pid]);
        save_round($id, $rd);
    });
    out(['ok' => true]);
}

/* Speichert die Einteilung: [{id?, players: [{id, tee?, team?}]}] */
function save_flights(string $id, array $d): never
{
    tx(function () use ($id, $d) {
        $rd = my_round($id, true)['rd'];
        if ($rd['finished']) fail(409, 'Das Turnier ist beendet.');
        $people = array_column(squad($id), null, 'id');
        $old = array_column($rd['flights'], null, 'id');
        $tees = array_column($rd['course']['tees'], 'id');
        $used = $flights = [];
        foreach (items($d['flights'] ?? null, 0, 40, 'Flights') as $i => $f) {
            $fid = ident($f['id'] ?? null);
            $known = $fid ? $old[$fid] ?? null : null;
            unset($old[$fid ?? '']); // jede Flight-ID nur einmal
            $players = [];
            foreach (items($f['players'] ?? null, 1, 4, 'Flight ' . ($i + 1) . ' (1 bis 4 Spieler)') as $j => $p) {
                $pid = ident($p['id'] ?? null) ?? '';
                if (!isset($people[$pid]) || isset($used[$pid])) fail(422, 'Ein Spieler ist nicht mehr im Kader oder doppelt eingeteilt. Bitte lade die Seite neu.');
                $used[$pid] = true;
                $players[] = array_intersect_key($people[$pid], ['id' => 1, 'name' => 1, 'hi' => 1, 'gender' => 1])
                    + ['tee' => in_array($p['tee'] ?? null, $tees, true) ? $p['tee'] : default_tee($rd['course'], $people[$pid]['gender']),
                        'team' => $rd['teamSize'] === 4 ? 1 : (in_array($p['team'] ?? null, [1, 2], true) ? $p['team'] : default_team($rd, $j))];
            }
            $flights[] = ['id' => $known['id'] ?? code(6), 'code' => $known['code'] ?? code(12), 'players' => $players];
        }
        save_round($id, ['flights' => $flights] + $rd);
    });
    out(['ok' => true]);
}

function set_state(string $id, string $what): never
{
    change_round($id, function ($rd) use ($what) {
        $was = state_of($rd);
        if ($what === 'start' && $was === 'draft') return ['started' => true] + $rd; // save_round prüft die Aufstellung
        if ($what === 'finish' && $was === 'live') return ['finished' => true] + $rd;
        if ($what === 'reopen' && $was === 'done') return ['finished' => false] + $rd;
        fail(409, 'Das ist im aktuellen Stand des Turniers nicht möglich. Bitte lade die Seite neu.');
    });
}

// ---------- Übersichten ----------

/* Flight-Code => Anzahl Handys, die sich in den letzten 45 Sekunden gemeldet haben */
function phones_online(): array
{
    return array_column(rows('SELECT code,COUNT(*) AS n FROM foremat_phones WHERE seen>? GROUP BY code', [time() - 45]), 'n', 'code');
}

function list_rounds(): array
{
    $me = need_user();
    $sql = 'SELECT r.id,r.code,r.json,u.name AS owner_name,(SELECT COUNT(*) FROM foremat_squad s WHERE s.round_id=r.id) AS n FROM foremat_rounds r LEFT JOIN foremat_users u ON u.id=r.owner';
    $list = $me['role'] === 'admin' ? rows("$sql ORDER BY r.created DESC") : rows("$sql WHERE r.owner=? ORDER BY r.created DESC", [$me['id']]);
    return array_map(function ($r) {
        $rd = json_decode($r['json'], true);
        return ['id' => $r['id'], 'code' => $r['code'], 'name' => $rd['name'], 'date' => $rd['date'], 'course' => $rd['course']['name'], 'format' => FORMATS[$rd['format']]['name'],
            'state' => state_of($rd), 'players' => (int)$r['n'], 'owner' => $r['owner_name'] ?? 'Admin'];
    }, $list);
}

function show_round(string $id): array
{
    $r = my_round($id);
    $rd = $r['rd'];
    $on = phones_online();
    $count = []; // Einheit => eingetragene Löcher
    $played = played_holes($rd);
    foreach (rows('SELECT unit,hole FROM foremat_scores WHERE round_id=? AND strokes IS NOT NULL', [$id]) as $s) {
        if (in_array((int)$s['hole'], $played, true)) $count[$s['unit']] = ($count[$s['unit']] ?? 0) + 1;
    }
    $status = [];
    foreach ($rd['flights'] as $f) $status[] = ['phones' => (int)($on[$f['code']] ?? 0), 'done' => null, 'units' => []];
    $problem = null;
    try {
        check_ready($rd);
        foreach (build_units($rd) as $u) {
            $s = &$status[$u['flight']];
            $n = $count[$u['id']] ?? 0;
            $s['done'] = min($s['done'] ?? $n, $n);
            $s['units'][] = ['name' => $u['name'], 'ph' => $u['ph'], 'source' => $u['source'], 'tee' => $u['teeName']];
            unset($s);
        }
    } catch (Problem $e) {
        $problem = $e->getMessage();
    }
    return ['id' => $id, 'code' => $r['code'], 'invite' => $r['invite'], 'state' => state_of($rd), 'round' => $rd, 'squad' => squad($id), 'status' => $status, 'problem' => $problem, 'holes' => count($played)];
}

function admin_state(): array
{
    $users = rows('SELECT u.id,u.name,u.email,u.verified,u.blocked,u.created,(SELECT COUNT(*) FROM foremat_rounds r WHERE r.owner=u.id) AS rounds FROM foremat_users u ORDER BY u.created DESC');
    return ['rounds' => list_rounds(), 'users' => $users, 'courses' => (int)row('SELECT COUNT(*) AS n FROM foremat_courses')['n'],
        'devices' => (int)row('SELECT COUNT(*) AS n FROM foremat_sessions WHERE user_id IS NULL AND created>?', [time() - SESSION_DAYS * 86400])['n'],
        'pinInConfig' => !empty(config()['pin']), 'claude' => has_claude(), 'mysql' => is_mysql(), 'mail' => mail_on()];
}

// ---------- Einladung ----------

function invited(string $code): array
{
    $r = row('SELECT id FROM foremat_rounds WHERE invite=?', [$code]) ?? fail(404, 'Diese Einladung gibt es nicht mehr.');
    return get_round($r['id']);
}

function invited_player(array $r): ?array
{
    $s = $_SERVER['HTTP_X_PLAYER'] ?? '';
    return $s === '' ? null : row('SELECT * FROM foremat_squad WHERE round_id=? AND secret=?', [$r['id'], $s]);
}

function invite_state(array $r, ?array $p): array
{
    $rd = $r['rd'];
    $owner = $r['owner'] ? row('SELECT name FROM foremat_users WHERE id=?', [$r['owner']]) : null;
    $out = ['name' => $rd['name'], 'date' => $rd['date'], 'course' => $rd['course']['name'], 'country' => $rd['course']['country'], 'format' => FORMATS[$rd['format']]['name'], 'info' => FORMATS[$rd['format']]['info'],
        'organizer' => $owner['name'] ?? null, 'state' => state_of($rd), 'me' => null];
    if (!$p) return $out;
    $out['me'] = ['name' => $p['name'], 'hi' => (float)$p['hi'], 'flight' => null];
    foreach ($rd['flights'] as $i => $f) {
        if (in_array($p['id'], array_column($f['players'], 'id'), true)) {
            $out['me'] = ['flight' => $i + 1, 'mates' => array_column($f['players'], 'name'), 'scorer' => $rd['started'] ? $f['code'] : null] + $out['me'];
        }
    }
    return $out + ['code' => $r['code']];
}

/* Neue Anmeldung oder erneutes Anmelden mit derselben E-Mail und demselben HCPI. */
function join_round(string $code, array $d): never
{
    $r = invited($code);
    $mail = email($d['email'] ?? null);
    $hi = hcpi($d['hi'] ?? null);
    $try = throttle("join:{$r['id']}:$mail", 8, 900);
    $old = row('SELECT * FROM foremat_squad WHERE round_id=? AND email=?', [$r['id'], $mail]);
    if ($old) {
        if (abs((float)$old['hi'] - $hi) > .01) fail(403, 'Diese E-Mail-Adresse ist schon angemeldet, aber mit einem anderen HCPI. Gib den HCPI von deiner Anmeldung ein oder frag den Organisator.');
        forgive($try);
        out(['secret' => $old['secret']]);
    }
    if (state_of($r['rd']) !== 'draft') fail(409, 'Das Turnier läuft schon oder ist beendet. Neue Anmeldungen nimmt nur noch der Organisator vor.');
    if (trim((string)(is_string($d['name'] ?? null) ? $d['name'] : '')) === '') fail(422, 'Du bist noch nicht angemeldet. Bitte gib auch deinen Namen ein.');
    $p = player_fields($d);
    if (($d['consent'] ?? null) !== true) fail(422, 'Bitte stimme der Speicherung deiner Daten zu.');
    throttle('join-ip:' . ip(), 60, 3600);
    $new = null;
    tx(function () use ($r, $p, $mail, &$new) {
        get_round($r['id'], true); // Sperre gegen doppelte Anmeldung
        $new = add_player($r['id'], $p, $mail);
    });
    out(['secret' => $new['secret']]);
}

/* Spieler aktualisiert vor dem Start seinen HCPI oder meldet sich ab. */
function update_self(string $code, array $d): never
{
    $id = invited($code)['id'];
    tx(function () use ($id, $d) {
        $r = get_round($id, true);
        $p = invited_player($r) ?? fail(401, 'Bitte melde dich noch einmal an.');
        if (state_of($r['rd']) !== 'draft') fail(409, 'Das Turnier hat schon begonnen. Bitte wende dich an den Organisator.');
        if (($d['leave'] ?? false) === true) {
            run('DELETE FROM foremat_squad WHERE id=?', [$p['id']]);
            $rd = $r['rd'];
            foreach ($rd['flights'] as &$f) $f['players'] = array_values(array_filter($f['players'], fn($x) => $x['id'] !== $p['id']));
            unset($f);
            save_round($id, ['flights' => array_values(array_filter($rd['flights'], fn($f) => $f['players']))] + $rd);
            return;
        }
        $hi = hcpi($d['hi'] ?? null);
        run('UPDATE foremat_squad SET hi=? WHERE id=?', [$hi, $p['id']]);
        save_round($id, sync_player($r['rd'], $p['id'], ['hi' => $hi]));
    });
    out(['ok' => true]);
}

// ---------- Live ----------

/* [Turnier-ID, Flight-ID oder null] zu einem Flight- oder Zuschauer-Code */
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

function seen_phone(string $code, string $device): void
{
    $p = row('SELECT seen FROM foremat_phones WHERE code=? AND device=?', [$code, $device]);
    $few = $p || row('SELECT COUNT(*) AS n FROM foremat_phones WHERE code=?', [$code])['n'] < 50;
    if ($few && (!$p || $p['seen'] < time() - 15)) put('foremat_phones', ['code' => $code, 'device' => $device], ['seen' => time()]);
}

function live_state(string $id, ?string $flight, int $known = 0): array
{
    $r = get_round($id); // Version zuerst lesen, dann die Scores: so geht nie eine Änderung verloren
    if ($known === $r['version']) return ['version' => $known, 'same' => true];
    $rd = $r['rd'];
    $c = $rd['course'];
    $fi = flight_index($rd, $flight);
    $out = ['version' => $r['version'], 'code' => $r['code'], 'name' => $rd['name'], 'date' => $rd['date'], 'state' => state_of($rd), 'finished' => $rd['finished'],
        'format' => FORMATS[$rd['format']]['name'] . ($rd['scoring'] === 'match' ? ' (Lochspiel)' : ''), 'gross' => isset(FORMATS[$rd['format']]['gross']),
        'course' => ['name' => $c['name'], 'country' => $c['country'], 'unit' => $c['unit'], 'holes' => $c['holes']], 'played' => played_holes($rd),
        'flight' => $fi === null ? null : $fi + 1, 'units' => [], 'board' => null];
    if (!$rd['started']) return $out + ['lineup' => array_map(fn($f) => array_column($f['players'], 'name'), $rd['flights'])];
    $units = build_units($rd);
    $scores = [];
    foreach (rows('SELECT unit,hole,strokes FROM foremat_scores WHERE round_id=? AND strokes IS NOT NULL', [$id]) as $s) $scores[$s['unit']][(int)$s['hole']] = (int)$s['strokes'];
    foreach ($units as $u) {
        if ($u['flight'] === $fi) $out['units'][] = ['id' => $u['id'], 'name' => $u['name'], 'ph' => fmt_hcp($u['ph']), 'tee' => $u['teeName'], 'shots' => $u['shots'], 'lengths' => $u['lengths'], 'scores' => (object)($scores[$u['id']] ?? [])];
    }
    return ['board' => board($rd, $units, $scores)] + $out;
}

function save_scores(string $c, array $list): array
{
    [$id, $flight] = resolve($c);
    if (!$flight) fail(403, 'Mit diesem Code kannst du nur zuschauen.');
    tx(function () use ($id, $flight, $list) {
        $rd = get_round($id, true)['rd'];
        if (!$rd['started']) fail(409, 'Das Turnier ist noch nicht gestartet.');
        if ($rd['finished']) fail(409, 'Das Turnier ist beendet.');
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
