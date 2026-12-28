<?php
/* Turniere: Einstellungen, Einladung, Kader, Flights, Start und Live-Scoring.
   Ein Turnier kann mehrere Tage haben: Jeder Tag ist ein eigener Eintrag mit Platz, Spielform, Flights und Scores.
   Kader, Einladung und Logo hängen am zuerst angelegten Tag (root).
   Ablauf je Tag: Entwurf (started=false) -> live (started) -> beendet (finished) */
declare(strict_types=1);

/* Zählspiel: so viele Schläge zählt ein gestrichenes Loch, mehr zählt kein Loch. Auch in static/live.js eintragen. */
const MAX_SCORE = 10;

// ---------- Laden und Speichern ----------

function get_round(string $id, bool $lock = false): array
{
    $r = row('SELECT * FROM foremat_rounds WHERE id=?' . ($lock ? for_update() : ''), [$id]) ?? fail(404, 'Turnier nicht gefunden.');
    $rd = json_decode($r['json'], true) + ['maxScore' => MAX_SCORE];
    return ['rd' => with_squad_hi($rd, squad_hi($r['parent'] ?: $r['id'])), 'version' => (int)$r['version']] + $r;
}

/* Der HCPI im Kader gilt: die Kopie im Flight wird beim Lesen auf den Kaderwert gebracht, damit eine Vorgabe nie veraltet. */
function squad_hi(string $root): array
{
    return array_column(rows('SELECT id,hi FROM foremat_squad WHERE round_id=?', [$root]), 'hi', 'id');
}

function with_squad_hi(array $rd, array $hi): array
{
    foreach ($rd['flights'] ?? [] as $fk => $f) foreach ($f['players'] as $pk => $p) {
        if (isset($hi[$p['id']])) $rd['flights'][$fk]['players'][$pk]['hi'] = (float)$hi[$p['id']];
    }
    return $rd;
}

/* Organisatoren sehen nur ihre eigenen Turniere und die, für die der Admin sie als 2. Organisator benannt hat; der Admin sieht alle. */
function my_round(string $id, bool $lock = false): array
{
    $me = need_user();
    $r = get_round($id, $lock);
    return can_manage($r, $me) ? $r : fail(404, 'Turnier nicht gefunden.');
}

/* 2. Organisator: ein Spieler aus dem Kader, den der Admin benennt. Er verwaltet das Turnier mit seinem eigenen Foremat-Konto,
   das auf dieselbe E-Mail-Adresse lautet wie sein Eintrag im Kader. Die Anmeldung als Spieler (E-Mail und HCPI) reicht dafür nicht.
   Gespeichert in foremat_meta unter 'cohost:<Turnier>' = Id im Kader. */
function co_host(string $root, int $n = 2): ?array
{
    $pid = row('SELECT v FROM foremat_meta WHERE k=?', [$n === 3 ? "cohost3:$root" : "cohost:$root"])['v'] ?? null;
    return $pid === null ? null : row('SELECT id,name,email FROM foremat_squad WHERE round_id=? AND id=?', [$root, $pid]);
}

/* 2. oder 3. Organisator für die Anzeige: Name und ob es schon ein Konto gibt */
function cohost_info(string $root, int $n = 2): ?array
{
    $c = co_host($root, $n);
    return $c ? ['id' => $c['id'], 'name' => $c['name'], 'account' => (bool)row('SELECT 1 AS x FROM foremat_users WHERE email=? AND verified=1 AND blocked=0', [$c['email']])] : null;
}

function is_co_host(array $r, ?array $u): bool
{
    if (!$u || $u['role'] !== 'org') return false;
    $root = $r['parent'] ?? $r['id'];
    foreach ([2, 3] as $n) {
        $c = co_host($root, $n);
        if ($c !== null && $c['email'] !== null && $c['email'] === $u['email']) return true;
    }
    return false;
}

function can_manage(array $r, ?array $u): bool
{
    return $u && ($u['role'] === 'admin' || $u['id'] === $r['owner'] || is_co_host($r, $u));
}

/* Nur der Admin benennt den 2. oder 3. Organisator oder nimmt ihn zurück ({player: Id im Kader oder null, slot: 2|3}) */
function set_co_host(string $id, array $d): never
{
    need_admin();
    $root = root_id(get_round($id));
    $n = ($d['slot'] ?? 2) === 3 ? 3 : 2;
    $key = $n === 3 ? "cohost3:$root" : "cohost:$root";
    $pid = ($d['player'] ?? null) === null ? null : (ident($d['player']) ?? fail(404, 'Spieler nicht gefunden.'));
    if ($pid !== null) {
        $p = row('SELECT email FROM foremat_squad WHERE round_id=? AND id=?', [$root, $pid]) ?? fail(404, 'Spieler nicht gefunden.');
        if ($p['email'] === null) fail(422, "Für den $n. Organisator braucht es eine E-Mail-Adresse im Kader. Trag sie zuerst unter „Ändern“ ein.");
        if ($p['email'] === host_mail($root)) fail(409, 'Dieser Spieler ist schon der Organisator.');
        $other = co_host($root, $n === 3 ? 2 : 3);
        if ($other && (string)$other['id'] === (string)$pid) fail(409, 'Dieser Spieler ist schon ' . ($n === 3 ? '2.' : '3.') . ' Organisator.');
        put('foremat_meta', ['k' => $key], ['v' => $pid]);
    } else run('DELETE FROM foremat_meta WHERE k=?', [$key]);
    run('UPDATE foremat_rounds SET version=version+1 WHERE id=? OR parent=?', [$root, $root]);
    out(['ok' => true]);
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

function root_id(array $r): string
{
    return $r['parent'] ?: $r['id'];
}

/* Alle Tage eines Turniers in zeitlicher Reihenfolge */
function days(string $root, bool $lock = false): array
{
    $list = array_map(fn($r) => ['rd' => json_decode($r['json'], true) + ['maxScore' => MAX_SCORE], 'version' => (int)$r['version']] + $r, rows('SELECT * FROM foremat_rounds WHERE id=? OR parent=?' . ($lock ? for_update() : ''), [$root, $root]));
    foreach ($list as &$d) $d['rd'] += ['counts' => kind_of($d['rd']) === 'single', 'netClasses' => false, 'netJoint' => $d['rd']['netClasses'] ?? false, 'grossJoint' => false, 'noDouble' => false, 'tiebreak' => '']; // Turniere aus älteren Versionen
    unset($d);
    $hi = squad_hi($root);
    foreach ($list as $k => $x) $list[$k]['rd'] = with_squad_hi($x['rd'], $hi);
    usort($list, fn($a, $b) => [$a['rd']['date'], (int)$a['created'], $a['id']] <=> [$b['rd']['date'], (int)$b['created'], $b['id']]);
    return $list;
}

/* draft = noch kein Tag begonnen, live = ein Tag läuft, pause = nächster Tag folgt, done = alle Tage beendet */
function state_all(array $days): string
{
    $s = array_map(fn($d) => state_of($d['rd']), $days);
    return in_array('live', $s, true) ? 'live' : (!in_array('draft', $s, true) ? 'done' : (in_array('done', $s, true) ? 'pause' : 'draft'));
}

/* Tag für Zuschauer (laufend, sonst zuletzt beendet) oder für Spieler (laufend, sonst der nächste) */
function pick_day(array $days, bool $player): array
{
    $by = fn($s) => array_values(array_filter($days, fn($d) => state_of($d['rd']) === $s));
    $live = $by('live');
    $done = $by('done');
    $draft = $by('draft');
    return $live[0] ?? ($player ? $draft[0] ?? end($done) : ($done ? end($done) : $draft[0]));
}

function day_list(array $days): array
{
    return array_map(fn($d, $i) => ['id' => $d['id'], 'nr' => $i + 1, 'code' => $d['code'], 'date' => $d['rd']['date'], 'state' => state_of($d['rd']), 'course' => $d['rd']['course']['name'], 'start' => start_of($d['rd']),
        'format' => format_name($d['rd']), 'formatKey' => $d['rd']['variant'] ?? $d['rd']['format'], 'formatBase' => $d['rd']['format'], 'counts' => $d['rd']['counts'] ?? false], $days, array_keys($days));
}

function delete_round(string $id): void
{
    foreach (rows('SELECT id FROM foremat_rounds WHERE parent=?', [$id]) as $d) delete_round($d['id']);
    run('DELETE FROM foremat_phones WHERE code IN (SELECT code FROM foremat_flights WHERE round_id=?)', [$id]);
    foreach (['scores', 'flights', 'squad', 'cards', 'logos', 'push', 'reports'] as $t) run("DELETE FROM foremat_$t WHERE round_id=?", [$id]);
    run('DELETE FROM foremat_logos WHERE round_id=?', ["icon-$id"]);
    run('DELETE FROM foremat_rounds WHERE id=?', [$id]);
    run('DELETE FROM foremat_meta WHERE k IN (?,?)', ["cohost:$id", "cohost3:$id"]);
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
    return ($rd['teamSize'] ?? 0) >= 3 || $i < 2 ? 1 : 2; // ab 3 Spielern je Team ist der Flight ein Team
}

function settings(array $d, ?array $old = null): array
{
    // Spielform: fest programmiert oder eine eigene des Admins, die nach einer festen rechnet
    $key = is_string($d['format'] ?? null) ? $d['format'] : '';
    $was = $old ? $old['variant'] ?? $old['format'] : null;
    $e = format_entry($key) ?? (isset(FORMATS[$key]) ? ['key' => $key, 'base' => $key, 'custom' => false, 'off' => false] // vorbereitete Spielformen, im Formular ausgeblendet
        : ($key === $was ? ['key' => $key, 'base' => $old['format'], 'custom' => false, 'off' => false] : fail(422, 'Bitte eine Spielform wählen.'))); // bisherige Spielform bleibt, auch wenn es sie nicht mehr gibt
    if ($e['off'] && $key !== $was) fail(422, 'Diese Spielform ist abgeschaltet. Bitte eine andere wählen.');
    $format = $e['base'];
    $fmt = FORMATS[$format];
    if (!empty($e['custom'])) {
        if ($e['scoring']) $fmt['scoring'] = $e['scoring'];
        if ($e['teamSize']) $fmt['sizes'] = [$e['teamSize'] => $fmt['sizes'][$e['teamSize']]];
    }
    $cid = is_string($d['course'] ?? null) ? $d['course'] : '';
    $course = get_course($cid) ?? ($old && $old['course']['id'] === $cid ? $old['course'] : fail(422, 'Bitte einen Golfplatz wählen.'));
    if (!preg_match('/^\d{4}-\d\d-\d\d$/D', is_string($d['date'] ?? null) ? $d['date'] : '')) fail(422, FIELD . 'Datum');
    $rd = ['name' => text($d['name'] ?? null, 100, 'Name des Turniers'), 'loginCode' => login_code($d['loginCode'] ?? null, $old['loginCode'] ?? null), 'date' => $d['date'], 'format' => $format,
        'scoring' => is_array($fmt['scoring'] ?? null) ? (!empty($d['einzel']) ? 'mixed' : choice($d['scoring'] ?? null, $fmt['scoring'], 'Zählweise')) : 'stableford',
        'teamSize' => isset($fmt['sizes']) ? choice($d['teamSize'] ?? null, array_keys($fmt['sizes']), 'Teamgröße') : null,
        'allowance' => number($d['allowance'] ?? null, 0, 100, 'Vorgabenanteil'), 'holes' => choice($d['holes'] ?? 'all', ['all', 'front', 'back'], 'Löcher'),
        'course' => $course, 'flights' => $old['flights'] ?? [], 'started' => $old['started'] ?? false, 'finished' => $old['finished'] ?? false, 'logo' => $old['logo'] ?? null, 'icon' => $old['icon'] ?? null, 'theme' => $old['theme'] ?? null,
        'hostOut' => $old['hostOut'] ?? false, // Organisator steht im Kader, spielt aber nicht mit
        'netClasses' => (bool)($d['netClasses'] ?? $old['netClasses'] ?? false)];
    // Einzelmatch: Brutto + Netto mit Brutto in Punkten, zusätzlich Putts, Bunker und Strafen je Loch
    $rd['einzel'] = (bool)($d['einzel'] ?? $old['einzel'] ?? false);
    if ($rd['einzel']) {
        if ($format !== 'both') fail(422, 'Einzelmatch gibt es nur mit der Spielform Brutto + Netto.');
        $rd['scoring'] = 'mixed';
    }
    if (!empty($e['custom'])) $rd += ['variant' => $e['key'], 'formatName' => $e['name'], 'formatInfo' => $e['info']];
    elseif ($old && $key === $was && isset($old['variant'])) $rd += array_intersect_key($old, ['variant' => 1, 'formatName' => 1, 'formatInfo' => 1]); // gelöschte eigene Spielform bleibt im Turnier
    $rd['netJoint'] = (bool)($d['netJoint'] ?? $old['netJoint'] ?? $rd['netClasses']); // Damen und Herren gemeinsam in der Netto-Wertung
    // Nettoklassen: 1 bis 3 (nur A, A/B, A/B/C). netLimits null = automatisch gleich große Gruppen, sonst die oberen HCPI-Grenzen von A (und B)
    $rd['netCount'] = choice($d['netCount'] ?? $old['netCount'] ?? 3, [1, 2, 3], 'Anzahl der Nettoklassen');
    $lim = array_key_exists('netLimits', $d) ? $d['netLimits'] : $old['netLimits'] ?? null;
    if ($lim !== null) {
        $lim = array_map(hcpi(...), is_array($lim) && array_is_list($lim) && count($lim) === $rd['netCount'] - 1 ? $lim : fail(422, FIELD . 'HCPI-Grenzen der Nettoklassen'));
        foreach ($lim as $i => $v) if ($i && $v <= $lim[$i - 1]) fail(422, 'Die HCPI-Grenze für Netto B muss höher sein als die für Netto A.');
        if (!$lim) $lim = null; // eine Klasse braucht keine Grenze
    }
    $rd['netLimits'] = $lim;
    // Teamwertung: alle Teilnehmer in 2 oder 3 Teams (0 = keine). teamScore: avg = Durchschnitt, sum = Summe, drop = Summe ohne das schlechteste Ergebnis
    $rd['teamCup'] = choice($d['teamCup'] ?? $old['teamCup'] ?? 0, [0, 2, 3], 'Anzahl der Teams');
    // Flight gegen Flight: jeder Flight ist ein Team, alle Flights spielen gegeneinander. Schließt die Teamwertung aus.
    $rd['flightCup'] = (bool)($d['flightCup'] ?? $old['flightCup'] ?? false);
    if ($rd['flightCup']) $rd['teamCup'] = 0;
    $rd['teamScore'] = choice($d['teamScore'] ?? $old['teamScore'] ?? 'avg', ['avg', 'sum', 'drop'], 'Teamwertung');
    // Teams heißen nach ihrer Farbe (Team Blau, Team Rot …), jede Farbe nur einmal
    $cols = $d['teamColors'] ?? $old['teamColors'] ?? [];
    if (!is_array($cols) || !array_is_list($cols)) fail(422, FIELD . 'Teamfarben');
    $cols = array_slice(array_merge($cols, array_values(array_diff(array_keys(TEAM_COLORS), $cols))), 0, $rd['teamCup']);
    foreach ($cols as $c) choice($c, array_keys(TEAM_COLORS), 'Teamfarbe');
    if (count(array_unique($cols)) !== count($cols)) fail(422, 'Jedes Team braucht eine eigene Farbe.');
    $rd['teamColors'] = $cols;
    $rd['grossJoint'] = (bool)($d['grossJoint'] ?? $old['grossJoint'] ?? false); // ebenso für Brutto
    $rd['noDouble'] = (bool)($d['noDouble'] ?? $old['noDouble'] ?? false); // Brutto vor Netto: kein Nettopreis für Bruttosieger
    $rd['tiebreak'] = !empty(FORMATS[$rd['format']]['blind']) ? 'last' : choice($d['tiebreak'] ?? $old['tiebreak'] ?? '', ['', 'hard', 'last'], 'Stechen'); // Blind-Partner: Countback immer über die letzten Löcher
    $rd['description'] = is_string($d['description'] ?? null) ? mb_substr(trim($d['description']), 0, 3000) : (string)($old['description'] ?? ''); // Turnierbeschreibung für die Teilnehmer
    $rd['pay'] = pay_of($d, $old); // Startgeld per PayPal: Link und Betrag, null = kein Startgeld
    $rd['docs'] = $old['docs'] ?? null; // Ausschreibung und Regeln als PDF, nur über save_doc()
    // zählt der Tag zur Gesamtwertung? Einzelspiele ja, Teamformen auf Wunsch (jeder bekommt das Teamergebnis), Lochspiele nie
    if (isset($fmt['full']) && (count($course['holes']) !== 18 || $rd['holes'] !== 'all')) fail(422, "{$fmt['name']} braucht eine Runde über alle 18 Löcher.");
    // kombinierte Spielform: 18 Löcher, erst die eine Hälfte Best Ball, dann Scramble (oder umgekehrt)
    if (isset($fmt['combo'])) {
        if (count($course['holes']) !== 18 || $rd['holes'] !== 'all') fail(422, "{$fmt['name']} braucht eine Runde über alle 18 Löcher.");
        $rd['combo'] = choice($d['combo'] ?? $old['combo'] ?? 'bbFirst', ['bbFirst', 'scrFirst'], 'Reihenfolge');
    }
    $rd['counts'] = in_array(kind_of($rd), ['single', 'pair', 'oneball'], true) && (bool)($d['counts'] ?? kind_of($rd) === 'single');
    $rd['strike'] = $rd['counts'] && (bool)($d['strike'] ?? $old['strike'] ?? false); // Streicher: dieser Tag darf für die Gesamtwertung das schlechteste Ergebnis streichen
    $rd['time'] = clock($d['time'] ?? $old['time'] ?? '') ?? ''; // Tee Time des ersten Flights
    $rd['gap'] = choice($d['gap'] ?? $old['gap'] ?? 10, [0, 6, 7, 8, 9, 10, 11, 12, 15, 20], 'Abstand der Flights');
    $rd['startTee'] = choice($d['startTee'] ?? $old['startTee'] ?? 1, [1, 10], 'Start ab Tee');
    $shift = ($old['time'] ?? '') !== '' && $rd['time'] !== '' ? (strtotime("2000-01-01 {$rd['time']} UTC") - strtotime("2000-01-01 {$old['time']} UTC")) / 60 : 0;
    $teams = $old && ($old['format'] !== $format || $old['teamSize'] !== $rd['teamSize']);
    $tees = array_column($course['tees'], 'id');
    foreach ($rd['flights'] as &$f) {
        if (isset($f['time'])) $f['time'] = add_minutes($f['time'], (int)$shift); // eigene Tee Times wandern mit der Startzeit
        foreach ($f['players'] as $i => &$p) {
            if (!in_array($p['tee'], $tees, true)) $p['tee'] = default_tee($course, $p['gender']);
            if ($teams) $p['team'] = default_team($rd, $i);
        }
        unset($p);
    }
    return $rd;
}

/* Uhrzeit HH:MM, leer = null */
function clock(mixed $v): ?string
{
    if ($v === null || $v === '') return null;
    return is_string($v) && preg_match('/^([01]\d|2[0-3]):[0-5]\d$/D', $v) ? $v : fail(422, FIELD . 'Startzeit');
}

function create_round(array $d): never
{
    $common = array_intersect_key($d, ['loginCode' => 1, 'name' => 1, 'netClasses' => 1, 'netJoint' => 1, 'netCount' => 1, 'netLimits' => 1, 'teamCup' => 1, 'flightCup' => 1, 'teamScore' => 1, 'teamColors' => 1, 'grossJoint' => 1, 'noDouble' => 1, 'tiebreak' => 1, 'einzel' => 1, 'description' => 1]);
    $list = array_map(fn($x) => settings($common + $x), isset($d['days']) ? items($d['days'], 1, 14, 'Turniertage (1 bis 14)') : [$d]);
    $me = need_user();
    $old = null;
    if ($me['role'] === 'org') { // der Organisator ist immer der erste Spieler im Kader
        $old = profile_of($me['id']);
        $plays = ($d['me']['plays'] ?? true) !== false;
        if (!$plays) $old['out'] = true;
        elseif (isset($d['me'])) save_golf($me['id'], golf_fields((array)$d['me'], gross_only(array_map(fn($x) => ['rd' => $x], $list))));
        elseif ($old['hi'] === null && !gross_only(array_map(fn($x) => ['rd' => $x], $list))) fail(422, 'Bitte gib deinen HCPI und deine Wertung ein. Du bist automatisch der erste Spieler im Kader.');
    }
    $root = null;
    tx(function () use ($list, &$root) {
        $root = insert_day($list[0], need_user()['id'], null, 0);
        foreach (array_slice($list, 1) as $i => $rd) insert_day($rd, need_user()['id'], $root, $i + 1);
    });
    if ($old) isset($old['out']) ? host_plays($root, false) : host_sync($me['id'], $old);
    out(['id' => $root]);
}

function insert_day(array $rd, ?string $owner, ?string $root, int $nr): string
{
    $id = code(10);
    run('INSERT INTO foremat_rounds(id,code,json,version,created,owner,invite,parent) VALUES(?,?,?,1,?,?,?,?)', [$id, code(6), json_encode($rd, JSON_THROW_ON_ERROR), time() + $nr, $owner, $root ? null : code(12), $root]);
    return $id;
}

function add_day(string $id, array $d): never
{
    $new = null;
    tx(function () use ($id, $d, &$new) {
        $root = my_round(root_id(my_round($id)), true);
        $days = days($root['id']);
        if (count($days) >= 14) fail(409, 'Ein Turnier kann höchstens 14 Tage haben.');
        $same = array_intersect_key($root['rd'], ['name' => 1, 'netClasses' => 1, 'netJoint' => 1, 'netCount' => 1, 'netLimits' => 1, 'teamCup' => 1, 'flightCup' => 1, 'teamScore' => 1, 'teamColors' => 1, 'grossJoint' => 1, 'noDouble' => 1, 'tiebreak' => 1, 'einzel' => 1]);
        nohcp_check($root['id'], [...array_map(fn($x) => $x['rd'], $days), settings($same + $d)]);
        $new = insert_day(['hostOut' => $root['rd']['hostOut'] ?? false, 'logo' => $root['rd']['logo'] ?? null, 'icon' => $root['rd']['icon'] ?? null, 'theme' => $root['rd']['theme'] ?? null, 'description' => $root['rd']['description'] ?? '', 'pay' => $root['rd']['pay'] ?? null, 'docs' => $root['rd']['docs'] ?? null] + settings($same + $d), $root['owner'], $root['id'], count($days));
    });
    out(['id' => $new]);
}

/* Ändert einen Tag; Name und Netto-Klassen gelten für das ganze Turnier. */
function edit_round(string $id, array $d): never
{
    $root = root_id(my_round($id));
    tx(function () use ($id, $d, $root) {
        my_round($root, true);
        $all = days($root, true);
        $mine = settings($d, array_column($all, 'rd', 'id')[$id]);
        nohcp_check($root, array_map(fn($x) => $x['id'] === $id ? $mine : $x['rd'], $all));
        foreach ($all as $x) {
            $rd = $x['id'] === $id ? $mine : ['name' => $mine['name'], 'loginCode' => $mine['loginCode'], 'description' => $mine['description'], 'docs' => $mine['docs'], 'netClasses' => $mine['netClasses'], 'netJoint' => $mine['netJoint'], 'netCount' => $mine['netCount'], 'netLimits' => $mine['netLimits'], 'teamCup' => $mine['teamCup'], 'flightCup' => $mine['flightCup'], 'teamScore' => $mine['teamScore'], 'teamColors' => $mine['teamColors'], 'einzel' => $mine['einzel'], 'grossJoint' => $mine['grossJoint'], 'noDouble' => $mine['noDouble'], 'tiebreak' => $mine['tiebreak']] + $x['rd'];
            if (!empty($d['allDays']) && $x['id'] !== $id && state_of($x['rd']) !== 'done') $rd['allowance'] = $mine['allowance']; // beendete Tage bleiben unverändert
            if ($x['id'] === $id || $rd !== $x['rd']) save_round($x['id'], $rd);
        }
    });
    out(['id' => $id]);
}

/* Logo des Turniers: ein kleines PNG, das der Browser aus dem gewählten Bild erzeugt. png null = entfernen, png fehlt = Logo behalten.
   theme: Farben aus dem Logo {main, soft}, null = Standardfarben. Ohne Logo gelten immer die Standardfarben.
   icon: quadratisches Symbol aus dem Logo für den Home-Bildschirm; fehlt es bei einem neuen Logo, gilt das Foremat-Symbol. */
function save_logo(string $id, array $d): never
{
    $png = null;
    $keep = !array_key_exists('png', $d);
    $theme = null;
    if (($d['theme'] ?? null) !== null) {
        foreach (['main', 'soft'] as $k) {
            $c = is_array($d['theme']) ? $d['theme'][$k] ?? null : null;
            $theme[$k] = is_string($c) && preg_match('/^#[0-9a-f]{6}$/D', $c) ? $c : fail(422, FIELD . 'Farben');
        }
    }
    if (($d['png'] ?? null) !== null) {
        $png = read_png($d['png']);
    }
    $icon = ($d['icon'] ?? null) === null ? null : read_png($d['icon']);
    if ($icon !== null && (getimagesizefromstring($icon)[0] !== getimagesizefromstring($icon)[1] || getimagesizefromstring($icon)[0] > 512)) fail(422, 'Dieses Bild lässt sich nicht verwenden.');
    $root = root_id(my_round($id));
    tx(function () use ($root, $png, $keep, $theme, $icon) {
        $rd = my_round($root, true)['rd'];
        $logo = $keep ? $rd['logo'] ?? null : ($png === null ? null : code(16));
        if ($logo && !$keep) put('foremat_logos', ['round_id' => $root], ['logo' => $logo, 'png' => base64_encode($png)]);
        elseif (!$logo) run('DELETE FROM foremat_logos WHERE round_id=?', [$root]);
        $sym = $logo && $keep ? $rd['icon'] ?? null : null;
        if ($logo && $icon !== null) put('foremat_logos', ['round_id' => "icon-$root"], ['logo' => $sym = code(16), 'png' => base64_encode($icon)]);
        elseif (!$sym) run('DELETE FROM foremat_logos WHERE round_id=?', ["icon-$root"]);
        foreach (days($root, true) as $x) save_round($x['id'], ['logo' => $logo, 'icon' => $sym, 'theme' => $logo ? $theme : null] + $x['rd']);
    });
    out(['id' => $id]);
}

/* Nimmt nur kleine PNG-Bilder an. Der Browser erzeugt sie neu, dabei gehen auch Aufnahmeort und Kameradaten verloren. */
function read_png(mixed $b64): string
{
    $png = is_string($b64) && strlen($b64) < 1_000_000 ? base64_decode($b64, true) : false;
    $info = $png && str_starts_with($png, "\x89PNG\r\n\x1a\n") ? @getimagesizefromstring($png) : false;
    return $info && $info[2] === IMAGETYPE_PNG && $info[0] <= 1000 && $info[1] <= 1000 ? $png : fail(422, 'Dieses Bild lässt sich nicht verwenden.');
}

/* Profilbild eines Organisators; liegt in derselben Tabelle wie die Turnierlogos. png null = entfernen */
function save_photo(array $d): never
{
    $me = need_user();
    if ($me['role'] !== 'org') fail(403, 'Nur für Organisatoren.');
    if (($d['png'] ?? null) === null) run('DELETE FROM foremat_logos WHERE round_id=?', ["user-{$me['id']}"]);
    else put('foremat_logos', ['round_id' => "user-{$me['id']}"], ['logo' => code(16), 'png' => base64_encode(read_png($d['png']))]);
    run('UPDATE foremat_rounds SET version=version+1 WHERE owner=?', [$me['id']]); // offene Ranglisten laden neu
    out(['photo' => photo_of($me['id'])]);
}

function photo_of(?string $user): ?string
{
    return $user === null ? null : row('SELECT logo FROM foremat_logos WHERE round_id=?', ["user-$user"])['logo'] ?? null;
}

/* Name und Bild des Organisators für die Rangliste, nur wenn er ein Profilbild hochgeladen hat */
function host_of(?string $user): ?array
{
    $photo = photo_of($user);
    return $photo ? ['name' => row('SELECT name FROM foremat_users WHERE id=?', [$user])['name'], 'photo' => $photo] : null;
}

function send_logo(string $logo): never
{
    $r = row('SELECT png FROM foremat_logos WHERE logo=?', [$logo]) ?? fail(404, 'Kein Logo.');
    header('Content-Type: image/png');
    header("Content-Security-Policy: default-src 'none'");
    header('Cache-Control: public, max-age=31536000, immutable'); // jedes neue Logo bekommt eine neue Adresse
    echo base64_decode($r['png']);
    exit;
}

/* Ausschreibung oder Regeln als PDF (kind: ausschreibung|regeln). pdf = base64 der Datei, null = entfernen.
   Das PDF liegt wie das Logo in foremat_logos, die Adresse ist ein Zufallscode. Gilt für alle Turniertage. */
function save_doc(string $id, array $d): never
{
    $kind = choice($d['kind'] ?? null, ['ausschreibung', 'regeln'], 'Dokument');
    $root = root_id(my_round($id));
    $doc = $b64 = null;
    if (($d['pdf'] ?? null) !== null) {
        $raw = base64_decode(preg_replace('/^data:[^,]*,/', '', (string)$d['pdf']), true);
        if ($raw === false || strlen($raw) > 4 * 1024 * 1024 || !str_starts_with($raw, '%PDF')) fail(422, 'Bitte eine PDF-Datei mit höchstens 4 MB hochladen.');
        $name = is_string($d['name'] ?? null) ? trim(preg_replace('/[^\w .()-]/u', '', basename($d['name']))) : '';
        $doc = ['token' => code(16), 'name' => mb_substr($name !== '' ? $name : 'Dokument.pdf', 0, 80)];
        $b64 = base64_encode($raw);
    }
    tx(function () use ($root, $kind, $doc, $b64) {
        if ($doc) put('foremat_logos', ['round_id' => "doc-$root-$kind"], ['logo' => $doc['token'], 'png' => $b64]);
        else run('DELETE FROM foremat_logos WHERE round_id=?', ["doc-$root-$kind"]);
        foreach (days($root, true) as $x) save_round($x['id'], array_merge($x['rd'], ['docs' => array_merge($x['rd']['docs'] ?? [], [$kind => $doc])]));
    });
    out(['id' => $id]);
}

/* Ausschreibung und Regeln für Teilnehmer: Name und Adresse, ohne interne Daten */
function public_docs(array $rd): array
{
    $out = [];
    foreach (['ausschreibung' => 'Ausschreibung', 'regeln' => 'Regeln'] as $k => $title) {
        $doc = $rd['docs'][$k] ?? null;
        if (!empty($doc['token'])) $out[$k] = ['title' => $title, 'name' => $doc['name'], 'url' => 'api.php?p=doc/' . $doc['token']];
    }
    return $out;
}

function send_doc(string $token): never
{
    $r = row("SELECT png FROM foremat_logos WHERE logo=? AND round_id LIKE 'doc-%'", [$token]) ?? fail(404, 'Kein Dokument.');
    header('Content-Type: application/pdf');
    header('Content-Disposition: inline');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: private, max-age=3600');
    echo base64_decode($r['png']);
    exit;
}

/* Prüft, ob die Aufstellung zur Spielform passt. */
function check_ready(array $rd): void
{
    if (!$rd['flights']) fail(422, 'Bitte teile zuerst Spieler aus dem Kader in Flights ein.');
    $ids = array_merge(...array_map(fn($f) => array_column($f['players'], 'id'), $rd['flights']));
    $open = rows('SELECT name FROM foremat_squad WHERE pending=1 AND id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids);
    if ($open) fail(422, 'Bei ' . implode(', ', array_column($open, 'name')) . ' fehlen noch HCPI und Wertung. Sie ergänzen das bei der Anmeldung über den Einladungslink, oder du trägst es unter „Ändern“ selbst ein.');
    $fmt = FORMATS[$rd['format']];
    if (!empty($fmt['blind'])) { // Blind-Partner: jedes Zufallsteam aus zwei Spielern, bei ungerader Zahl ein Dreierteam, über alle Flights
        $pairs = array_count_values(array_column(array_merge(...array_column($rd['flights'], 'players')), 'pair'));
        if (!blind_groups_ok($pairs, array_sum($pairs))) fail(422, 'Jedes Zufallsteam braucht 2 Spieler, bei ungerader Zahl genau ein Dreierteam. Bitte mische die Teams neu oder tausche Spieler.');
    }
    foreach ($rd['flights'] as $i => $f) {
        $nr = 'Flight ' . ($i + 1);
        $teams = array_column($f['players'], 'team');
        if (isset($fmt['pairs']) && count($teams) % 2) fail(422, "$nr: Das Lochspiel braucht 2 oder 4 Spieler.");
        if (!isset($fmt['team']) || !empty($fmt['blind'])) continue;
        [$lo, $hi] = ($rd['teamSize'] ?? 0) >= 3 ? [min(3, $fmt['team'][1]), $rd['teamSize']] : ($rd['teamSize'] === 2 ? [2, 2] : $fmt['team']);
        $sizes = [count(array_keys($teams, 1, true)), count(array_keys($teams, 2, true))];
        foreach ($sizes as $s) {
            if ($s && ($s < $lo || $s > $hi)) fail(422, "$nr: Jedes Team braucht " . ($lo === $hi ? $lo : "$lo bis $hi") . ' Spieler.');
        }
        if (in_array(kind_of($rd), ['match', 'aggregate'], true) && $sizes !== [2, 2] && !(($rd['teamSize'] ?? 0) >= 3)) fail(422, "$nr: Hier spielen zwei Teams mit je 2 Spielern.");
    }
    if (!empty($fmt['lochspiel']) && ($rd['teamSize'] ?? 0) >= 3 && count($rd['flights']) < 2) fail(422, 'Bei einem Lochspiel im 4er-Team braucht es mindestens 2 Flights.');
    if (kind_of($rd) === 'duel') {
        if (count($rd['flights']) < 2) fail(422, 'Bei Lochpunkten Flight gegen Flight braucht es mindestens 2 Flights.');
        // wo alle Bälle addiert werden, wäre ein größerer Flight im Nachteil
        if (in_array($fmt['balls'] ?? 1, ['all', 'plus'], true) && count(array_unique(array_map(fn($f) => count($f['players']), $rd['flights']))) > 1) fail(422, 'Hier werden alle Bälle addiert: Alle Flights brauchen gleich viele Spieler.');
    }
    build_units($rd); // meldet Spieler, deren Index nicht abgedeckt ist
}

// ---------- Kader und Flights ----------

/* E-Mail-Adresse des Organisators; der Spieler mit dieser Adresse ist der Organisator. null bei Turnieren vom Admin */
function host_mail(string $root): ?string
{
    return row('SELECT u.email FROM foremat_rounds r JOIN foremat_users u ON u.id=r.owner WHERE r.id=?', [$root])['email'] ?? null;
}

/* HCPI und Wertung des Organisators */
function golf_fields(array $d, bool $gross = false): array
{
    return ['hi' => hcpi_opt($d['hi'] ?? null, $gross), 'gender' => choice($d['gender'] ?? null, ['M', 'W'], 'deine Wertung (Damen/Herren)')];
}

function save_golf(string $user, array $g): void
{
    run('UPDATE foremat_users SET hi=?, gender=? WHERE id=?', [$g['hi'], $g['gender'], $user]);
}

function set_golf(array $d): never
{
    $me = need_user();
    if ($me['role'] !== 'org') fail(403, 'Nur für Organisatoren.');
    $old = profile_of($me['id']);
    save_golf($me['id'], golf_fields($d));
    host_sync($me['id'], $old);
    out(profile_of($me['id']));
}

/* Trägt den Organisator in seine noch nicht gestarteten Turniere ein. Hat sich sein Profil gegenüber $old geändert, gelten dort die neuen Werte. */
function host_sync(string $user, array $old): void
{
    $u = profile_of($user);
    if ($u['hi'] === null) return;
    $p = array_intersect_key($u, ['name' => 1, 'first' => 1, 'last' => 1, 'hi' => 1, 'gender' => 1]);
    $changed = $p != array_intersect_key($old, $p);
    $mail = row('SELECT email FROM foremat_users WHERE id=?', [$user])['email'];
    foreach (rows('SELECT id FROM foremat_rounds WHERE owner=? AND parent IS NULL', [$user]) as $r) {
        tx(function () use ($r, $p, $mail, $changed) {
            $id = $r['id'];
            if (!row('SELECT id FROM foremat_rounds WHERE id=?' . for_update(), [$id]) || state_all(days($id, true)) !== 'draft') return;
            $mine = row('SELECT id FROM foremat_squad WHERE round_id=? AND email=?', [$id, $mail]);
            if ($mine && !$changed) return;
            // schon von Hand ohne E-Mail eingetragen: diesen Eintrag übernehmen
            $mine ??= row('SELECT id FROM foremat_squad WHERE round_id=? AND email IS NULL AND name=?', [$id, $p['name']]);
            if (!$mine) {
                if (row('SELECT COUNT(*) AS n FROM foremat_squad WHERE round_id=?', [$id])['n'] < 160) add_player($id, $p, $mail);
                return;
            }
            run('UPDATE foremat_squad SET name=?, first_name=?, last_name=?, hi=?, gender=?, email=? WHERE id=?', [$p['name'], $p['first'], $p['last'], $p['hi'], $p['gender'], $mail, $mine['id']]);
            sync_days($id, fn($rd) => sync_player($rd, $mine['id'], $p));
        });
    }
}

function set_host(string $id, array $d): never
{
    $root = root_id(my_round($id));
    host_plays($root, choice($d['plays'] ?? null, [true, false], 'spielt mit'), $d);
    out(['ok' => true]);
}

/* Spielt der Organisator mit? Wenn nicht, bleibt er im Kader, kommt aber in keinen Flight. Schon gestartete Tage bleiben unverändert. */
function host_plays(string $root, bool $plays, array $golf = []): void
{
    need_user(); // vor der Transaktion lesen
    tx(function () use ($root, $plays, $golf) {
        $r = my_round($root, true);
        $mail = host_mail($root);
        $hostBlank = false; // Organisator spielt mit, aber ohne HCPI (nur reines Zählspiel)
        if ($mail === null) { // vom Admin angelegtes Turnier: der Admin trägt HCPI und Wertung selbst ein
            $hid = row('SELECT v FROM foremat_meta WHERE k=?', ["adminhost:$root"])['v'] ?? null;
            $mineId = $hid && row('SELECT id FROM foremat_squad WHERE round_id=? AND id=?', [$root, $hid]) ? $hid : null;
            if ($plays) {
                $g = golf_fields($golf, gross_only(days($root)));
                $g['hi'] ??= 54.0; // reines Zählspiel ohne HCPI: Platzhalter, wird nicht angezeigt
                $hostBlank = gross_only(days($root)) && hi_blank($golf['hi'] ?? null);
                // Die beim Admin hinterlegte E-Mail (config.php: admin_mail) trägt Foremat automatisch ein, sofern sie im Kader noch frei ist
                $adm = trim((string)(config()['admin_mail'] ?? ''));
                if ($adm !== '' && row('SELECT id FROM foremat_squad WHERE round_id=? AND email=?', [$root, $adm])) $adm = '';
                if (!$mineId) {
                    $mineId = add_player($root, ['name' => 'Admin', 'first' => 'Admin', 'last' => '', 'hi' => $g['hi'], 'gender' => $g['gender']], $adm !== '' ? $adm : null)['id'];
                    put('foremat_meta', ['k' => "adminhost:$root"], ['v' => $mineId]);
                } else {
                    if ($adm !== '') run('UPDATE foremat_squad SET hi=?, gender=?, email=COALESCE(email, ?) WHERE id=?', [$g['hi'], $g['gender'], $adm, $mineId]);
                    else run('UPDATE foremat_squad SET hi=?, gender=? WHERE id=?', [$g['hi'], $g['gender'], $mineId]);
                }
            }
        } else {
            $u = profile_of($r['owner']);
            $gross = gross_only(days($root));
            $hostBlank = $plays && $gross && $u['hi'] === null;
            if ($plays && $u['hi'] === null && !$gross) fail(422, 'Bitte trag zuerst deinen HCPI im Konto ein.');
            $p = ['hi' => $u['hi'] ?? 54.0, 'gender' => $u['gender'] ?? 'M'] + array_intersect_key($u, ['name' => 1, 'first' => 1, 'last' => 1]); // ohne HCPI nur Platzhalter, sie werden nicht angezeigt
            $mine = row('SELECT id FROM foremat_squad WHERE round_id=? AND email=?', [$root, $mail]);
            if (!$mine) $mine = add_player($root, $p, $mail);
            elseif ($plays && ($r['rd']['hostOut'] ?? false)) run('UPDATE foremat_squad SET hi=?, gender=? WHERE id=?', [$p['hi'], $p['gender'], $mine['id']]);
            $mineId = $mine['id'];
        }
        if ($plays && isset($mineId)) set_nohcp($root, (string)$mineId, $hostBlank);
        foreach (days($root, true) as $x) {
            $rd = ['hostOut' => !$plays] + $x['rd'];
            if (!$plays && $mineId && state_of($rd) === 'draft') $rd = drop_player($rd, $mineId);
            if ($rd != $x['rd']) save_round($x['id'], $rd);
        }
    });
}

/* Kader nach Nachnamen, der Organisator steht immer an erster Stelle */
/* Der Organisator hat die Einladung für einen Kader-Eintrag verschickt. Erst danach zeigt die App den Turniercode in der Kaderliste. */
function mark_invited(string $round, array $d): never
{
    $root = root_id(my_round($round));
    $pid = (string)($d['player'] ?? '');
    if (!row('SELECT id FROM foremat_squad WHERE round_id=? AND id=?', [$root, $pid])) fail(404, 'Diesen Kader-Eintrag gibt es nicht.');
    put('foremat_meta', ['k' => "invited:$root:$pid"], ['v' => (string)time()]);
    out(['ok' => true]);
}

function squad(string $id): array
{
    $host = host_mail($id);
    $adminHost = $host === null ? (row('SELECT v FROM foremat_meta WHERE k=?', ["adminhost:$id"])['v'] ?? null) : null; // Admin-Turnier: Kader-Eintrag des Admins
    $sent = array_column(rows('SELECT k,v FROM foremat_meta WHERE k LIKE ?', ["invited:$id:%"]), 'v', 'k'); // Einladung verschickt, je Kader-Eintrag
    $transport = array_column(rows('SELECT k,v FROM foremat_meta WHERE k LIKE ?', ["transport:$id:%"]), 'v', 'k'); // Hund, Cart oder Läufer, je Kader-Eintrag
    $dogs = array_column(rows('SELECT k,v FROM foremat_meta WHERE k LIKE ?', ["dog:$id:%"]), 'v', 'k'); // Name des Hundes
    $hunds = array_column(rows('SELECT k,v FROM foremat_meta WHERE k LIKE ?', ["hund:$id:%"]), 'v', 'k'); // Hund dabei, unabhängig von Läufer oder Cart
    $clubs = array_column(rows('SELECT k,v FROM foremat_meta WHERE k LIKE ?', ["clubs:$id:%"]), 'v', 'k'); // 3-Schläger-Turnier: gewählte Schläger
    $paid = paid_ids($id);
    $list = array_map(function ($p) use ($host, $adminHost, $sent, $transport, $dogs, $hunds, $clubs, $paid, $id) {
        if ((string)$p['last'] === '') [$p['first'], $p['last']] = split_name($p['name']);
        $at = $sent["invited:$id:{$p['id']}"] ?? null;
        $tr = $transport["transport:$id:{$p['id']}"] ?? ''; // alte Angabe „hund“ gilt jetzt als Hund-Angabe ohne Fahrt
        return ['hi' => (float)$p['hi'], 'pending' => (bool)$p['pending'], 'host' => $host !== null && $p['email'] === $host || $adminHost !== null && $p['id'] === $adminHost, 'invited' => $at === null ? null : (int)$at, 'transport' => $tr === 'hund' ? '' : $tr, 'hund' => $tr === 'hund' || isset($hunds["hund:$id:{$p['id']}"]), 'dog' => $dogs["dog:$id:{$p['id']}"] ?? '', 'clubs' => clubs_list($clubs["clubs:$id:{$p['id']}"] ?? null), 'paid' => isset($paid[$p['id']])] + $p;
    }, rows('SELECT id,name,first_name AS first,last_name AS last,email,hi,gender,pending,created,opened FROM foremat_squad WHERE round_id=?', [$id]));
    usort($list, fn($a, $b) => [!$a['host'], name_key($a)] <=> [!$b['host'], name_key($b)]);
    return $list;
}

/* Startgeld per PayPal: Zahlungslink und Betrag. Leer = kein Startgeld, dann gibt es keine Zahlungsfreigabe. */
function pay_of(array $d, ?array $old): ?array
{
    $raw = array_key_exists('pay', $d) ? $d['pay'] : ($old['pay'] ?? null);
    if (!is_array($raw)) return null;
    $link = trim((string)($raw['link'] ?? ''));
    $amount = trim((string)($raw['amount'] ?? ''));
    if ($link === '' && $amount === '') return null;
    if ($link !== '' && !preg_match('#^https://#i', $link)) fail(422, 'Der Zahlungslink muss mit https:// beginnen, z. B. https://paypal.me/…');
    if (mb_strlen($link) > 300 || mb_strlen($amount) > 40) fail(422, 'Zahlungslink oder Betrag sind zu lang.');
    return ['link' => $link, 'amount' => $amount];
}

/* Kader-Einträge, die bezahlt haben (Meta paid:<Turnier>:<Spieler>). Schlüssel = Spieler-ID */
function paid_ids(string $root): array
{
    return array_flip(array_map(fn($r) => substr($r['k'], strlen("paid:$root:")), rows('SELECT k FROM foremat_meta WHERE k LIKE ?', ["paid:$root:%"])));
}

/* Zahlungseingang je Kader-Eintrag. Nur der Organisator. Nur wirksam, wenn das Turnier Startgeld hat. */
function set_paid(string $id, array $d): never
{
    $r = my_round($id);
    $root = root_id($r);
    $pid = ident($d['id'] ?? null) ?? fail(422, 'Spieler fehlt.');
    row('SELECT id FROM foremat_squad WHERE round_id=? AND id=?', [$root, $pid]) ?? fail(404, 'Dieser Spieler ist nicht im Kader.');
    store_paid($root, $pid, !empty($d['value']));
    out(['ok' => true]);
}

function store_paid(string $root, string $pid, bool $paid): void
{
    $k = "paid:$root:$pid";
    if (!$paid) run('DELETE FROM foremat_meta WHERE k=?', [$k]);
    else put('foremat_meta', ['k' => $k], ['v' => '1']);
}

/* Kassen-Link: ein geheimer Code je Turnier. Wer den Link hat, sieht nur Namen und Zahlungsstand und setzt die Haken „bezahlt“. */
function set_treasurer(string $id, array $d): never
{
    $r = my_round($id);
    $root = root_id($r);
    $old = row('SELECT v FROM foremat_meta WHERE k=?', ["kasse:$root"])['v'] ?? null;
    if ($old !== null) run('DELETE FROM foremat_meta WHERE k=?', ["kassecode:$old"]);
    if (empty($d['on'])) {
        run('DELETE FROM foremat_meta WHERE k=?', ["kasse:$root"]);
        out(['code' => null]);
    }
    $code = code(12);
    put('foremat_meta', ['k' => "kasse:$root"], ['v' => $code]);
    put('foremat_meta', ['k' => "kassecode:$code"], ['v' => $root]);
    out(['code' => $code]);
}

/* Turnier zu einem Kassen-Code, sonst 404 */
function treasurer_root(string $code): string
{
    $c = ident($code) ?? fail(404, 'Dieser Kassen-Link ist ungültig.');
    return row('SELECT v FROM foremat_meta WHERE k=?', ["kassecode:$c"])['v'] ?? fail(404, 'Dieser Kassen-Link ist ungültig.');
}

function treasurer_view(string $code): never
{
    $root = treasurer_root($code);
    $days = days($root);
    $rd = pick_day($days, false)['rd'];
    $paid = paid_ids($root);
    $players = array_map(fn($p) => ['id' => (string)$p['id'], 'name' => $p['name'], 'paid' => isset($paid[(string)$p['id']])], squad($root));
    usort($players, fn($a, $b) => strcmp(name_key($a), name_key($b)));
    $pay = null;
    foreach ($days as $x) if (!empty($x['rd']['pay'])) { $pay = $x['rd']['pay']; break; }
    out(['name' => $rd['name'], 'pay' => $pay, 'players' => $players]);
}

function treasurer_paid(string $code, array $d): never
{
    $root = treasurer_root($code);
    $pid = ident($d['id'] ?? null) ?? fail(422, 'Spieler fehlt.');
    row('SELECT id FROM foremat_squad WHERE round_id=? AND id=?', [$root, $pid]) ?? fail(404, 'Dieser Spieler ist nicht im Kader.');
    store_paid($root, $pid, !empty($d['value']));
    out(['ok' => true]);
}

/* Kassen-Link für den Organisator: Code abrufen (null, wenn keiner aktiv ist) */
function treasurer_of(string $root): ?string
{
    return row('SELECT v FROM foremat_meta WHERE k=?', ["kasse:$root"])['v'] ?? null;
}

/* Hund, Cart oder Läufer für einen Kader-Eintrag. Nur der Organisator. Gespeichert als Meta transport:<Turnier>:<Spieler>, leer = entfernen. */
/* Startreihenfolge der Flights vor dem Start: erst weniger Spieler, bei gleicher Größe mehr Carts (zwei markierte Spieler = ein Cart),
   dann weniger Läufer. Gleiche Werte bleiben in ihrer Reihenfolge. $people: Kader nach Id. */
function flight_order(array $flights, array $people): array
{
    $help = fn($f) => array_count_values(array_map(fn($p) => $people[$p['id']]['transport'] ?? '', $f['players']));
    $carts = fn($h) => intdiv(($h['cart'] ?? 0) + 1, 2);
    usort($flights, function ($a, $b) use ($help, $carts) {
        $x = $help($a);
        $y = $help($b);
        return [count($a['players']), -$carts($x), $x['laeufer'] ?? 0] <=> [count($b['players']), -$carts($y), $y['laeufer'] ?? 0];
    });
    return $flights;
}

/* "Flights aktualisieren": Reihenfolge nach Kader-Angaben neu setzen, z. B. wenn Carts oder Sonstiges kurz vor dem Start ergänzt wurden. Nur vor dem Start. */
function resort_flights(string $id): never
{
    tx(function () use ($id) {
        $r = my_round($id, true);
        $rd = $r['rd'];
        if ($rd['finished']) fail(409, 'Dieser Turniertag ist beendet.');
        if ($rd['started']) fail(409, 'Das Turnier läuft schon. Die Reihenfolge der Flights bleibt jetzt fest.');
        $people = array_column(squad(root_id($r)), null, 'id');
        $flights = flight_order($rd['flights'], $people);
        if (!empty(FORMATS[$rd['format']]['blind'])) $flights = blind_pairs($rd, $flights);
        save_round($id, ['flights' => $flights] + $rd);
    });
    out(['ok' => true]);
}

function set_transport(string $id, array $d): never
{
    $r = my_round($id);
    $root = root_id($r);
    $pid = ident($d['id'] ?? null) ?? fail(422, 'Spieler fehlt.');
    row('SELECT id FROM foremat_squad WHERE round_id=? AND id=?', [$root, $pid]) ?? fail(404, 'Dieser Spieler ist nicht im Kader.');
    save_extras($root, $pid, $d);
    out(['ok' => true]);
}

/* Hund dabei, unabhängig von Läufer oder Cart. Meta hund:<Turnier>:<Spieler>, fehlt = kein Hund. */
function flag_on(mixed $v): bool
{
    return in_array($v, [true, 1, '1', 'on', 'true'], true);
}

function store_hund(string $root, string $pid, bool $on): void
{
    $k = "hund:$root:$pid";
    if ($on) {
        put('foremat_meta', ['k' => $k], ['v' => '1']);
        return;
    }
    run('DELETE FROM foremat_meta WHERE k=?', [$k]);
    store_dog($root, $pid, ''); // ohne Hund auch kein Hundename
    if (transport_of($root, $pid) === 'hund') run('DELETE FROM foremat_meta WHERE k=?', ["transport:$root:$pid"]); // alte Angabe „Hund“ ist damit erledigt
}

function hund_of(string $root, string $pid): bool
{
    return row('SELECT v FROM foremat_meta WHERE k=?', ["hund:$root:$pid"]) !== null || transport_of($root, $pid) === 'hund';
}

/* Fahrt, Hund und Hundename eines Kader-Eintrags übernehmen. Nur die Felder, die im Auftrag vorkommen. */
function save_extras(string $root, string $pid, array $d): void
{
    if (array_key_exists('transport', $d)) store_transport($root, $pid, choice($d['transport'] ?? '', ['', 'laeufer', 'cart'], 'Fahrt (Läufer oder Cart)'));
    if (array_key_exists('hund', $d)) store_hund($root, $pid, flag_on($d['hund']));
    if (array_key_exists('dog', $d)) store_dog($root, $pid, dog_text($d['dog']));
    if (array_key_exists('clubs', $d)) store_clubs($root, $pid, $d['clubs']);
}

/* 3-Schläger-Turnier: Schläger aus der Liste, höchstens 3. Meta clubs:<Turnier>:<Spieler> als JSON-Liste, [] entfernt die Angabe. */
const CLUBS = ['driver' => 'Driver', 'holz5' => '5er Holz', 'holz3' => '3er Holz', 'holz4' => '4er Holz', 'holz7' => '7er Holz', 'holz9' => '9er Holz', 'hybrid' => 'Hybrid',
    'eisen3' => '3er Eisen', 'eisen4' => '4er Eisen', 'eisen5' => '5er Eisen', 'eisen6' => '6er Eisen', 'eisen7' => '7er Eisen', 'eisen8' => '8er Eisen', 'eisen9' => '9er Eisen',
    'pitch' => 'Pitch', 'grad50' => '50 Grad', 'grad52' => '52 Grad', 'grad56' => '56 Grad', 'lob' => 'Lob Wedge', 'putter' => 'Putter'];

function store_clubs(string $root, string $pid, mixed $v): void
{
    if (!is_array($v)) fail(422, 'Bitte die Schläger aus der Liste wählen.');
    $list = array_values(array_unique(array_map(fn($k) => is_string($k) ? $k : '', $v)));
    foreach ($list as $k) if (!isset(CLUBS[$k])) fail(422, 'Dieser Schläger steht nicht in der Liste.');
    if (count($list) > 3) fail(422, 'Bitte höchstens 3 Schläger wählen.');
    $k = "clubs:$root:$pid";
    if (!$list) run('DELETE FROM foremat_meta WHERE k=?', [$k]);
    else put('foremat_meta', ['k' => $k], ['v' => json_encode($list)]);
}

function clubs_list(?string $json): array
{
    $a = json_decode((string)$json, true);
    return is_array($a) ? array_values(array_filter($a, fn($k) => is_string($k) && isset(CLUBS[$k]))) : [];
}

function clubs_of(string $root, string $pid): array
{
    return clubs_list(row('SELECT v FROM foremat_meta WHERE k=?', ["clubs:$root:$pid"])['v'] ?? null);
}

/* Name des Hundes. Meta dog:<Turnier>:<Spieler>, '' entfernt die Angabe. */
function dog_text(mixed $v): string
{
    $s = is_string($v) ? trim(preg_replace('/[\x00-\x1F\x7F]/u', '', $v) ?? '') : '';
    return mb_substr($s, 0, 30);
}

function store_dog(string $root, string $pid, string $name): void
{
    $k = "dog:$root:$pid";
    if ($name === '') run('DELETE FROM foremat_meta WHERE k=?', [$k]);
    else put('foremat_meta', ['k' => $k], ['v' => $name]);
}

function dog_of(string $root, string $pid): string
{
    return row('SELECT v FROM foremat_meta WHERE k=?', ["dog:$root:$pid"])['v'] ?? '';
}

/* Mitspieler für die Anzeige: „Name (🐕 Bello spielt mit)“, ohne Namen „Name (🐕 spielt mit)“ */
function mate_label(string $root, array $x): string
{
    $id = (string)$x['id'];
    if (!hund_of($root, $id)) return display_name($x);
    $dog = dog_of($root, $id);
    return display_name($x) . ' (🐕 ' . ($dog !== '' ? "$dog " : '') . 'spielt mit)';
}

/* Fahrt je Kader-Eintrag ('' entfernt die Angabe). Eine alte Angabe „Hund“ wird vorher als Hund-Angabe übernommen. */
function store_transport(string $root, string $pid, string $v): void
{
    if (transport_of($root, $pid) === 'hund') store_hund($root, $pid, true);
    $k = "transport:$root:$pid";
    if ($v === '') run('DELETE FROM foremat_meta WHERE k=?', [$k]);
    else put('foremat_meta', ['k' => $k], ['v' => $v]);
}

/* Fahrt eines Spielers, '' wenn keine Angabe */
function transport_of(string $root, string $pid): string
{
    return row('SELECT v FROM foremat_meta WHERE k=?', ["transport:$root:$pid"])['v'] ?? '';
}

function player_fields(array $d, bool $gross = false): array
{
    [$first, $last] = isset($d['last']) ? [text($d['first'] ?? null, 40, 'Vorname'), text($d['last'], 40, 'Nachname')] : split_name(text($d['name'] ?? null, 60, 'Name'));
    $name = trim("$first $last");
    return ['name' => $name, 'first' => $first, 'last' => $last, 'hi' => hcpi_opt($d['hi'] ?? null, $gross) ?? 54.0, 'gender' => choice($d['gender'] ?? null, ['M', 'W'], "Damen/Herren ($name)")]; // ohne HCPI (nur Zählspiel): Platzhalter 54, wird nicht angezeigt
}

function hcpi(mixed $v): float
{
    return round(number($v, -10, 54, 'Handicap-Index (bis 54)', false), 1);
}

/* Reine Zählspiele (alle Tage brutto, ohne Vorgabe): HCPI ist optional, er wird nur für Netto gebraucht. */
function gross_only(array $days): bool
{
    foreach ($days as $x) if (!isset(FORMATS[$x['rd']['format']]['gross'])) return false;
    return $days !== [];
}

function root_gross(string $root): bool
{
    return gross_only(days($root));
}

/* Kennzeichnet einen Kader-Eintrag, dem bei einem reinen Zählspiel kein HCPI vorliegt (Platzhalter 54). Ein Netto-Tag lässt sich dann erst speichern, wenn der HCPI nachgetragen ist. */
function set_nohcp(string $root, string $pid, bool $on): void
{
    if ($on) put('foremat_meta', ['k' => "nohcp:$root:$pid"], ['v' => '1']);
    else run('DELETE FROM foremat_meta WHERE k=?', ["nohcp:$root:$pid"]);
}

function hi_blank(mixed $v): bool
{
    return !is_scalar($v) || trim((string)$v) === '';
}

/* Namen der Kader-Einträge ohne HCPI, die ein Netto-Tag brauchen würde. Bei reinen Zählspielen leer. */
function nohcp_check(string $root, array $dayRds): void
{
    if (gross_only($dayRds)) return;
    $names = [];
    foreach (rows('SELECT id,name FROM foremat_squad WHERE round_id=?', [$root]) as $p) {
        if (row('SELECT k FROM foremat_meta WHERE k=?', ["nohcp:$root:{$p['id']}"])) $names[] = $p['name'];
    }
    if ($names) fail(422, 'Bei diesen Spielern fehlt noch der HCPI: ' . implode(', ', $names) . '. Ein Netto-Tag braucht ihn. Bitte zuerst eintragen (im Kader oder über den Einladungslink).');
}

/* HCPI, bei reinen Zählspielen auch leer (dann null) */
function hcpi_opt(mixed $v, bool $gross): ?float
{
    if ($gross && (!is_scalar($v) || trim((string)$v) === '')) return null;
    return hcpi($v);
}

function add_player(string $round, array $p, ?string $email): array
{
    if (row('SELECT COUNT(*) AS n FROM foremat_squad WHERE round_id=?', [$round])['n'] >= 160) fail(409, 'Der Kader ist voll (160 Spieler).');
    if ($email && row('SELECT id FROM foremat_squad WHERE round_id=? AND email=?', [$round, $email])) fail(409, 'Diese E-Mail-Adresse ist schon im Kader.');
    $p += ['id' => code(8), 'round_id' => $round, 'email' => $email, 'secret' => bin2hex(random_bytes(16)), 'created' => time()];
    put('foremat_squad', ['id' => $p['id']], ['first_name' => $p['first'], 'last_name' => $p['last']] + array_diff_key($p, ['id' => 1, 'first' => 1, 'last' => 1]));
    return $p;
}

/* Übernimmt geänderte Spielerdaten in die Aufstellung. */
function sync_player(array $rd, string $pid, array $new): array
{
    foreach ($rd['flights'] as &$f) {
        foreach ($f['players'] as &$p) {
            if ($p['id'] !== $pid) continue;
            if (($new['gender'] ?? $p['gender']) !== $p['gender']) $p['tee'] = default_tee($rd['course'], $new['gender']);
            $p = array_intersect_key($new, ['name' => 1, 'first' => 1, 'last' => 1, 'hi' => 1, 'gender' => 1]) + $p;
        }
        unset($p);
    }
    return $rd;
}

/* Ändert die Aufstellung aller Tage. Bei mehrtägigen Turnieren bleiben beendete Tage unverändert, damit ein neuer HCPI alte Ergebnisse nicht verschiebt. */
function sync_days(string $root, callable $fn, bool $all = false): void
{
    $days = days($root, true);
    foreach ($days as $x) {
        if (!$all && count($days) > 1 && state_of($x['rd']) === 'done') continue;
        $rd = $fn($x['rd']);
        if ($rd !== $x['rd'] || count($days) === 1) save_round($x['id'], $rd);
    }
}

function drop_player(array $rd, string $pid): array
{
    foreach ($rd['flights'] as &$f) $f['players'] = array_values(array_filter($f['players'], fn($p) => $p['id'] !== $pid));
    unset($f);
    $rd['flights'] = array_values(array_filter($rd['flights'], fn($f) => $f['players']));
    return $rd;
}

/* Organisator ergänzt oder ändert einen Spieler. */
function save_player(string $id, array $d): never
{
    $id = root_id(my_round($id));
    tx(function () use ($id, $d) {
        my_round($id, true);
        $gross = root_gross($id);
        $blankHi = $gross && hi_blank($d['hi'] ?? null);
        $later = !$gross && trim((string)(is_scalar($d['hi'] ?? null) ? $d['hi'] : '')) === ''; // ohne HCPI: Spieler ergänzt HCPI und Wertung bei seiner Anmeldung (bei reinen Zählspielen nicht nötig)
        $p = $later ? ['hi' => 54.0, 'gender' => 'M'] + player_fields(['hi' => 54, 'gender' => 'M'] + $d) : player_fields($d, $gross);
        $p['pending'] = $later ? 1 : 0;
        $mail = trim((string)(is_string($d['email'] ?? null) ? $d['email'] : '')) === '' ? null : email($d['email']);
        $pid = ident($d['id'] ?? null);
        if (!$pid) {
            $np = add_player($id, $p, $mail);
            set_nohcp($id, (string)$np['id'], $blankHi);
            return;
        }
        $old = row('SELECT id,email FROM foremat_squad WHERE id=? AND round_id=?', [$pid, $id]) ?? fail(404, 'Spieler nicht gefunden.');
        if ($later && $old['email'] !== null && $old['email'] === host_mail($id)) fail(422, FIELD . 'HCPI');
        if ($old['email'] !== null && $old['email'] === host_mail($id)) {
            $mail = $old['email']; // daran erkennt Foremat den Organisator
            run('UPDATE foremat_users SET hi=?, gender=? WHERE email=?', [$p['hi'], $p['gender'], $mail]);
        }
        if ($mail && row('SELECT id FROM foremat_squad WHERE round_id=? AND email=? AND id<>?', [$id, $mail, $pid])) fail(409, 'Diese E-Mail-Adresse ist schon im Kader.');
        if ($mail !== $old['email']) run('DELETE FROM foremat_meta WHERE k IN (?,?) AND v=?', ["cohost:$id", "cohost3:$id", $pid]); // andere E-Mail-Adresse: der Admin benennt den 2. Organisator neu
        run('UPDATE foremat_squad SET name=?, first_name=?, last_name=?, hi=?, gender=?, email=?, pending=? WHERE id=?', [$p['name'], $p['first'], $p['last'], $p['hi'], $p['gender'], $mail, $p['pending'], $pid]);
        set_nohcp($id, $pid, $blankHi);
        sync_days($id, fn($rd) => sync_player($rd, $pid, $p));
    });
    out(['ok' => true]);
}

function remove_player(string $id, array $d): never
{
    $id = root_id(my_round($id));
    tx(function () use ($id, $d) {
        my_round($id, true);
        $pid = ident($d['id'] ?? null) ?? fail(404, 'Spieler nicht gefunden.');
        $mail = row('SELECT email FROM foremat_squad WHERE id=? AND round_id=?', [$pid, $id])['email'] ?? null;
        if ($mail !== null && $mail === host_mail($id)) fail(409, 'Der Organisator gehört immer zum Kader. Spielt er nicht mit, entferne den Haken über dem Kader.');
        run('DELETE FROM foremat_squad WHERE id=? AND round_id=?', [$pid, $id]);
        run('DELETE FROM foremat_meta WHERE k IN (?,?) AND v=?', ["cohost:$id", "cohost3:$id", $pid]); // der 2. Organisator verliert mit dem Kaderplatz auch seine Rechte
        run('DELETE FROM foremat_push WHERE player=? AND round_id=?', [$pid, $id]);
        foreach (days($id, true) as $x) run('DELETE FROM foremat_scores WHERE round_id=? AND unit=?', [$x['id'], $pid]);
        sync_days($id, fn($rd) => drop_player($rd, $pid), true);
    });
    out(['ok' => true]);
}

/* Speichert die Einteilung: [{id?, time?, start?, players: [{id, tee?, team?}]}]. time und start nur, wenn der Flight vom Plan des Tages abweicht */
/* Blind-Partner: Zweierteams über alle Flights des Turniertags. Foremat lost die Spieler neu aus, sobald sich der Kreis der
   Teilnehmer ändert. Bleibt der Kreis gleich, bleiben die Paare erhalten, auch wenn Spieler den Flight wechseln. */
/* Zweierteams, bei ungerader Spielerzahl genau ein Dreierteam. $counts: Team-Nummer => Anzahl Spieler */
function blind_groups_ok(array $counts, int $n): bool
{
    $sizes = array_values($counts);
    if (array_filter($sizes, fn($k) => !in_array($k, [2, 3], true))) return false;
    return count(array_filter($sizes, fn($k) => $k === 3)) === $n % 2;
}

function blind_pairs(array $rd, array $flights): array
{
    $ids = $given = [];
    foreach ($flights as $f) foreach ($f['players'] as $p) {
        $ids[] = $p['id'];
        if (isset($p['pair'])) $given[$p['id']] = $p['pair']; // vom Entwurf: Mischen und Tauschen werden erst mit Speichern übernommen
    }
    if (!$ids) return $flights; // alle Flights zurückgesetzt: nichts zu paaren
    if (count($ids) < 2) fail(422, 'Blind-Partner: Am Turniertag braucht es mindestens zwei Spieler.');
    $complete = count($given) === count($ids) && !array_diff($ids, array_keys($given)) && blind_groups_ok(array_count_values($given), count($ids));
    if (!$complete) {
        $old = [];
        foreach ($rd['flights'] as $f) foreach ($f['players'] as $p) if (isset($p['pair'])) $old[$p['id']] = $p['pair'];
        if (count($old) === count($ids) && !array_diff($ids, array_keys($old))) $given = $old; // Kreis unverändert: Paare bleiben
        else { // neue Spieler oder fehlende Paare: Foremat lost den ganzen Tag neu aus
            shuffle($ids);
            $given = [];
            $n = count($ids);
            $last = $n % 2 ? $n - 3 : PHP_INT_MAX; // bei ungerader Zahl bilden die letzten drei ein Dreierteam
            foreach ($ids as $k => $id) $given[$id] = intdiv(min($k, $last), 2) + 1;
        }
    }
    foreach ($flights as &$f) foreach ($f['players'] as &$p) { $p['pair'] = $given[$p['id']]; $p['team'] = 1; }
    unset($f, $p);
    return $flights;
}

function save_flights(string $id, array $d): never
{
    tx(function () use ($id, $d) {
        $r = my_round($id, true);
        $rd = $r['rd'];
        if ($rd['finished']) fail(409, 'Dieser Turniertag ist beendet.');
        if ($rd['started'] && !($d['flights'] ?? [])) fail(409, 'Das Turnier läuft schon. Die Flights können nicht mehr gelöscht werden.'); // Zurücksetzen nur vor dem Start
        $people = array_column(squad(root_id($r)), null, 'id');
        $old = array_column($rd['flights'], null, 'id');
        $tees = array_column($rd['course']['tees'], 'id');
        $paid = !empty($rd['pay']) ? paid_ids(root_id($r)) : null; // Startgeld: nur bezahlte Spieler in die Flights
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
                $players[] = array_intersect_key($people[$pid], ['id' => 1, 'name' => 1, 'first' => 1, 'last' => 1, 'hi' => 1, 'gender' => 1])
                    + ['tee' => in_array($p['tee'] ?? null, $tees, true) ? $p['tee'] : default_tee($rd['course'], $people[$pid]['gender']),
                        'team' => ($rd['teamSize'] ?? 0) >= 3 ? 1 : (in_array($p['team'] ?? null, [1, 2], true) ? $p['team'] : default_team($rd, $j))]
                    + (!empty(FORMATS[$rd['format']]['blind']) && is_numeric($p['pair'] ?? null) ? ['pair' => (int)$p['pair']] : []);
            }
            // im Flight nach Team und Nachname; beim Einzel-Lochspiel bestimmt die Reihenfolge die Paarung
            if (!isset(FORMATS[$rd['format']]['pairs'])) usort($players, fn($a, $b) => [$a['team'], name_key($a)] <=> [$b['team'], name_key($b)]);
            $flights[] = ['id' => $known['id'] ?? code(6), 'code' => $known['code'] ?? code(12), 'players' => $players,
                'time' => clock($f['time'] ?? null), 'start' => choice($f['start'] ?? null, [null, 1, 10], 'Start ab Tee')]
                + (isset(FORMATS[$rd['format']]['agreed']) ? give_of($f, $known, $players, count(played_holes($rd))) : []);
        }
        if ($paid !== null && !$rd['started']) {
            $unpaid = array_values(array_filter(array_keys($used), fn($pid) => !isset($paid[$pid])));
            if ($unpaid) fail(422, 'Nur bezahlte Spieler können in einen Flight. Noch ohne Zahlungseingang: ' . implode(', ', array_map(fn($pid) => $people[$pid]['name'], $unpaid)) . '. Markiere die Zahlung im Kader oder nimm sie aus den Flights.');
        }
        // Flights mit weniger Spielern starten zuerst (3er vor 4er, 2er vor 3er). Gleich große bleiben in ihrer Reihenfolge.
        // Nach dem Start bleibt die Reihenfolge, sonst würden laufende Startzeiten springen. Eigene Startzeiten wandern mit dem Flight.
        if (!$rd['started']) $flights = flight_order($flights, $people);
        if (!empty(FORMATS[$rd['format']]['blind'])) $flights = blind_pairs($rd, $flights);
        save_round($id, ['flights' => $flights] + $rd);
    });
    out(['ok' => true]);
}

function set_state(string $id, string $what): never
{
    if ($what === 'start') later(fn() => push_started($id));
    change_round($id, function ($rd) use ($what, $id) {
        $was = state_of($rd);
        if ($what === 'reset' && $was !== 'draft') { // Testergebnisse weg, Kader, Flights und Einstellungen bleiben
            run('DELETE FROM foremat_scores WHERE round_id=?', [$id]);
            run('DELETE FROM foremat_cards WHERE round_id=?', [$id]);
            return ['started' => false, 'finished' => false] + $rd;
        }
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
    $sql = 'SELECT r.id,r.code,r.json,r.owner,u.name AS owner_name,(SELECT COUNT(*) FROM foremat_squad s WHERE s.round_id=r.id) AS n FROM foremat_rounds r LEFT JOIN foremat_users u ON u.id=r.owner WHERE r.parent IS NULL';
    $co = []; // Turniere, für die der Angemeldete 2. Organisator ist
    if ($me['role'] === 'org') foreach (rows('SELECT round_id,id FROM foremat_squad WHERE email=?', [$me['email']]) as $s) {
        foreach (["cohost:{$s['round_id']}", "cohost3:{$s['round_id']}"] as $k) if ((row('SELECT v FROM foremat_meta WHERE k=?', [$k])['v'] ?? null) === $s['id']) $co[] = $s['round_id'];
    }
    // Turniere, in denen die E-Mail-Adresse des Angemeldeten im Kader steht (auch wenn ein anderer sie angelegt hat)
    $play = $me['role'] === 'org' ? array_column(rows('SELECT DISTINCT COALESCE(r.parent,r.id) AS id FROM foremat_squad s JOIN foremat_rounds r ON r.id=s.round_id WHERE LOWER(s.email)=?', [strtolower((string)$me['email'])]), 'id') : [];
    $ids = array_values(array_unique(array_merge($co, $play)));
    $in = $ids ? ' OR r.id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')' : '';
    $list = $me['role'] === 'admin' ? rows("$sql ORDER BY r.created DESC") : rows("$sql AND (r.owner=?$in) ORDER BY r.created DESC", [$me['id'], ...$ids]);
    $out = array_map(function ($r) use ($me, $co) {
        $days = days($r['id']);
        $rd = $days[0]['rd'];
        $shown = pick_day($days, false);
        // Einzelmatches, in denen man nur im Kader steht, zeigt das Konto unter „Meine Golfplätze“, nicht in der Turnierliste
        if ($me['role'] !== 'admin' && $r['owner'] !== $me['id'] && !in_array((string)$r['id'], array_map('strval', $co), true) && !empty($rd['einzel'])) return null;
        return ['id' => count($days) > 1 ? pick_day($days, true)['id'] : $r['id'], 'code' => $shown['code'], 'einzel' => !empty($rd['einzel']), 'days' => count($days), 'until' => end($days)['rd']['date'], 'name' => $rd['name'], 'date' => $rd['date'], 'course' => $rd['course']['name'], 'format' => format_name($rd),
            'state' => state_all($days), 'logo' => $rd['logo'] ?? null, 'players' => (int)$r['n'], 'owner' => $r['owner_name'] ?? 'Admin'] + ($me['role'] === 'admin' ? ['ownerId' => $r['owner'], 'coHost' => co_host($r['id'])['name'] ?? null, 'coHost3' => co_host($r['id'], 3)['name'] ?? null] : ['mine' => $r['owner'] === $me['id'], 'player' => $r['owner'] !== $me['id'] && !in_array((string)$r['id'], array_map('strval', $co), true)]);
    }, $list);
    return array_values(array_filter($out, fn($x) => $x !== null));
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
    foreach ($rd['flights'] as $i => $f) $status[] = ['start' => start_of($rd, $i), 'phones' => (int)($on[$f['code']] ?? 0), 'done' => null, 'units' => []];
    $problem = null;
    try {
        check_ready($rd);
        foreach (cards($r) as $i => $c) $status[$i]['card'] = $c;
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
    $root = root_id($r);
    $squad = squad($root);
    $me = need_user();
    $days = days($root);
    $nr = array_search($id, array_column($days, 'id'), true);
    $prev = $nr > 0 ? array_map(fn($f) => array_column($f['players'], 'id'), $days[$nr - 1]['rd']['flights']) : [];
    $met = []; // Flights der anderen Tage, damit "Automatisch verteilen" neue Zusammensetzungen bildet
    foreach ($days as $x) if ($x['id'] !== $id) foreach ($x['rd']['flights'] as $f) $met[] = array_column($f['players'], 'id');
    return ['id' => $id, 'root' => $root, 'nr' => $nr + 1, 'days' => day_list($days), 'prev' => $prev, 'met' => $met, 'cup' => ($m = cup_map($days, empty($rd['hostOut']) ? $squad : array_filter($squad, fn($p) => !$p['host']))) ? ['names' => cup_names($days[0]['rd']), 'map' => $m] : null, 'all' => state_all($days), 'groups' => net_groups($days, empty($rd['hostOut']) ? $squad : array_filter($squad, fn($p) => !$p['host'])), 'hostOut' => !empty($rd['hostOut']),
        'organizer' => ['name' => $r['owner'] ? (row('SELECT name FROM foremat_users WHERE id=?', [$r['owner']])['name'] ?? 'Admin') : 'Admin', 'admin' => !$r['owner'], 'plays' => !empty(row('SELECT v FROM foremat_meta WHERE k=?', ["adminhost:$root"])) && !($rd['hostOut'] ?? false)],
        'needHost' => $me['role'] === 'org' && $me['id'] === $r['owner'] && state_all($days) === 'draft' && !array_filter($squad, fn($p) => $p['host']) && !gross_only($days),
        'grossOnly' => gross_only($days),
        'mine' => $me['role'] === 'admin' || $me['id'] === $r['owner'] || is_co_host($r, $me), 'coHost' => cohost_info($root), 'coHost3' => cohost_info($root, 3),
        'code' => $r['code'], 'kasse' => treasurer_of($root), 'invText' => tour_invite_of($root, $r['owner'] ?? null), 'invite' => array_column($days, 'invite', 'id')[$root],'state' => state_of($rd), 'round' => $rd, 'squad' => gross_only($days) ? array_map(fn($p) => array_merge($p, ['hi' => null]), $squad) : $squad, 'status' => $status, 'problem' => $problem, 'holes' => count($played)];
}

function admin_state(): array
{
    $users = rows('SELECT u.id,u.name,u.first_name AS first,u.last_name AS last,u.club,u.phone,u.kind,u.email,u.verified,u.blocked,u.created,(SELECT COUNT(*) FROM foremat_rounds r WHERE r.owner=u.id AND r.parent IS NULL) AS rounds FROM foremat_users u ORDER BY u.created DESC');
    foreach ($users as &$u) {
        $u['ads'] = (bool)(ads_of($u['id'])['granted'] ?? false);
        $u['name'] = display_name($u);
    }
    unset($u);
    $rounds = list_rounds();
    // Zähler für den Admin: aktiv = bestätigt und nicht gesperrt; Organisator = aktives Konto mit mindestens einem eigenen Turnier oder Einzelmatch
    $active = array_filter($users, fn($u) => (int)$u['verified'] === 1 && (int)$u['blocked'] === 0);
    $counts = [
        'users' => count($active),
        'organisers' => count(array_filter($active, fn($u) => (int)$u['rounds'] > 0)),
        'tournaments' => count(array_filter($rounds, fn($r) => empty($r['einzel']))),
        'singles' => count(array_filter($rounds, fn($r) => !empty($r['einzel']))),
        'started' => count(array_filter($rounds, fn($r) => $r['state'] !== 'draft')),
    ];
    return ['counts' => $counts, 'rounds' => $rounds, 'users' => $users, 'courses' => (int)row('SELECT COUNT(*) AS n FROM foremat_courses')['n'],
        'reports' => report_list(), 'devices' => (int)row('SELECT COUNT(*) AS n FROM foremat_sessions WHERE user_id IS NULL AND created>?', [time() - SESSION_DAYS * 86400])['n'],
        'pinInConfig' => !empty(config()['pin']), 'claude' => has_claude(), 'mysql' => is_mysql(), 'mail' => mail_on()];
}

// ---------- Teamwertung ----------

/* Alle Teilnehmer in 2 oder 3 Teams. Nach HCPI hin und zurück verteilt: die Besten an Team 1, 2, 3, die Nächsten an 3, 2, 1 und so weiter, so werden die Teams gleich stark.
   Sobald ein Tag läuft, gilt die Einteilung aus dessen Spielern mit ihrem damaligen HCPI; wer erst an einem späteren Tag dazukommt, geht ins kleinste Team.
   Vor dem Start zählt der ganze Kader (squad) mit. Ergebnis: Spieler-ID => Team 0 bis 2, null ohne Teamwertung */
function cup_map(array $days, array $squad = []): ?array
{
    $n = $days[0]['rd']['teamCup'] ?? 0;
    if (!$n) return null;
    $on = (bool)array_filter($days, fn($d) => $d['rd']['started']);
    $base = $more = [];
    foreach ($days as $d) foreach ($d['rd']['flights'] as $f) foreach ($f['players'] as $p) {
        if (!$on || $d['rd']['started']) $base[$p['id']] ??= $p;
        else $more[$p['id']] ??= $p;
    }
    if (!$on) foreach ($squad as $p) if (!($p['pending'] ?? false)) $base[$p['id']] ??= $p;
    $sort = function (array $list): array {
        uasort($list, fn($a, $b) => [(float)$a['hi'], name_key($a)] <=> [(float)$b['hi'], name_key($b)]);
        return array_map('strval', array_keys($list));
    };
    $map = [];
    foreach ($sort($base) as $i => $id) $map[$id] = intdiv($i, $n) % 2 ? $n - 1 - $i % $n : $i % $n;
    foreach ($sort(array_diff_key($more, $map)) as $id) {
        $size = array_fill(0, $n, 0);
        foreach ($map as $t) $size[$t]++;
        $map[$id] = array_search(min($size), $size, true);
    }
    return $map;
}

const TEAM_COLORS = ['blau' => 'Blau', 'rot' => 'Rot', 'gruen' => 'Grün', 'gelb' => 'Gelb', 'orange' => 'Orange', 'lila' => 'Lila', 'schwarz' => 'Schwarz', 'weiss' => 'Weiß', 'tuerkis' => 'Türkis', 'pink' => 'Pink'];

/* Name und Farbe jedes Teams: [{name: 'Team Blau', color: 'blau'}, …] */
function cup_names(array $rd): array
{
    $cols = array_slice(array_merge($rd['teamColors'] ?? [], array_keys(TEAM_COLORS)), 0, 10);
    $cols = array_values(array_unique($cols));
    return array_map(fn($i) => ['name' => 'Team ' . TEAM_COLORS[$cols[$i]], 'color' => $cols[$i]], range(0, ($rd['teamCup'] ?? 0) - 1));
}

/* Ergebnis jedes Spielers an einem Tag: Netto, bei reinen Bruttoformen Brutto. Im Zählspiel zu Par, sonst Stableford-Punkte. In Teamformen zählt das Teamergebnis für jeden Spieler */
function cup_values(array $rd, array $units, array $scores): array
{
    [$rows, $type] = cup_rows($rd, $units, $scores);
    $vals = [];
    foreach ($rows as $r) foreach ($r['ids'] as $id) $vals[(string)$id] = $r['value'];
    return [$vals, $type];
}

/* Ergebnis jeder Einheit (Spieler oder Team) an einem Tag: [[{ids, name, flight, value}, …], 'stroke'|'stableford']; ohne Ergebnis nicht dabei */
function cup_rows(array $rd, array $units, array $scores): array
{
    if ($rd['format'] === 'bbb') { // Punkte statt Schläge
        $rows = [];
        foreach (bbb_rows($rd, $units, $scores, true) as $r) if ($r['thru']) $rows[] = ['ids' => $r['ids'], 'name' => $r['name'], 'flight' => $r['flight'], 'value' => $r['sort']];
        return [$rows, 'stableford'];
    }
    $net = !isset(FORMATS[$rd['format']]['gross']) && !isset(FORMATS[$rd['format']]['string']);
    if (!isset(FORMATS[$rd['format']]['scoring']) || $rd['scoring'] === 'holes') $rd = ['format' => 'stableford', 'scoring' => 'stableford'] + $rd; // Best Ball Aggregate, Lochpunkte: jeder Spieler mit seinen Stableford-Punkten
    $type = scoring_of($rd, $net) === 'stroke' ? 'stroke' : 'stableford';
    $rows = [];
    foreach (ranking($rd, $units, $scores, $net, true) as $r) {
        if ($r['thru'] && !($type === 'stroke' && $r['nr'])) $rows[] = ['ids' => $r['ids'], 'name' => $r['name'], 'flight' => $r['flight'], 'value' => $type === 'stroke' ? $r['toPar'] : $r['points']];
    }
    return [$rows, $type];
}

/* Lochpunkte über alle Tage: jeder Spieler bekommt die Punkte seines Teams, auch wenn die Teams jeden Tag neu gemischt werden. */
function hole_total(array $days, array $list, array $cups): array
{
    $rows = [];
    foreach ($list as $k => $d) {
        $people = array_column(array_merge(...array_column($d['rd']['flights'], 'players')), null, 'id');
        foreach (aggregate($d['rd'], build_units($d['rd']), load_scores($d['id'])) as $m) {
            foreach ([0, 1] as $s) {
                [$mp, $up, $res] = side_result($m, $s);
                foreach ($m['ids'][$s] as $id) {
                    $p = $people[$id];
                    $rows[$id] ??= ['ids' => [$id], 'name' => display_name($p), 'key' => name_key($p), 'cup' => isset($cups[(string)$id]) ? [$cups[(string)$id]] : [], 'days' => [], 'sort' => 0.0, 'up' => 0, 'thru' => 0];
                    if ($mp === null) continue;
                    $rows[$id]['days'][$k + 1][] = $res;
                    $rows[$id]['sort'] += $mp;
                    $rows[$id]['up'] += $up;
                    $rows[$id]['thru'] = count($rows[$id]['days']);
                }
            }
        }
    }
    $rows = array_values($rows);
    usort($rows, fn($a, $b) => [!$a['thru'], -$a['sort'], -$a['up'], $a['key']] <=> [!$b['thru'], -$b['sort'], -$b['up'], $b['key']]);
    foreach ($rows as $i => &$r) {
        $same = $i && [$rows[$i - 1]['sort'], $rows[$i - 1]['up']] === [$r['sort'], $r['up']] && $rows[$i - 1]['pos'];
        $r['pos'] = !$r['thru'] ? null : ($same ? $rows[$i - 1]['pos'] : $i + 1);
        $r['days'] = (object)$r['days'];
        unset($r['key']);
    }
    unset($r);
    return ['days' => array_map(fn($k) => $k + 1, array_keys($list)), 'rows' => $rows];
}

/* Ryder Cup: Lochspiel mit Teamwertung. Jede Partie bringt dem Team der Sieger 1 Punkt, geteilt je ½.
   Gewertet werden nur Partien, in denen jede Seite aus einem Team besteht und beide Seiten verschiedene Teams sind.
   Ergebnis: [Team => [Punkte entschieden, Punkte nach Zwischenstand, [Partien]]], Zahl nicht gewerteter Partien */
function cup_match_points(array $days, array $rd, array $units, array $scores): array
{
    $map = cup_map($days) ?? [];
    $res = kind_of($rd) === 'aggregate' ? aggregate($rd, $units, $scores) : matches($rd, $units, $scores);
    $out = [];
    $skip = 0;
    foreach (match_groups($rd, $units) as $k => $sides) {
        $m = $res[$k];
        $t = array_map(fn($side) => array_values(array_unique(array_map(fn($id) => $map[(string)$id] ?? null, array_merge(...array_column($side, 'ids'))))), $sides);
        if (count($t[0]) !== 1 || count($t[1]) !== 1 || $t[0][0] === null || $t[1][0] === null || $t[0][0] === $t[1][0]) {
            $skip++;
            continue;
        }
        foreach ([0, 1] as $s) {
            $pts = $m['leader'] === 0 ? 0.5 : ($m['leader'] === ($s ? -1 : 1) ? 1.0 : 0.0);
            $team = $t[$s][0];
            $out[$team] ??= [0.0, 0.0, []];
            if (!$m['thru']) $pts = null;
            if ($m['done']) $out[$team][0] += $pts;
            if ($pts !== null) $out[$team][1] += $pts;
            $out[$team][2][] = ['name' => ($s ? $m['b'] : $m['a']) . ' gegen ' . ($s ? $m['a'] : $m['b']) . ' (' . ($m['leader'] === ($s ? 1 : -1) ? ($m['done'] ? 'verloren' : 'zurück') : $m['status']) . ')', 'value' => $m['done'] ? $pts : null, 'dropped' => false];
        }
    }
    return [$out, $skip];
}

/* Teamwertung aus Matchpunkten, gleiche Form wie cup_board(). value = entschiedene Punkte, live = mit laufenden Partien */
function cup_match_board(array $rd0, array $pts, int $skip, int $days = 0): array
{
    $teams = [];
    foreach (cup_names($rd0) as $i => ['name' => $name, 'color' => $color]) {
        [$done, $live, $list] = $pts[$i] ?? [0.0, 0.0, []];
        $teams[] = ['nr' => $i + 1, 'name' => $name, 'color' => $color, 'value' => $done, 'live' => $live, 'count' => count($list), 'players' => $list];
    }
    usort($teams, fn($a, $b) => [-$a['value'], -$a['live']] <=> [-$b['value'], -$b['live']] ?: $a['nr'] <=> $b['nr']);
    $any = array_sum(array_column($teams, 'live')) > 0;
    foreach ($teams as $k => &$t) $t['pos'] = !$any ? null : ($k && [$teams[$k - 1]['value'], $teams[$k - 1]['live']] === [$t['value'], $t['live']] ? $teams[$k - 1]['pos'] : $k + 1);
    unset($t);
    return ['type' => 'match', 'score' => 'match', 'teams' => $teams] + ($skip ? ['skipped' => $skip] : []) + ($days ? ['days' => $days] : []);
}

// ---------- Flight gegen Flight ----------

/* Kann an diesem Tag Flight gegen Flight gespielt werden? Nicht im Lochspiel (dort spielen die Teams im Flight gegeneinander) und nicht bei Spaßwertungen */
function flight_cup_day(array $rd): bool
{
    return !empty($rd['flightCup']) && !in_array(FORMATS[$rd['format']]['kind'], ['match', 'fun', 'skins'], true) && ($rd['scoring'] ?? null) !== 'match' && kind_of($rd) !== 'duel';
}

/* Die Teams: die Flights des ersten Tags. Spieler-ID => Team 0, 1, 2 … und die Namen (Flight 1 mit Tee Time) */
function flight_teams(array $days): ?array
{
    if (empty($days[0]['rd']['flightCup'])) return null;
    $first = null;
    foreach ($days as $d) if (array_filter($d['rd']['flights'], fn($f) => $f['players'])) { $first = $d['rd']; break; }
    if (!$first) return ['map' => [], 'names' => []];
    $map = $names = [];
    foreach (array_values(array_filter($first['flights'], fn($f) => $f['players'])) as $i => $f) {
        foreach ($f['players'] as $p) $map[(string)$p['id']] = $i;
        $names[] = 'Flight ' . ($i + 1);
    }
    return ['map' => $map, 'names' => $names];
}

/* Wertung Flight gegen Flight aus den Ergebnissen der Einheiten (cup_rows). Gleiche Form wie cup_board(), Teams ohne Farbe.
   Wer am ersten Tag nicht dabei war, zählt für den Flight, mit dem er spielt. */
function flight_board(array $days, array $rows, string $type): ?array
{
    $ft = flight_teams($days);
    if (!$ft || !$ft['names']) return null;
    $rd = $days[0]['rd'];
    $low = $type === 'stroke';
    $byFlight = [];
    foreach ($rows as $r) foreach ($r['ids'] as $id) if (isset($ft['map'][(string)$id])) $byFlight[$r['flight']] ??= $ft['map'][(string)$id];
    $got = array_fill(0, count($ft['names']), []);
    foreach ($rows as $r) {
        $t = null;
        foreach ($r['ids'] as $id) if (isset($ft['map'][(string)$id])) { $t = $ft['map'][(string)$id]; break; }
        $t ??= $byFlight[$r['flight']] ?? null;
        if ($t !== null) $got[$t][] = $r;
    }
    $better = fn($a, $b) => [$a === null, $low ? $a : -$a] <=> [$b === null, $low ? $b : -$b];
    $teams = [];
    foreach ($ft['names'] as $i => $name) {
        $vals = array_column($got[$i], 'value');
        $drop = $rd['teamScore'] === 'drop' && count($vals) > 1 ? array_search($low ? max($vals) : min($vals), $vals, true) : null;
        $use = $drop === null ? $vals : array_values(array_diff_key($vals, [$drop => 1]));
        $value = !$use ? null : ($rd['teamScore'] === 'avg' ? round(array_sum($use) / count($use), 1) : array_sum($use));
        $players = array_map(fn($k, $r) => ['name' => $r['name'], 'value' => $r['value'], 'dropped' => $k === $drop], array_keys($got[$i]), $got[$i]);
        usort($players, fn($a, $b) => $better($a['value'], $b['value']));
        $teams[] = ['nr' => $i + 1, 'name' => $name, 'color' => null, 'value' => $value, 'count' => count($use), 'players' => $players];
    }
    usort($teams, fn($a, $b) => $better($a['value'], $b['value']) ?: $a['nr'] <=> $b['nr']);
    foreach ($teams as $k => &$t) $t['pos'] = $t['value'] === null ? null : ($k && $teams[$k - 1]['value'] === $t['value'] ? $teams[$k - 1]['pos'] : $k + 1);
    unset($t);
    return ['kind' => 'flight', 'type' => $type, 'score' => $rd['teamScore'], 'teams' => $teams];
}

/* Mehrere Tage: Wert eines Flights = Summe seiner Tageswerte. Gezählt werden die begonnenen Tage mit derselben Zählweise wie der erste. */
function flight_total(array $days): ?array
{
    if (empty($days[0]['rd']['flightCup'])) return null;
    $type = null;
    $sum = [];
    $base = null;
    $n = 0;
    foreach ($days as $d) {
        if (!$d['rd']['started'] || !flight_cup_day($d['rd'])) continue;
        [$rows, $t] = cup_rows($d['rd'], build_units($d['rd']), load_scores($d['id']));
        $type ??= $t;
        if ($t !== $type) continue;
        $b = flight_board($days, $rows, $t);
        if (!$b) continue;
        $n++;
        $base ??= $b;
        foreach ($b['teams'] as $x) if ($x['value'] !== null) $sum[$x['nr']] = ($sum[$x['nr']] ?? 0) + $x['value'];
    }
    if (!$base || $n < 2) return $base;
    $low = $type === 'stroke';
    $teams = array_map(fn($x) => ['value' => isset($sum[$x['nr']]) ? round($sum[$x['nr']], 1) : null, 'players' => [], 'count' => 0] + $x, $base['teams']);
    $better = fn($a, $b) => [$a === null, $low ? $a : -$a] <=> [$b === null, $low ? $b : -$b];
    usort($teams, fn($a, $b) => $better($a['value'], $b['value']) ?: $a['nr'] <=> $b['nr']);
    foreach ($teams as $k => &$t) $t['pos'] = $t['value'] === null ? null : ($k && $teams[$k - 1]['value'] === $t['value'] ? $teams[$k - 1]['pos'] : $k + 1);
    unset($t);
    return ['kind' => 'flight', 'type' => $type, 'score' => $base['score'], 'days' => $n, 'teams' => $teams];
}

/* Teamwertung über mehrere Tage: jedes Team hat an jedem Tag ein Teamergebnis (wie an diesem Tag berechnet). Der schlechteste Tag wird gestrichen, wenn mehr als ein Tag gespielt ist. Ergebnis: Team-Nr => ['value', 'days' => [['day', 'value', 'dropped']]] */
function cup_days_total(array $days, array $started, string $type): array
{
    $low = $type === 'stroke';
    $per = [];
    foreach ($started as $d) {
        $teams = (live_state($d['id'], null)['cup'] ?? [])['teams'] ?? []; // Teamergebnis dieses Tages, so wie es der Tag selbst anzeigt
        foreach ($teams as $t) if ($t['value'] !== null) $per[$t['nr']][] = ['day' => $d['nr'], 'value' => $t['value'], 'dropped' => false];
    }
    $res = [];
    foreach ($per as $nr => $list) {
        if (count($list) > 1) {
            $pick = null;
            foreach ($list as $i => $x) if ($pick === null || ($low ? $x['value'] > $list[$pick]['value'] : $x['value'] < $list[$pick]['value'])) $pick = $i;
            $list[$pick]['dropped'] = true; // schlechtester Tag
        }
        $kept = array_values(array_map(fn($x) => $x['value'], array_filter($list, fn($x) => !$x['dropped'])));
        $value = !$kept ? null : ($days[0]['rd']['teamScore'] === 'avg' ? round(array_sum($kept) / count($kept), 1) : array_sum($kept));
        $res[$nr] = ['value' => $value, 'days' => $list];
    }
    return $res;
}

/* Teamwertung aus den Ergebnissen der Spieler (vals: Spieler-ID => Wert). Wer noch kein Ergebnis hat, zählt nicht mit. */
function cup_board(array $days, array $vals, string $type): ?array
{
    $map = cup_map($days);
    if (!$map) return null;
    $rd = $days[0]['rd'];
    $low = $type === 'stroke';
    $people = [];
    foreach ($days as $d) foreach ($d['rd']['flights'] as $f) foreach ($f['players'] as $p) $people[(string)$p['id']] ??= $p;
    $vals = array_combine(array_map('strval', array_keys($vals)), $vals);
    $better = fn($a, $b) => [$a === null, $low ? $a : -$a] <=> [$b === null, $low ? $b : -$b];
    $teams = [];
    foreach (cup_names($rd) as $i => ['name' => $name, 'color' => $color]) {
        $ids = array_map('strval', array_keys(array_filter($map, fn($t) => $t === $i)));
        $got = array_intersect_key($vals, array_flip($ids));
        $drop = $rd['teamScore'] === 'drop' && count($got) > 1 ? (string)array_search($low ? max($got) : min($got), $got, true) : null;
        $use = $drop === null ? $got : array_diff_key($got, [$drop => 1]);
        $value = !$use ? null : ($rd['teamScore'] === 'avg' ? round(array_sum($use) / count($use), 1) : array_sum($use));
        $players = array_map(fn($id) => ['name' => display_name($people[$id]), 'value' => $vals[$id] ?? null, 'dropped' => $id === $drop], array_values(array_filter($ids, fn($id) => isset($people[$id]))));
        usort($players, fn($a, $b) => $better($a['value'], $b['value']));
        $teams[] = ['nr' => $i + 1, 'name' => $name, 'color' => $color, 'value' => $value, 'count' => count($use), 'players' => $players];
    }
    usort($teams, fn($a, $b) => $better($a['value'], $b['value']) ?: $a['nr'] <=> $b['nr']);
    foreach ($teams as $k => &$t) $t['pos'] = $t['value'] === null ? null : ($k && $teams[$k - 1]['value'] === $t['value'] ? $teams[$k - 1]['pos'] : $k + 1);
    unset($t);
    return ['type' => $type, 'score' => $rd['teamScore'], 'teams' => $teams];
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
    $v = viewing();
    if (str_starts_with($v, 'player:')) $p = row('SELECT *,first_name AS first,last_name AS last FROM foremat_squad WHERE round_id=? AND id=?', [root_id($r), substr($v, 7)]); // Vorschau des Admins
    else $p = $s === '' || $v !== '' ? null : row('SELECT *,first_name AS first,last_name AS last FROM foremat_squad WHERE round_id=? AND secret=?', [root_id($r), $s]);
    $u = $p ? null : who(); // der angemeldete Organisator braucht für sein eigenes Turnier keinen zweiten Login
    if ($u && $u['role'] === 'org' && (($u['id'] === $r['owner'] && empty($r['rd']['hostOut'])) || is_co_host($r, $u))) $p = row('SELECT *,first_name AS first,last_name AS last FROM foremat_squad WHERE round_id=? AND email=?', [root_id($r), $u['email']]);
    if ($p && (string)$p['last'] === '') [$p['first'], $p['last']] = split_name($p['name']);
    return $p ? ['name' => display_name($p)] + $p : null;
}

/* Merkt sich den ersten Aufruf der Einladung mit dem persönlichen Zugang des Spielers. Vorschau des Admins zählt nicht. */
function mark_opened(array $r, ?array $p): void
{
    if (!$p || viewing() !== '' || !empty($p['opened'])) return;
    run('UPDATE foremat_squad SET opened=? WHERE id=? AND opened IS NULL', [time(), $p['id']]);
}

function invite_state(array $root, ?array $p): array
{
    $days = days($root['id']);
    $r = pick_day($days, true);
    $rd = $r['rd'];
    $owner = $r['owner'] ? row('SELECT name FROM foremat_users WHERE id=?', [$r['owner']]) : null;
    $out = ['account' => who()['role'] ?? null, 'name' => $rd['name'], 'date' => $rd['date'], 'start' => start_of($rd), 'course' => $rd['course']['name'], 'country' => $rd['course']['country'], 'format' => format_name($rd), 'info' => format_info($rd),
        'organizer' => $owner['name'] ?? null, 'photo' => photo_of($r['owner']), 'state' => state_all($days), 'days' => day_list($days), 'logo' => $rd['logo'] ?? null, 'icon' => $rd['icon'] ?? null, 'theme' => $rd['theme'] ?? null, 'description' => $rd['description'] ?? '', 'docs' => public_docs($rd), 'pay' => $rd['pay'] ?? null, 'grossOnly' => gross_only($days), 'clubs' => !empty(FORMATS[$rd['format']]['clubs']), 'me' => null];
    if (!$p) return $out;
    $out['me'] = ['name' => $p['name'], 'locked' => time() >= details_deadline($root['id']), 'first' => $p['first'] ?: $p['last'], 'hi' => (float)$p['hi'], 'last' => $p['last'], 'checked' => (int)(row('SELECT v FROM foremat_meta WHERE k=?', ['checked:' . $root['id'] . ':' . $p['id']])['v'] ?? 0) ?: null, 'email' => $p['email'], 'gender' => $p['gender'], 'pending' => (bool)$p['pending'], 'transport' => transport_of($root['id'], (string)$p['id']), 'dog' => dog_of($root['id'], (string)$p['id']), 'clubs' => clubs_of($root['id'], (string)$p['id']), 'paid' => isset(paid_ids($root['id'])[(string)$p['id']]), 'flight' => null, 'pushKey' => push_key(), 'host' => $p['email'] !== null && $p['email'] === host_mail($root['id'])];
    foreach ($days as $k => $x) {
        foreach ($x['rd']['flights'] as $i => $f) {
            if (!in_array($p['id'], array_column($f['players'], 'id'), true)) continue;
            $on = $x['rd']['started'];
            $out['days'][$k] = ['start' => start_of($x['rd'], $i)] + $out['days'][$k] + ['flight' => $i + 1, 'mates' => array_values(array_map(fn($x) => mate_label($root['id'], $x), array_filter($f['players'], fn($x) => $x['id'] !== $p['id']))), 'scorer' => $on ? $f['code'] : null, 'card' => $on ? card_view(cards($x)[$i], ['player' => $p, 'org' => false]) : null];
            if ($x['id'] === $r['id']) $out['me'] = array_intersect_key($out['days'][$k], ['start' => 1, 'flight' => 1, 'mates' => 1, 'scorer' => 1, 'card' => 1]) + $out['me'];
        }
    }
    return $out + ['code' => pick_day($days, false)['code']];
}

/* Turniercode für die Anmeldung mit E-Mail: frei wählbar, leer = bisheriger Code oder ein neuer. */
function login_code(mixed $v, ?string $old): string
{
    $c = is_string($v) ? strtoupper(trim($v)) : '';
    if ($c === '') return $old ?: random_code();
    return preg_match('/^[A-Z0-9]{4,20}$/D', $c) ? $c : fail(422, 'Der Turniercode braucht 4 bis 20 Buchstaben oder Ziffern, ohne Leerzeichen.');
}

function random_code(): string
{
    $alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // ohne I, L, O, 0, 1 – leicht abzutippen
    $s = '';
    for ($i = 0; $i < 8; $i++) $s .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    return $s;
}

/* Anmeldung über die E-Mail-Adresse des Spielers und den Turniercode. Gibt den persönlichen Zugang zurück, wie bei der Einladung. */
function join_login(string $code, array $d): never
{
    $r = invited($code);
    $mail = email($d['email'] ?? null);
    $try = throttle("login:{$r['id']}:$mail", 5, 900);
    $given = strtoupper(trim(is_string($d['code'] ?? null) ? $d['code'] : ''));
    $want = (string)($r['rd']['loginCode'] ?? '');
    $p = row('SELECT id,name,secret FROM foremat_squad WHERE round_id=? AND email=?', [root_id($r), $mail]);
    if (!$p || $want === '' || $given === '' || !hash_equals($want, $given)) fail(403, 'E-Mail oder Turniercode stimmen nicht.');
    // Organisatoren 2 und 3 haben ein eigenes Konto: zusätzlich zum Turniercode das Passwort des Kontos
    $orgIds = array_filter(array_map(fn($n) => co_host(root_id($r), $n)['id'] ?? null, [2, 3]));
    if (in_array($p['id'], $orgIds, true)) {
        $pw = is_string($d['password'] ?? null) ? $d['password'] : '';
        if ($pw === '') { // das Formular fragt jetzt nach dem Passwort, es wurde noch nichts geprüft
            forgive($try);
            out(['needPassword' => true]);
        }
        $u = row('SELECT id,hash,verified,blocked FROM foremat_users WHERE email=?', [$mail]);
        if (!$u || !password_verify($pw, $u['hash']) || !$u['verified'] || $u['blocked']) fail(403, 'Das Passwort deines Organisator-Kontos stimmt nicht. Bitte prüfe es oder setze es über „Passwort vergessen?“ zurück.');
        $token = bin2hex(random_bytes(32));
        run('DELETE FROM foremat_sessions WHERE created<?', [time() - SESSION_DAYS * 86400]);
        run('INSERT INTO foremat_sessions(token,created,user_id) VALUES(?,?,?)', [hash('sha256', $token), time(), $u['id']]);
        forgive($try);
        out(['secret' => $p['secret'], 'name' => $p['name'], 'token' => $token]);
    }
    forgive($try);
    out(['secret' => $p['secret'], 'name' => $p['name']]);
}

/* Passwortfeld sofort zeigen: gehört die E-Mail zu einem Organisator 2 oder 3 dieses Turniers? Verrät nur Ja oder Nein. */
function join_pwcheck(string $code, array $d): never
{
    $r = invited($code);
    throttle('pwcheck:' . ip(), 30, 900);
    $mail = is_string($d['email'] ?? null) ? strtolower(trim($d['email'])) : '';
    $p = $mail === '' ? null : row('SELECT id FROM foremat_squad WHERE round_id=? AND email=?', [root_id($r), $mail]);
    $orgIds = array_filter(array_map(fn($n) => co_host(root_id($r), $n)['id'] ?? null, [2, 3]));
    out(['needPassword' => $p !== null && in_array($p['id'], $orgIds, true)]);
}

/* Neue Anmeldung oder erneutes Anmelden mit derselben E-Mail und demselben HCPI. */
function join_round(string $code, array $d): never
{
    $r = invited($code);
    $mail = email($d['email'] ?? null);
    $gross = root_gross($r['id']);
    $hi = hcpi_opt($d['hi'] ?? null, $gross) ?? 54.0; // ohne HCPI (nur Zählspiel): Platzhalter
    $try = throttle("join:{$r['id']}:$mail", 8, 900);
    $old = row('SELECT * FROM foremat_squad WHERE round_id=? AND email=?', [$r['id'], $mail]);
    if ($old && !$old['pending']) {
        if (!$gross && abs((float)$old['hi'] - (float)$hi) > .01) fail(403, 'Diese E-Mail-Adresse ist schon angemeldet, aber mit einem anderen HCPI. Gib den HCPI von deiner Anmeldung ein oder frag den Organisator.');
        forgive($try);
        out(['secret' => $old['secret']]);
    }
    if (state_all(days($r['id'])) === 'done') fail(409, 'Das Turnier ist beendet. Neue Anmeldungen nimmt nur noch der Organisator vor.');
    if ($mail === host_mail($r['id'])) fail(409, 'Mit dieser E-Mail-Adresse ist der Organisator registriert. Melde dich als Organisator an, dann kommst du automatisch in den Kader.');
    if (trim((string)(is_string($d['last'] ?? $d['name'] ?? null) ? $d['last'] ?? $d['name'] : '')) === '') fail(422, 'Du bist noch nicht angemeldet. Bitte gib auch Vorname und Nachname ein.');
    $p = player_fields($d, $gross);
    if (($d['consent'] ?? null) !== true) fail(422, 'Bitte stimme der Speicherung deiner Daten zu.');
    need_terms($d);
    throttle('join-ip:' . ip(), 60, 3600);
    $new = null; $merged = false;
    tx(function () use ($r, $p, $mail, &$new, &$merged) {
        get_round($r['id'], true); // Sperre gegen doppelte Anmeldung
        $new = prepared($r['id'], $p, $mail);
        $merged = (bool)$new;
        if (!$new) {
            $new = add_player($r['id'], $p + ['terms' => time()], $mail);
            return;
        }
        // Der Organisator hat den Spieler schon mit Namen eingetragen: nur die fehlenden Angaben ergänzen, Flight und Abschlag passen sich an
        run('UPDATE foremat_squad SET name=?, first_name=?, last_name=?, hi=?, gender=?, email=?, terms=?, pending=0 WHERE id=?', [$p['name'], $p['first'], $p['last'], $p['hi'], $p['gender'], $mail, time(), $new['id']]);
        sync_days($r['id'], fn($rd) => sync_player($rd, $new['id'], $p));
    });
    set_nohcp($r['id'], (string)$new['id'], $gross && hi_blank($d['hi'] ?? null));
    save_extras($r['id'], (string)$new['id'], $d); // Fahrt und Hund schon bei der Anmeldung
    // Fall a): selbst angemeldet – die Bestätigung enthält gleich den Turniercode. Fall b) (vom Organisator angelegt) verschickt der Organisator selbst.
    if (!$merged && $new['email'] && mail_on()) {
        $name = $r['rd']['name'] ?? 'dein Turnier';
        $pay = $r['rd']['pay'] ?? null ? "\n\nStartgeld: " . ($r['rd']['pay']['amount'] ?: 'siehe Einladung') . ($r['rd']['pay']['link'] ? "\nBezahlen per PayPal: {$r['rd']['pay']['link']} (Verwendungszweck: dein Name). Der Organisator gibt dich nach Zahlungseingang frei." : '') : '';
        send_mail($new['email'], "Anmeldung: $name", "Hallo {$p['first']},\n\ndu bist für das Turnier \"$name\" angemeldet.\n\nZum Anmelden brauchst du:\n- deine E-Mail-Adresse: {$new['email']}\n- den Turniercode: {$r['rd']['loginCode']}\n\nDie Einladung öffnest du hier: " . app_link('einladung/' . $r['invite']) . $pay . "\n\nTipps:\n- Homescreen: Öffne die Einladung in Safari (iPhone) oder Chrome (Android) und lege sie über Teilen „Zum Home-Bildschirm“ bzw. Menü „Zum Startbildschirm hinzufügen“ ab. Lege das Symbol immer von diesem Link aus an.\n- Benachrichtigungen: Schalte sie auf der Einladungsseite nach der Anmeldung ein. Dann erinnert dich Foremat 1 Stunde und 15 Minuten vor deinem Start.");
    }
    out(['secret' => $new['secret'], 'merged' => $merged]); // merged: ein Eintrag des Organisators wurde übernommen
}

/* Vom Organisator vorbereiteter Eintrag für diesen Spieler: gleiche E-Mail-Adresse oder gleicher Name ohne E-Mail-Adresse (mit oder ohne HCPI). Gleiche E-Mail-Adressen mit HCPI fängt join_round schon vorher ab. */
function prepared(string $root, array $p, string $mail): ?array
{
    $key = fn($x) => strtr(preg_replace('/[^a-z0-9]+/', '', name_key($x)), ['ae' => 'a', 'oe' => 'o', 'ue' => 'u']); // Müller = Mueller = MÜLLER, Weiß = Weiss
    foreach (rows('SELECT id,secret,name,first_name AS first,last_name AS last,email FROM foremat_squad WHERE round_id=? ORDER BY created', [$root]) as $x) {
        if ($x['email'] === $mail || $x['email'] === null && $key($x) === $key($p)) return $x;
    }
    return null;
}

/* Spieler aktualisiert vor dem Start seinen HCPI oder meldet sich ab. */
/* Angaben prüfen: bis 24 Uhr am Tag vor dem ersten Turniertag (also bis 0 Uhr am ersten Turniertag, Berliner Zeit). */
function details_deadline(string $root): int
{
    $dates = array_map(fn($x) => $x['rd']['date'], days($root));
    sort($dates);
    return (new DateTime(($dates[0] ?? date('Y-m-d')) . ' 00:00', new DateTimeZone('Europe/Berlin')))->getTimestamp();
}

function update_self(string $code, array $d): never
{
    $id = invited($code)['id'];
    who(); // vor der Transaktion lesen
    tx(function () use ($id, $d) {
        $r = get_round($id, true);
        $p = invited_player($r) ?? fail(401, 'Bitte melde dich noch einmal an.');
        if (state_all(days($id, true)) !== 'draft') fail(409, 'Das Turnier hat schon begonnen. Bitte wende dich an den Organisator.');
        $host = $p['email'] !== null && $p['email'] === host_mail($id);
        if (($d['leave'] ?? false) === true) {
            if ($host) fail(409, 'Der Organisator gehört immer zum Kader.');
            run('DELETE FROM foremat_squad WHERE id=?', [$p['id']]);
            run('DELETE FROM foremat_push WHERE player=?', [$p['id']]);
            sync_days($id, fn($rd) => drop_player($rd, $p['id']));
            return;
        }
        if ((array_key_exists('transport', $d) || array_key_exists('hund', $d) || array_key_exists('clubs', $d)) && ($d['details'] ?? false) !== true) { // nur Fahrt, Hund und Schläger ändern, vor dem Start
            save_extras($id, $p['id'], $d);
            return;
        }
        if (($d['details'] ?? false) === true) { // Angaben prüfen: Name, E-Mail, HCPI und Wertung aktualisieren
            if (time() >= details_deadline($id)) fail(422, 'Die Angaben lassen sich nur bis 24 Uhr am Tag vor dem Turnierbeginn ändern.');
            $first = text($d['first'] ?? null, 40, 'Vorname');
            $last = text($d['last'] ?? null, 40, 'Nachname');
            $gender = choice($d['gender'] ?? null, ['M', 'W'], 'Wertung');
            $hi = hcpi_opt($d['hi'] ?? null, root_gross($id)) ?? 54.0;
            $mail = $host ? $p['email'] : email($d['email'] ?? null);
            if ($mail !== $p['email'] && row('SELECT id FROM foremat_squad WHERE round_id=? AND email=? AND id<>?', [$id, $mail, $p['id']])) fail(409, 'Diese E-Mail-Adresse steht im Kader schon bei einem anderen Eintrag.');
            $name = trim("$first $last");
            set_nohcp($id, $p['id'], root_gross($id) && hi_blank($d['hi'] ?? null));
            run('UPDATE foremat_squad SET name=?, first_name=?, last_name=?, gender=?, email=?, hi=?, pending=0 WHERE id=?',[$name, $first, $last, $gender, $mail, $hi, $p['id']]);
            if ($host) run('UPDATE foremat_users SET hi=?, gender=? WHERE email=?', [$hi, $gender, $mail]);
            sync_days($id, fn($rd) => sync_player($rd, $p['id'], ['name' => $name, 'first' => $first, 'last' => $last, 'hi' => $hi, 'gender' => $gender]));
            put('foremat_meta', ['k' => 'checked:' . root_id($r) . ':' . $p['id']], ['v' => (string)time()]); // Angaben bestätigt
            save_extras($id, $p['id'], $d);
            return;
        }
        $hi = hcpi_opt($d['hi'] ?? null, root_gross($id)) ?? 54.0;
        set_nohcp($id, $p['id'], root_gross($id) && hi_blank($d['hi'] ?? null));
        run('UPDATE foremat_squad SET hi=? WHERE id=?', [$hi, $p['id']]);
        if ($host) run('UPDATE foremat_users SET hi=?, gender=? WHERE email=?', [$hi, $p['gender'], $p['email']]);
        sync_days($id, fn($rd) => sync_player($rd, $p['id'], ['hi' => $hi]));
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
    if ($few && viewing() === '' && (!$p || $p['seen'] < time() - 15)) put('foremat_phones', ['code' => $code, 'device' => $device], ['seen' => time()]);
}

function live_state(string $id, ?string $flight, int $known = 0): array
{
    $r = get_round($id); // Version zuerst lesen, dann die Scores: so geht nie eine Änderung verloren
    $rd = $r['rd'];
    $fi = flight_index($rd, $flight);
    $who = $fi === null ? null : scorer($r, $fi);
    $user = $who ? ['name' => $who['player']['name'] ?? ($who['org'] ? 'Organisator' : null), 'org' => $who['org']] : null;
    if ($known === $r['version']) return ['version' => $known, 'same' => true, 'user' => $user];
    $c = $rd['course'];
    $days = days(root_id($r));
    $out = ['version' => $r['version'], 'code' => $r['code'], 'name' => $rd['name'], 'date' => $rd['date'], 'state' => state_of($rd), 'finished' => $rd['finished'], 'description' => $rd['description'] ?? '', 'docs' => public_docs($rd), 'logo' => $rd['logo'] ?? null, 'icon' => $rd['icon'] ?? null, 'theme' => $rd['theme'] ?? null,
        'format' => format_name($rd) . ($rd['scoring'] === 'match' ? ' (Lochspiel)' : ''), 'cap' => !empty(FORMATS[$rd['format']]['blind']) ? $rd['maxScore'] : null, 'agreed' => isset(FORMATS[$rd['format']]['agreed']), 'gross' => isset(FORMATS[$rd['format']]['gross']), 'points' => FORMATS[$rd['format']]['points'] ?? null, 'string' => isset(FORMATS[$rd['format']]['string']), 'combo' => isset(FORMATS[$rd['format']]['combo']) ? ($rd['combo'] ?? 'bbFirst') : null, 'single' => isset(FORMATS[$rd['format']]['classes']),
        'course' => ['name' => $c['name'], 'country' => $c['country'], 'unit' => $c['unit'], 'holes' => $c['holes']], 'played' => played_holes($rd),
        'start' => start_of($rd, $fi), 'flight' => $fi === null ? null : $fi + 1, 'units' => [], 'board' => null, 'host' => host_of($r['owner']), 'tiebreak' => $days[0]['rd']['tiebreak']];
    if ($m = manage_of($r)) $out['manage'] = $m;
    if (count($days) > 1) $out += ['days' => day_list($days), 'shown' => pick_day($days, false)['code'], 'nr' => array_search($id, array_column($days, 'id'), true) + 1];
    if (!$rd['started']) return $out + ['starts' => array_map(fn($i) => start_of($rd, $i), array_keys($rd['flights'])), 'lineup' => array_map(fn($f) => array_map(display_name(...), $f['players']), $rd['flights'])];
    $units = build_units($rd);
    $scores = load_scores($id);
    $stats = !empty($rd['einzel']) ? load_stats($id) : [];
    foreach ($units as $u) {
        if ($u['flight'] === $fi) $out['units'][] = ['id' => $u['id'], 'name' => $u['name'], 'ph' => fmt_hcp($u['ph']), 'tee' => $u['teeName'], 'team' => $u['team'] ?? null, 'shots' => $u['shots'], 'lengths' => $u['lengths'], 'scores' => (object)($scores[$u['id']] ?? [])];
    }
    if ($fi !== null && isset(FORMATS[$rd['format']]['agreed'])) { // Partien des Flights mit vereinbarter Vorgabe
        $mine = array_values(array_filter($units, fn($u) => $u['flight'] === $fi));
        $out['give'] = array_map(fn($k) => ['a' => $mine[2 * $k]['name'], 'b' => $mine[2 * $k + 1]['name'], 'to' => $rd['flights'][$fi]['give'][$k][0] ?? 0, 'n' => $rd['flights'][$fi]['give'][$k][1] ?? 0], range(0, intdiv(count($mine), 2) - 1));
    }
    $cards = cards($r, $units);
    if ($groups = net_groups($days)) {
        $rd['groups'] = $groups['map'];
        $out['groups'] = $groups['labels'];
    }
    if ($who && $who['player']) $out['me'] = $who['player']['id']; // eigene Spieler-ID, für die Vorgabe-Striche im Einzelmatch
    if ($fi !== null) $out += ['invite' => array_column($days, 'invite', 'id')[root_id($r)], 'user' => $user, 'card' => card_view($cards[$fi], $who) + ['complete' => card_complete($rd, $units, $scores, $fi)]];
    if ($cm = cup_map($days)) $rd['cup'] = $cm;
    $board = board($rd, $units, $scores, $stats);
    if (!empty($rd['einzel'])) { // Einzelmatch: Statistik je Spieler auf der Scorekarte
        $out['einzel'] = true;
        foreach ($out['units'] as &$x) $x['stats'] = (object)($stats[$x['id']] ?? []);
        unset($x);
    }
    if (!empty($days[0]['rd']['teamCup']) && in_array(kind_of($rd), ['match', 'aggregate'], true)) { // Ryder Cup: Partien in den Teamfarben
        $map = cup_map($days) ?? [];
        $names = cup_names($days[0]['rd']);
        foreach (match_groups($rd, $units) as $k => $sides) {
            $t = array_map(function ($side) use ($map) {
                $x = array_unique(array_map(fn($id) => $map[(string)$id] ?? null, array_merge(...array_column($side, 'ids'))));
                return count($x) === 1 ? reset($x) : null;
            }, $sides);
            if ($t[0] !== null && $t[1] !== null && $t[0] !== $t[1]) $board['matches'][$k]['colors'] = [$names[$t[0]]['color'], $names[$t[1]]['color']];
        }
    }
    if (!empty($days[0]['rd']['teamCup'])) $out += ['cup' => in_array(kind_of($rd), ['match', 'aggregate'], true) ? cup_match_board($days[0]['rd'], ...cup_match_points($days, $rd, $units, $scores)) : cup_board($days, ...cup_values($rd, $units, $scores)), 'cupNames' => cup_names($days[0]['rd'])];
    if (flight_cup_day($rd)) $out['flightCup'] = flight_board($days, ...cup_rows($rd, $units, $scores));
    if (isset(FORMATS[$rd['format']]['netOnly'])) unset($board['brutto']);
    if ($days[0]['rd']['noDouble'] && isset(FORMATS[$rd['format']]['classes'], $board['netto'], $board['brutto'])) {
        $out['noDouble'] = true;
        $board['netto'] = skip_gross_winners(ranking($rd, $units, $scores, true, true), ranking($rd, $units, $scores, false, true));
    }
    // Tagessieg-Limit: nur die Tagesansicht, die Gesamtwertung bleibt unberührt
    if (count($days) > 1 && isset($board['netto']) && ($capped = day_cap_rows($days, array_search($id, array_column($days, 'id'), true))) !== null) $board['netto'] = $capped;
    return ['board' => $board, 'cards' => array_map(fn($c) => card_status($c), $cards)] + $out;
}

// ---------- Netto-Klassen und Gesamtwertung ----------

/* Einteilung der Netto-Wertung, für alle Tage gleich. Ohne Einstellung (Damen und Herren getrennt, keine Klassen): null.
   Klassen A/B/C sind Drittel nach gemeldetem HCPI, bei getrennter Wertung für Damen und Herren einzeln gebildet.
   Es zählt der HCPI vom ersten Einsatz des Spielers; wer denselben HCPI hat, kommt in dieselbe Klasse.
   Schlüssel: N (alle gemeinsam), A/B/C (gemeinsam), WA…MC (getrennt) */
function net_groups(array $days, array $squad = []): ?array
{
    ['netClasses' => $classes, 'netJoint' => $joint] = $days[0]['rd'];
    $count = $days[0]['rd']['netCount'] ?? 3;
    $lim = $days[0]['rd']['netLimits'] ?? null;
    if (!$classes && !$joint) return null;
    $people = [];
    foreach ($days as $d) {
        foreach ($d['rd']['flights'] as $f) foreach ($f['players'] as $p) $people[$p['id']] ??= $p;
    }
    if (!$people) $people = array_column($squad, null, 'id'); // noch keine Flights: Vorschau aus dem Kader
    $people = array_diff_key($people, array_flip(array_column(array_filter($squad, fn($p) => $p['pending'] ?? false), 'id'))); // HCPI fehlt noch
    if (!$classes) return ['map' => array_fill_keys(array_keys($people), 'N'), 'labels' => ['N' => '']];
    $map = $labels = [];
    foreach ($joint ? [''] : ['W', 'M'] as $g) {
        $hi = array_map(fn($p) => (float)$p['hi'], array_filter($people, fn($p) => $g === '' || $p['gender'] === $g));
        $sorted = array_values($hi);
        sort($sorted);
        $range = [];
        foreach ($hi as $id => $v) {
            // feste Grenzen: A bis einschließlich Grenze 1, B bis Grenze 2, Rest C; sonst gleich große Gruppen, gleicher HCPI immer in dieselbe Klasse
            $i = $lim ? count(array_filter($lim, fn($l) => $v > $l + 1e-9)) : intdiv($count * array_search($v, $sorted, true), count($sorted));
            $k = $g . 'ABC'[$i];
            $map[$id] = $k;
            $range[$k][] = $v;
        }
        ksort($range);
        foreach ($range as $k => $v) {
            $i = strpos('ABC', substr($k, -1));
            $one = fn($x) => ($x < 0 ? '+' : '') . number_format(abs($x), 1, ',', ''); // Grenzen immer mit Nachkommastelle: 12,0
            $span = !$lim ? fmt_hcp(min($v)) . (min($v) === max($v) ? '' : ' bis ' . fmt_hcp(max($v)))
                : ($i === 0 ? 'bis ' . $one($lim[0]) : (isset($lim[$i]) ? $one($lim[$i - 1] + .1) . ' bis ' . $one($lim[$i]) : 'ab ' . $one($lim[$i - 1] + .1)));
            $labels[$k] = ['' => '', 'W' => 'Damen ', 'M' => 'Herren '][$g] . 'Netto ' . substr($k, -1) . " (HCPI $span)";
        }
    }
    return ['map' => $map, 'labels' => $labels];
}

/* Brutto vor Netto: markiert in der Netto-Tabelle die Bruttosieger (skip). Bei den Siegern rückt dann der Nächste nach, die Tabelle selbst bleibt gleich. */
function skip_gross_winners(array $net, array $gross): array
{
    $won = array_merge([], ...array_column(array_filter($gross, fn($r) => $r['pos'] === 1), 'ids'));
    return array_map(function ($r) use ($won) {
        $skip = (bool)array_intersect($r['ids'], $won);
        unset($r['ids'], $r['tie'], $r['key']);
        return $r + ($skip ? ['skip' => true] : []);
    }, $net);
}

/* Summe aller begonnenen Tage, die zur Gesamtwertung zählen. Gewertet werden Stableford-Punkte;
   nur wenn alle diese Tage als Zählspiel laufen, zählen die Schläge zu Par. */
function totals(array $days): array
{
    $groups = net_groups($days);
    $cups = cup_map($days) ?? []; // Kennzeichen des Teams an jedem Namen
    $used = array_filter($days, fn($d) => $d['rd']['started'] && ($d['rd']['counts'] ?? false));
    $out = ['netto' => null, 'brutto' => null, 'groups' => $groups['labels'] ?? null, 'noDouble' => $days[0]['rd']['noDouble'], 'tiebreak' => $days[0]['rd']['tiebreak']];
    foreach (['netto' => true, 'brutto' => false] as $side => $net) {
        $list = array_filter($used, fn($d) => !isset(FORMATS[$d['rd']['format']][$net ? 'gross' : 'netOnly']));
        if (!$list) continue;
        $stroke = !array_filter($list, fn($d) => scoring_of($d['rd'], $net) !== 'stroke');
        $rows = [];
        foreach ($list as $k => $d) {
            $rd = $d['rd'];
            $people = array_column(array_merge(...array_column($rd['flights'], 'players')), null, 'id');
            foreach (ranking($rd, build_units($rd), load_scores($d['id']), $net, true) as $r) {
                foreach ($r['ids'] as $id) {
                    $p = $people[$id];
                    $rows[$id] ??= ['nc' => $groups['map'][$id] ?? null, 'cup' => isset($cups[(string)$id]) ? [$cups[(string)$id]] : [], 'ids' => [$id], 'key' => name_key($p), 'name' => display_name($p), 'days' => [], 'shots' => [], 'thru' => 0, 'nr' => false, 'sort' => 0, 'class' => $net && $groups ? $groups['map'][$id] : (!$net && $days[0]['rd']['grossJoint'] ? 'N' : $p['gender'])];
                    if (!$r['thru']) continue;
                    $v = $stroke ? $r['toPar'] : $r['points'];
                    $rows[$id]['days'][$k + 1] = $stroke && $r['nr'] ? null : $v;
                    $rows[$id]['gp'][$k + 1] = $r['points']; // Bruttopunkte des Tages (für die Spalte Gesamt im Zählspiel)
                    $rows[$id]['sort'] += $v;
                    // Stechen der Gesamtwertung: zuerst das Ergebnis des letzten Tages, dann dessen Scorekarte, dann die Tage davor
                    if (isset($r['tie'])) $rows[$id]['ties'][$k] = [$stroke ? $v : -$v, ...$r['tie']];
                    if ($stroke) $rows[$id]['shots'][$k + 1] = $r['total'];
                    $rows[$id]['thru']++;
                    if ($stroke && ($r['nr'] || ($rd['finished'] && $r['thru'] < count(played_holes($rd))))) $rows[$id]['nr'] = true;
                }
            }
        }
        // Streicher: markierte Tage (außer dem letzten Turniertag) streichen je Spieler das schlechteste Ergebnis
        $last = array_key_last($days);
        $eligible = [];
        foreach ($list as $k => $d) if (!empty($d['rd']['strike']) && $k !== $last) $eligible[] = $k + 1;
        $rows = apply_strike(array_values($rows), $eligible, $stroke);
        foreach ($rows as &$r) {
            // Bruttopunkte über alle Tage ohne den gestrichenen Tag
            $r['gpts'] = array_sum($r['gp'] ?? []) - (isset($r['dropped']) ? ($r['gp'][$r['dropped']] ?? 0) : 0);
            unset($r['gp']);
            if (count($r['ties'] ?? []) === count($list)) $r['tie'] = array_merge(...array_reverse($r['ties']));
            unset($r['ties']);
            // im Zählspiel muss jeder beendete Tag gespielt sein
            foreach ($list as $k => $d) if ($stroke && $d['rd']['finished'] && !isset($r['days'][$k + 1])) $r['nr'] = true;
            $r['days'] = (object)$r['days'];
            $r['shots'] = (object)$r['shots'];
        }
        unset($r);
        $out[$side] = ['type' => $stroke ? 'stroke' : 'stableford', 'days' => array_map(fn($k) => $k + 1, array_keys($list)), 'rows' => rank_classes(array_values($rows), !$stroke)];
    }
    $started = array_filter($days, fn($d) => $d['rd']['started']);
    if ($hd = array_filter($started, fn($d) => in_array(kind_of($d['rd']), ['aggregate', 'duel'], true))) $out['holes'] = hole_total($days, $hd, $cups);
    if (!empty($days[0]['rd']['teamCup']) && $started && !array_filter($started, fn($d) => !in_array(kind_of($d['rd']), ['match', 'aggregate'], true))) { // Ryder Cup: Matchpunkte aller Tage
        $sum = [];
        $skip = 0;
        foreach ($started as $d) {
            [$p, $s] = cup_match_points($days, $d['rd'], build_units($d['rd']), load_scores($d['id']));
            $skip += $s;
            foreach ($p as $t => [$a, $b]) $sum[$t] = [($sum[$t][0] ?? 0) + $a, ($sum[$t][1] ?? 0) + $b, []];
        }
        $out['cup'] = cup_match_board($days[0]['rd'], $sum, $skip, count($started));
        $out['cupNames'] = cup_names($days[0]['rd']);
    } elseif (!empty($days[0]['rd']['teamCup']) && ($side = $out['netto'] ?? $out['brutto'])) { // Teamwertung über alle Tage aus den Gesamtergebnissen der Spieler
        $vals = [];
        foreach ($side['rows'] as $r) if ($r['thru'] && !$r['nr']) foreach ($r['ids'] as $id) $vals[$id] = $r['sort'];
        $out['cup'] = cup_board($days, $vals, $side['type']);
        if ($out['cup'] && count($started) > 1) { // mehrere Tage: schlechtester Tag jedes Teams fällt weg
            $tot = cup_days_total($days, $started, $side['type']);
            $low = $side['type'] === 'stroke';
            foreach ($out['cup']['teams'] as &$t) { $x = $tot[$t['nr']] ?? ['value' => null, 'days' => []]; $t['value'] = $x['value']; $t['days'] = $x['days']; $t['count'] = count(array_filter($x['days'], fn($y) => !$y['dropped'])); }
            unset($t);
            $better = fn($a, $b) => [$a === null, $low ? $a : -$a] <=> [$b === null, $low ? $b : -$b];
            usort($out['cup']['teams'], fn($a, $b) => $better($a['value'], $b['value']) ?: $a['nr'] <=> $b['nr']);
            foreach ($out['cup']['teams'] as $k => &$t) $t['pos'] = $t['value'] === null ? null : ($k && $out['cup']['teams'][$k - 1]['value'] === $t['value'] ? $out['cup']['teams'][$k - 1]['pos'] : $k + 1);
            unset($t);
        }
        $out['cupNames'] = cup_names($days[0]['rd']);
    }
    if ($f = flight_total($days)) $out['flightCup'] = $f;
    if ($e = eclectic($days, load_scores(...))) $out['eclectic'] = $e;
    if (!empty($days[0]['rd']['einzel'])) $out['einzel'] = total_einzel($days);
    if ($out['netto']) $out['netto']['rows'] = skip_gross_winners($out['netto']['rows'], $out['noDouble'] && $out['brutto'] ? $out['brutto']['rows'] : []);
    if ($out['brutto']) $out['brutto']['rows'] = skip_gross_winners($out['brutto']['rows'], []);
    return $out;
}

/* Tagessieg-Limit (nur Netto, nur Einzelformen): Wer schon zwei Tagessiege hat, gewinnt keinen dritten. Dann rückt der nächste Platz
   der Klasse nach, bei Gleichstand gewinnt der andere. Gezählt wird je Spieler und Netto-Klasse in Tagesreihenfolge.
   Nur für die Tagesansicht. Gewinner-Schlüssel: 'key' (Spieler). $wins zählt die Tagessiege je Spieler. */
function day_grosswinners(array $rd, array $units, array $scores): array
{
    if (empty($rd['noDouble'])) return [];
    return array_column(array_filter(ranking($rd, $units, $scores, false, true), fn($r) => $r['pos'] === 1), 'key');
}

function day_win_pass(array $rows, array &$wins): array
{
    foreach (array_values(array_unique(array_map(fn($r) => $r['class'] ?? null, $rows), SORT_REGULAR)) as $c) {
        $free = [];
        foreach ($rows as $i => $r) if (($r['class'] ?? null) === $c && empty($r['skip']) && $r['pos'] !== null) $free[] = $i;
        $gold = null;
        foreach ($free as $i) if (($wins[$rows[$i]['key']] ?? 0) < 2) { $gold = $rows[$i]['pos']; break; }
        if ($gold === null) continue; // alle Spieler der Klasse am Limit: keine Kappung
        foreach ($free as $i) {
            if ($rows[$i]['pos'] > $gold) continue;
            $key = $rows[$i]['key'];
            if (($wins[$key] ?? 0) >= 2) $rows[$i]['skip'] = true; // am Limit: kein Tagessieg mehr
            elseif ($rows[$i]['pos'] === $gold) $wins[$key] = ($wins[$key] ?? 0) + 1;
        }
    }
    return $rows;
}

/* Netto-Zeilen des Tages $k mit Tagessieg-Limit. null, wenn die Regel hier nicht gilt (Teamformen, Brutto-Formen). */
function day_cap_rows(array $days, int $k): ?array
{
    if (kind_of($days[$k]['rd']) !== 'single' || isset(FORMATS[$days[$k]['rd']['format']]['gross']) || !$days[$k]['rd']['started']) return null;
    $map = net_groups($days)['map'] ?? null;
    $wins = [];
    $run = function (int $j) use ($days, $map, &$wins) {
        $rd = $days[$j]['rd'];
        if ($map !== null) $rd['groups'] = $map;
        $units = build_units($rd);
        $scores = load_scores($days[$j]['id']);
        $rows = ranking($rd, $units, $scores, true, true);
        foreach ($rows as &$r) if (in_array($r['key'], day_grosswinners($rd, $units, $scores), true)) $r['skip'] = true;
        unset($r);
        return day_win_pass($rows, $wins);
    };
    for ($j = 0; $j < $k; $j++) if ($days[$j]['rd']['started'] && kind_of($days[$j]['rd']) === 'single' && !isset(FORMATS[$days[$j]['rd']['format']]['gross'])) $run($j);
    $rows = $run($k);
    return array_map(function ($r) { unset($r['ids'], $r['tie'], $r['key']); return $r; }, $rows);
}

/* Darf der Angemeldete dieses Turnier verwalten? Dann bekommt er dessen Id für den HOME-Knopf */
function manage_of(array $r): ?string
{
    $u = who();
    return can_manage($r, $u) ? $r['id'] : null;
}

function total_state(string $id): array
{
    $r = get_round($id);
    $days = days(root_id($r));
    $state = state_all($days);
    return ['manage' => manage_of($r), 'name' => $days[0]['rd']['name'], 'logo' => $days[0]['rd']['logo'] ?? null, 'icon' => $days[0]['rd']['icon'] ?? null, 'theme' => $days[0]['rd']['theme'] ?? null, 'host' => host_of($r['owner']), 'state' => $state, 'days' => day_list($days), 'live' => $state === 'live' ? pick_day($days, false)['code'] : null] + totals($days);
}

// ---------- Ergebnis speichern und bestätigen ----------

/* Merker in ok_org: 1 = vom Organisator bestätigt, 2 = vom Organisator korrigiert */
const CORRECTED = 2;

/* Wer bedient gerade die Eingabe? Spieler dieses Flights (Login über die Einladung) und/oder Organisator bzw. Admin */
function scorer(array $r, int $fi): array
{
    $p = invited_player($r);
    if ($p && !in_array($p['id'], array_column($r['rd']['flights'][$fi]['players'], 'id'), true)) $p = null;
    $u = who();
    return ['player' => $p, 'org' => can_manage($r, $u), 'email' => $p['email'] ?? $u['email'] ?? null];
}

/* Gespeicherte Ergebnisse je Flight (oder null). Ändern sich Aufstellung, Vorgaben oder Spielform, gilt ein Ergebnis nicht mehr. */
function cards(array $r, ?array $units = null): array
{
    $rd = $r['rd'];
    $units ??= build_units($rd);
    $saved = array_column(rows('SELECT * FROM foremat_cards WHERE round_id=?', [$r['id']]), null, 'flight');
    $out = [];
    foreach ($rd['flights'] as $i => $f) {
        $c = $saved[$f['id']] ?? null;
        $out[] = $c && $c['sig'] === card_sig($rd, $units, $i) ? $c : null;
    }
    return $out;
}

function card_sig(array $rd, array $units, int $fi): string
{
    $mine = array_values(array_map(fn($u) => [$u['id'], $u['raw'], $u['team'], $u['shots']], array_filter($units, fn($u) => $u['flight'] === $fi)));
    return md5(json_encode([$rd['format'], $rd['scoring'], played_holes($rd), $rd['course']['holes'], $mine], JSON_THROW_ON_ERROR));
}

function card_status(?array $c): string
{
    return !$c ? 'open' : ($c['ok_name'] === null ? 'saved' : 'confirmed');
}

/* Bestätigen darf nur ein anderer Spieler des Flights, nicht wer gespeichert hat. */
function may_confirm(array $c, ?array $player): bool
{
    return $player && $player['id'] !== $c['by_player'] && (!$c['by_email'] || $player['email'] !== $c['by_email']);
}

function card_view(?array $c, array $who): array
{
    $s = card_status($c);
    return ['state' => $s, 'id' => $c['card'] ?? null, 'by' => $c['by_name'] ?? null, 'ok' => $c['ok_name'] ?? null, 'okOrg' => (bool)((int)($c['ok_org'] ?? 0) & 1), 'corrected' => (bool)((int)($c['ok_org'] ?? 0) & CORRECTED), 'canConfirm' => $s === 'saved' && may_confirm($c, $who['player'])];
}

/* Alle Löcher eingetragen; beim Lochspiel reicht es, wenn jede Partie entschieden ist. */
function card_complete(array $rd, array $units, array $scores, int $fi): bool
{
    if (kind_of($rd) === 'match') {
        $mine = array_filter(matches($rd, $units, $scores), fn($m) => $m['flight'] === $fi + 1 || ($m['flight2'] ?? 0) === $fi + 1);
        return $mine && !array_filter($mine, fn($m) => !$m['done']);
    }
    if (in_array(kind_of($rd), ['aggregate', 'duel'], true)) { // entschiedene Partien brauchen keine weiteren Löcher
        $mine = array_filter(aggregate($rd, $units, $scores), fn($m) => $m['flight'] === $fi + 1 || ($m['flight2'] ?? 0) === $fi + 1);
        if ($mine && !array_filter($mine, fn($m) => !$m['done'])) return true;
    }
    foreach ($units as $u) {
        if ($u['flight'] !== $fi) continue;
        foreach (played_holes($rd) as $h) if (!isset($scores[$u['id']][$h])) return false;
    }
    return true;
}

function load_scores(string $id): array
{
    $scores = [];
    foreach (rows('SELECT unit,hole,strokes FROM foremat_scores WHERE round_id=? AND strokes IS NOT NULL', [$id]) as $s) $scores[$s['unit']][(int)$s['hole']] = (int)$s['strokes'];
    return $scores;
}

/* Einzelmatch: Putts, Bunkerschläge, Strafschläge je Spieler und Loch (nur eingetragene Werte) */
function load_stats(string $id): array
{
    $stats = [];
    foreach (rows('SELECT unit,hole,putts,bunker,pen FROM foremat_scores WHERE round_id=? AND (putts IS NOT NULL OR bunker IS NOT NULL OR pen IS NOT NULL)', [$id]) as $s) {
        $stats[$s['unit']][(int)$s['hole']] = array_map(fn($v) => (int)$v, array_filter(['putts' => $s['putts'], 'bunker' => $s['bunker'], 'pen' => $s['pen']], fn($v) => $v !== null));
    }
    return $stats;
}

/* Einzelmatch: Statistik eintragen. Freiwillig, je Loch gespielt; nach Bestätigung des Flights nur noch der Organisator */
function set_stats(string $code, array $d): array
{
    [$id, $flight] = resolve($code);
    if (!$flight) fail(403, 'Mit diesem Code kannst du nur zuschauen.');
    tx(function () use ($id, $flight, $d) {
        $r = get_round($id);
        $rd = $r['rd'];
        if (empty($rd['einzel'])) fail(409, 'Dieses Turnier ist kein Einzelmatch.');
        if (!$rd['started']) fail(409, 'Das Turnier ist noch nicht gestartet.');
        if ($rd['finished']) fail(409, 'Das Turnier ist beendet.');
        $fi = flight_index($rd, $flight);
        $units = build_units($rd);
        $card = cards($r, $units)[$fi];
        if ($card && !scorer($r, $fi)['org']) fail(409, 'Das Ergebnis ist schon bestätigt. Die Statistik kann nur der Organisator ändern.');
        $allowed = array_column(array_filter($units, fn($u) => $u['flight'] === $fi), 'id');
        $played = played_holes($rd);
        $labels = ['putts' => 'Putts', 'bunker' => 'Bunkerschläge', 'pen' => 'Strafschläge'];
        foreach (items($d['items'] ?? null, 1, 200, 'Statistik') as $s) {
            if (!in_array($s['unit'] ?? null, $allowed, true) || !in_array($s['hole'] ?? null, $played, true)) continue;
            $vals = [];
            foreach ($labels as $k => $label) $vals[$k] = isset($s[$k]) ? (int)number($s[$k], 0, 20, $label) : null;
            $key = ['round_id' => $id, 'unit' => $s['unit'], 'hole' => $s['hole']];
            if (row('SELECT ts FROM foremat_scores WHERE round_id=? AND unit=? AND hole=?' . for_update(), array_values($key))) {
                run('UPDATE foremat_scores SET putts=?, bunker=?, pen=? WHERE round_id=? AND unit=? AND hole=?', [...array_values($vals), ...array_values($key)]);
            } else {
                put('foremat_scores', $key, $vals + ['strokes' => null, 'ts' => 0.0]); // Statistik vor dem Schlagergebnis
            }
        }
        run('UPDATE foremat_rounds SET version=version+1 WHERE id=?', [$id]);
    });
    return live_state($id, $flight);
}

/* Einzelmatch-Gesamtwertung über alle Tage: Brutto- und Netto-Punkte (Stableford) plus Statistik je Spieler */
function total_einzel(array $days): array
{
    $t = [];
    foreach ($days as $d) {
        $rd = $d['rd'];
        if (empty($rd['einzel'])) continue;
        $units = build_units($rd);
        $scores = load_scores($d['id']);
        $stats = stat_rows($units, load_stats($d['id']));
        foreach ($units as $i => $u) {
            $g = ranking($rd, [$u], $scores, false, true)[0] ?? null;
            $n = ranking($rd, [$u], $scores, true, true)[0] ?? null;
            $row = &$t[$u['key']];
            $row ??= ['name' => $u['name'], 'key' => $u['key'], 'days' => 0, 'brutto' => 0, 'netto' => 0, 'putts' => 0, 'bunker' => 0, 'pen' => 0, 'holes' => 0];
            $row['days']++;
            $row['brutto'] += $g['points'] ?? 0;
            $row['netto'] += $n['points'] ?? 0;
            foreach (['putts', 'bunker', 'pen', 'holes'] as $k) $row[$k] += $stats[$i][$k];
            unset($row);
        }
    }
    usort($t, fn($a, $b) => $b['netto'] <=> $a['netto'] ?: strcmp($a['name'], $b['name']));
    return array_values($t);
}

/* Konto: alle Einzelmatch-Ergebnisse, bei denen die E-Mail-Adresse im Kader steht. Bleiben erhalten, solange das Turnier besteht. */
function my_einzel(string $email): array
{
    $out = [];
    $uid = need_user()['id'];
    foreach (rows('SELECT DISTINCT s.round_id, s.id FROM foremat_squad s WHERE LOWER(s.email)=?', [strtolower($email)]) as $s) {
        if (row('SELECT 1 AS x FROM foremat_meta WHERE k=?', ["einzelhide:$uid:{$s['round_id']}"])) continue; // vom Kontoinhaber aus seinem Konto entfernt
        $r = get_round($s['round_id']);
        $rd = $r['rd'];
        if (empty($rd['einzel']) || !$rd['started']) continue;
        $units = build_units($rd);
        $unit = current(array_filter($units, fn($u) => in_array($s['id'], $u['ids'], true)));
        if (!$unit) continue;
        $scores = load_scores($s['round_id']);
        $st = stat_rows([$unit], load_stats($s['round_id']))[0];
        $g = ranking($rd, [$unit], $scores, false, true)[0] ?? ['points' => 0, 'thru' => 0];
        $n = ranking($rd, [$unit], $scores, true, true)[0] ?? ['points' => 0];
        $out[] = ['id' => $s['round_id'], 'round' => $rd['name'], 'format' => format_name($rd), 'date' => $rd['date'], 'course' => ['id' => $rd['course']['id'], 'name' => $rd['course']['name'], 'country' => $rd['course']['country'] ?? ''],
            'nine' => count(played_holes($rd)) <= 9, 'holes' => $g['thru'], 'brutto' => $g['points'], 'netto' => $n['points'],
            'putts' => $st['putts'], 'bunker' => $st['bunker'], 'pen' => $st['pen'], 'statHoles' => $st['holes']];
    }
    usort($out, fn($a, $b) => strcmp($a['date'], $b['date']));
    return $out;
}

function einzel_me(): never
{
    $me = need_user();
    out(['rounds' => my_einzel($me['email'])]);
}

/* Einzelmatch aus dem eigenen Konto entfernen. Das Turnier, der Kader und die Scores der anderen bleiben unverändert. */
function einzel_hide(string $id): never
{
    $me = need_user();
    $s = row('SELECT id FROM foremat_squad WHERE round_id=? AND LOWER(email)=?', [$id, strtolower((string)$me['email'])]) ?? fail(404, 'Dieses Einzelmatch findest du nicht.');
    put('foremat_meta', ['k' => "einzelhide:{$me['id']}:$id"], ['v' => (string)$s['id']]);
    out(['ok' => true]);
}

/* Scorekarte eines Einzelmatches für den angemeldeten Spieler: Loch für Loch */
function einzel_card(string $id): never
{
    $me = need_user();
    $s = row('SELECT id FROM foremat_squad WHERE round_id=? AND LOWER(email)=?', [$id, strtolower((string)$me['email'])]) ?? fail(404, 'Dieses Einzelmatch findest du nicht.');
    if (row('SELECT 1 AS x FROM foremat_meta WHERE k=?', ["einzelhide:{$me['id']}:$id"])) fail(404, 'Dieses Einzelmatch findest du nicht.');
    $r = get_round($id);
    $rd = $r['rd'];
    if (empty($rd['einzel']) || !$rd['started']) fail(404, 'Dieses Einzelmatch findest du nicht.');
    $units = build_units($rd);
    $unit = current(array_filter($units, fn($u) => in_array($s['id'], $u['ids'], true))) ?: fail(404, 'Dieses Einzelmatch findest du nicht.');
    $scores = load_scores($id);
    $stats = load_stats($id)[$unit['id']] ?? [];
    $holes = [];
    $tot = ['strokes' => 0, 'brutto' => 0, 'netto' => 0, 'par' => 0, 'shots' => 0];
    foreach (played_holes($rd) as $i => $h) {
        $hole = $rd['course']['holes'][$h];
        $strokes = $scores[$unit['id']][$h] ?? null;
        $shots = (int)($unit['shots'][$i] ?? 0);
        $brutto = $strokes ? max(0, $hole['par'] + 2 - $strokes) : 0;
        $netto = $strokes ? max(0, $hole['par'] + 2 - ($strokes - $shots)) : 0;
        $st = $stats[$h] ?? [];
        $holes[] = ['hole' => $h + 1, 'par' => (int)$hole['par'], 'si' => (int)$hole['si'], 'shots' => $shots, 'strokes' => $strokes, 'brutto' => $brutto, 'netto' => $netto,
            'putts' => $st['putts'] ?? null, 'bunker' => $st['bunker'] ?? null, 'pen' => $st['pen'] ?? null];
        $tot['strokes'] += (int)$strokes; $tot['brutto'] += $brutto; $tot['netto'] += $netto; $tot['par'] += (int)$hole['par']; $tot['shots'] += $shots;
    }
    out(['round' => $rd['name'], 'date' => $rd['date'], 'course' => $rd['course']['name'], 'format' => format_name($rd), 'name' => $unit['name'], 'holes' => $holes, 'total' => $tot]);
}

/* do: save, confirm, override (Organisator bestätigt), reopen */
/* Vereinbarte Vorgabe beim Speichern der Flights: mitgeschickt (give je Partie [Seite 0|1, Schläge]) oder bei gleicher Paarung die bisherige */
function give_of(array $f, ?array $known, array $players, int $holes): array
{
    if (array_key_exists('give', $f) && $f['give'] !== null) {
        $list = is_array($f['give']) && array_is_list($f['give']) && count($f['give']) <= intdiv(count($players), 2) ? $f['give'] : fail(422, FIELD . 'Vereinbarte Vorgabe');
        return ['give' => array_map(fn($g) => is_array($g) && array_is_list($g) && count($g) === 2 ? [choice($g[0], [0, 1], 'Spieler'), number($g[1], 0, $holes * 2, 'Vorgabe')] : fail(422, FIELD . 'Vereinbarte Vorgabe'), $list)];
    }
    return isset($known['give']) && array_column($known['players'], 'id') === array_column($players, 'id') ? ['give' => $known['give']] : [];
}

/* Matchplay mit Vorgabe: Spieler des Flights oder Organisator tragen die vereinbarte Vorgabe einer Partie ein (k = Partie im Flight, to = 0 erster, 1 zweiter Spieler) */
function set_give(string $code, array $d): array
{
    [$id, $flight] = resolve($code);
    if (!$flight) fail(403, 'Mit diesem Code kannst du nur zuschauen.');
    who();
    tx(function () use ($id, $flight, $d) {
        $r = get_round($id, true);
        $rd = $r['rd'];
        if (!isset(FORMATS[$rd['format']]['agreed'])) fail(409, 'Eine vereinbarte Vorgabe gibt es nur bei Matchplay mit Vorgabe.');
        if (state_of($rd) !== 'live') fail(409, 'Das geht nur, solange das Turnier läuft.');
        $fi = flight_index($rd, $flight);
        $who = scorer($r, $fi);
        if (!$who['player'] && !$who['org']) fail(401, 'Bitte melde dich zuerst mit E-Mail und HCPI an.');
        if (cards($r)[$fi]) fail(409, 'Das Ergebnis ist schon gespeichert. Zum Ändern bitte zuerst wieder öffnen.');
        $k = choice($d['match'] ?? null, range(0, intdiv(count($rd['flights'][$fi]['players']), 2) - 1), 'Partie');
        $rd['flights'][$fi]['give'][$k] = [choice($d['to'] ?? null, [0, 1], 'Spieler'), number($d['n'] ?? null, 0, count(played_holes($rd)) * 2, 'Vorgabe')];
        $rd['flights'][$fi]['give'] += array_fill(0, $k, [0, 0]);
        ksort($rd['flights'][$fi]['give']);
        save_round($id, $rd);
    });
    return live_state($id, $flight);
}

function change_card(string $code, array $d): array
{
    [$id, $flight] = resolve($code);
    if (!$flight) fail(403, 'Mit diesem Code kannst du nur zuschauen.');
    who(); // vor der Transaktion lesen
    tx(function () use ($id, $flight, $d) {
        $r = get_round($id, true);
        $rd = $r['rd'];
        if (state_of($rd) !== 'live') fail(409, 'Das geht nur, solange das Turnier läuft.');
        $fi = flight_index($rd, $flight);
        $units = build_units($rd);
        $who = scorer($r, $fi);
        $c = cards($r, $units)[$fi];
        $state = card_status($c);
        $do = choice($d['do'] ?? null, ['save', 'confirm', 'override', 'reopen'], 'Aktion');
        if (!$who['player'] && !$who['org']) fail(401, 'Bitte melde dich zuerst mit E-Mail und HCPI an.');
        $key = ['round_id' => $id, 'flight' => $flight];
        if ($do === 'save') {
            if ($c) fail(409, 'Das Ergebnis ist schon gespeichert.');
            if (!card_complete($rd, $units, load_scores($id), $fi)) fail(409, 'Es fehlen noch Ergebnisse. Bitte zuerst alle Löcher eintragen.');
            put('foremat_cards', $key, ['card' => code(10), 'sig' => card_sig($rd, $units, $fi), 'by_player' => $who['player']['id'] ?? null, 'by_email' => $who['email'],
                'by_name' => $who['player']['name'] ?? 'Organisator', 'ok_name' => null, 'ok_org' => null, 'created' => time()]);
            later(fn() => push_confirm($id, $flight));
        } elseif (!$c || $c['card'] !== ($d['id'] ?? null)) {
            fail(409, 'Das Ergebnis wurde inzwischen geändert. Bitte noch einmal prüfen.');
        } elseif ($do === 'reopen') {
            if ($state === 'confirmed' && !$who['org']) fail(403, 'Ein bestätigtes Ergebnis kann nur der Organisator wieder öffnen.');
            run('DELETE FROM foremat_cards WHERE round_id=? AND flight=?', [$id, $flight]);
        } else {
            if ($state !== 'saved') fail(409, 'Das Ergebnis ist schon bestätigt.');
            if ($do === 'override' ? !$who['org'] : !may_confirm($c, $who['player'])) fail(403, 'Bestätigen muss ein anderer Spieler aus dem Flight mit seinem eigenen Login.');
            run('UPDATE foremat_cards SET ok_name=?, ok_org=? WHERE round_id=? AND flight=?', [$do === 'override' ? 'Organisator' : $who['player']['name'], (int)$c['ok_org'] & CORRECTED | ($do === 'override' ? 1 : 0), $id, $flight]);
        }
        run('UPDATE foremat_rounds SET version=version+1 WHERE id=?', [$id]);
    });
    return live_state($id, $flight);
}

/* $correct: Organisator oder Admin korrigiert, auch nach dem Bestätigen oder nach Turnierende */
/* Kombinierte Spielform: auf Scramble-Löchern zählt ein Ball je Team. Nur der erste Spieler des Teams darf eintragen,
   sein Ergebnis wird für alle Teammitglieder übernommen. Auf Best-Ball-Löchern bleibt jeder Eintrag wie er ist. */
function combo_items(array $rd, array $units, int $fi, array $list): array
{
    $mine = array_values(array_filter($units, fn($u) => $u['flight'] === $fi));
    $team = $lead = $mates = [];
    foreach ($mine as $u) {
        $t = $u['team'] ?? 0;
        $team[$u['id']] = $t;
        $lead[$t] ??= $u['id'];
        $mates[$t][] = $u['id'];
    }
    $out = [];
    foreach ($list as $s) {
        $id = $s['unit'] ?? null;
        if (!is_string($id) || !isset($team[$id]) || !combo_scramble($rd, (int)($s['hole'] ?? -1))) {
            $out[] = $s;
            continue;
        }
        if ($lead[$team[$id]] !== $id) continue; // ein Eintrag je Team reicht
        $out[] = $s;
        foreach ($mates[$team[$id]] as $m) {
            if ($m === $id) continue;
            $c = array_merge($s, ['unit' => $m]);
            unset($c['base']);
            $out[] = $c;
        }
    }
    return $out;
}

function save_scores(string $c, array $list, bool $correct = false): array
{
    [$id, $flight] = resolve($c);
    if (!$flight) fail(403, 'Mit diesem Code kannst du nur zuschauen.');
    who(); // vor der Transaktion lesen
    tx(function () use ($id, $flight, $list, $correct) {
        $r = get_round($id, true);
        $rd = $r['rd'];
        if (!$rd['started']) fail(409, 'Das Turnier ist noch nicht gestartet.');
        $fi = flight_index($rd, $flight);
        if ($correct && !scorer($r, $fi)['org']) fail(403, 'Korrigieren darf hier nur der Organisator.');
        if ($rd['finished'] && !$correct) fail(409, 'Das Turnier ist beendet.');
        $units = build_units($rd);
        $card = cards($r, $units)[$fi];
        if ($card && !$correct) fail(409, 'Das Ergebnis ist schon gespeichert. Zum Ändern bitte „Korrigieren“ wählen.');
        $allowed = array_column(array_filter($units, fn($u) => $u['flight'] === $fi), 'id');
        $played = played_holes($rd);
        if (isset(FORMATS[$rd['format']]['combo'])) $list = combo_items($rd, $units, $fi, $list);
        foreach ($list as $s) {
            $strokes = isset($s['strokes']) ? number($s['strokes'], 0, FORMATS[$rd['format']]['points'] ?? 20, isset(FORMATS[$rd['format']]['points']) ? 'Punkte' : 'Schläge') : null;
            if ($card && $strokes === null) fail(422, 'Ein gespeichertes Ergebnis darf keine Lücken haben. Bitte einen Wert eintragen oder das Loch streichen.');
            // age: Sekunden seit der Eingabe, damit Nachträge aus dem Funkloch nichts Neueres überschreiben
            $ts = microtime(true) - number($s['age'] ?? 0, 0, 1e9, 'Zeit', false);
            if (!in_array($s['unit'] ?? null, $allowed, true) || !in_array($s['hole'] ?? null, $played, true)) continue; // Spieler wurde inzwischen umgesetzt
            $key = ['round_id' => $id, 'unit' => $s['unit'], 'hole' => $s['hole']];
            $old = row('SELECT ts,strokes FROM foremat_scores WHERE round_id=? AND unit=? AND hole=?' . for_update(), array_values($key));
            // base: Wert, den dieses Handy unmittelbar davor selbst geschickt hat. Steht er noch da, ist die neue Eingabe auf jeden Fall die jüngere,
            // auch wenn die Laufzeit im Mobilfunk schwankt.
            $mine = $old && array_key_exists('base', $s) && $s['base'] === ($old['strokes'] === null ? null : (int)$old['strokes']);
            // soft: übernommener Par-Vorschlag. Er füllt nur Lücken und weicht jeder echten Eingabe, auch einer später nachgesendeten.
            $soft = ($s['soft'] ?? false) === true;
            if ($soft) $ts = 0.0;
            if ($soft ? !$old || $old['strokes'] === null : !$old || $mine || $ts >= (float)$old['ts']) put('foremat_scores', $key, ['strokes' => $strokes, 'ts' => $ts]);
        }
        // Korrektur vermerken; die neue Kennung verhindert, dass jemand noch den alten Stand bestätigt
        if ($card) run('UPDATE foremat_cards SET card=?, ok_org=? WHERE round_id=? AND flight=?', [code(10), (int)$card['ok_org'] | CORRECTED, $id, $flight]);
        run('UPDATE foremat_rounds SET version=version+1 WHERE id=?', [$id]);
    });
    return live_state($id, $flight);
}
