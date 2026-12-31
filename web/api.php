<?php
/* Foremat - Schnittstelle. Aufruf: api.php?p=rounds/ABC&m=PUT (m ersetzt PUT/DELETE, die manche Webhoster sperren). */
declare(strict_types=1);
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

foreach (['engine', 'store', 'input', 'auth', 'courses', 'formats', 'rounds', 'push', 'report', 'pdf'] as $f) require __DIR__ . "/lib/$f.php";

/* Wer darf was: offen für alle, für Admin und Organisatoren (eigene Turniere), alles Übrige nur für den Admin */
const OPEN = ['GET me', 'POST setup', 'POST login', 'POST register', 'POST verify', 'POST login-user', 'POST forgot', 'POST reset', 'POST logout',
    'GET join/*', 'POST join/*', 'POST join/*/login', 'POST join/*/pwcheck', 'POST join/*/me', 'GET live/*', 'POST live/*/scores', 'POST live/*/stats', 'POST live/*/card', 'POST live/*/give', 'GET logo/*', 'GET doc/*', 'GET total/*',
    'POST join/*/push', 'POST join/*/pushtest', 'POST report/*', 'GET tick', 'GET manifest/*', 'GET kasse/*', 'POST kasse/*/paid'];
const USERS = ['GET courses', 'GET rounds', 'POST rounds', 'GET rounds/*', 'PUT rounds/*', 'DELETE rounds/*', 'POST rounds/*/squad', 'POST rounds/*/invited', 'POST rounds/*/unsquad', 'POST rounds/*/transport', 'POST rounds/*/paid', 'POST rounds/*/treasurer', 'POST rounds/*/resort','POST rounds/*/host', 'POST rounds/*/cohost', 'GET einzel', 'GET einzel/*', 'DELETE einzel/*',
    'POST rounds/*/flights', 'POST rounds/*/start', 'POST rounds/*/finish', 'POST rounds/*/reopen', 'POST rounds/*/reset', 'POST rounds/*/logo', 'POST rounds/*/doc', 'POST rounds/*/day', 'POST pdf/*', 'POST account', 'POST photo', 'POST profile', 'POST invite-text', 'POST golf', 'POST terms'];

function share_url(): string
{
    if (!is_local()) return ''; // der Browser nimmt seine eigene Adresse
    $s = @stream_socket_client('udp://192.0.2.1:9', $e, $m, 1); // sendet nichts, ermittelt nur die eigene Netzwerkadresse
    $ip = $s ? preg_replace('/:\d+$/', '', (string)stream_socket_get_name($s, false)) : '';
    return $ip ? "http://$ip:{$_SERVER['SERVER_PORT']}/" : '';
}

function handle(string $method, string $a, string $b, string $c): never
{
    $route = "$method $a" . ($b !== '' ? '/*' : '') . ($c !== '' ? "/$c" : '');
    if (in_array($route, USERS, true)) need_user();
    elseif (!in_array($route, OPEN, true)) need_admin();
    switch ($route) {
        case 'GET me':
            $set = !empty(config()['pin']) || pin_hash_stored();
            $me = who();
            out(['role' => $me['role'] ?? null, 'name' => $me['name'] ?? null, 'email' => $me['email'] ?? null, 'photo' => photo_of($me['id'] ?? null), 'pinSet' => (bool)$set, 'canSetup' => !$set && is_local(), 'shareUrl' => share_url(),
                'claude' => has_claude(), 'mail' => mail_on(), 'adsText' => ads_text(), 'profile' => ($me['role'] ?? '') === 'org' ? profile_of($me['id']) : null, 'adminMail' => config()['admin_mail'] ?? 'anfrage@foremat.de', 'formats' => FORMATS, 'formatList' => format_list(), 'formatCats' => FORMAT_CATS, 'reasons' => REASONS]);

        // Anmeldung
        case 'POST setup':
            setup_pin(body());
        case 'POST login':
            check_pin(secret(body()['pin'] ?? null, 1, 'PIN'));
            new_session(null);
        case 'POST register':
            register(body());
        case 'POST verify':
            verify_user(body());
        case 'POST login-user':
            login_user(body());
        case 'POST forgot':
            forgot(body());
        case 'POST reset':
            reset_password(body());
        case 'POST profile':
            save_profile(body());
        case 'POST invite-text':
            save_invite_text(body());
        case 'POST terms':
            accept_terms(body());
        case 'POST golf':
            set_golf(body());
        case 'GET ads':
            out(ads_list());
        case 'POST photo':
            save_photo(body());
        case 'POST account':
            account(body());
        case 'POST logout':
            run('DELETE FROM foremat_sessions WHERE token=?', [my_session()]);
            out(['ok' => true]);

        // Admin
        case 'GET admin':
            out(admin_state());
        case 'GET formats':
            out(formats_state());
        case 'POST formats':
            out(save_formats(body()));
        case 'POST pin':
            change_pin(body());
        case 'POST logout-others':
            run('DELETE FROM foremat_sessions WHERE token<>? AND user_id IS NULL', [my_session()]);
            out(['ok' => true]);
        case 'POST users/*/block':
        case 'POST users/*/unblock':
        case 'POST users/*/noads':
        case 'POST users/*/delete':
        case 'POST users/*/reset':
            manage_user($b, $c);
        case 'POST reports/*/logo':
        case 'POST reports/*/photo':
        case 'POST reports/*/done':
            handle_report($b, $c);
        case 'GET backup':
            out(['app' => 'Foremat', 'date' => date('c'), 'courses' => array_map(fn($r) => json_decode($r['json'], true), rows('SELECT json FROM foremat_courses')),
                'rounds' => array_map(fn($r) => ['id' => $r['id'], 'code' => $r['code'], 'owner' => $r['owner'], 'parent' => $r['parent'], 'round' => json_decode($r['json'], true)], rows('SELECT id,code,owner,parent,json FROM foremat_rounds')),
                'squad' => rows('SELECT round_id,id,name,first_name,last_name,email,hi,gender FROM foremat_squad'), 'scores' => rows('SELECT round_id,unit,hole,strokes FROM foremat_scores'),
                'organizers' => rows('SELECT id,name,first_name,last_name,email,club,phone,kind,hi,gender FROM foremat_users')]);

        // Golfplätze
        case 'GET courses':
            $list = array_map(fn($r) => json_decode($r['json'], true), rows('SELECT json FROM foremat_courses'));
            if (who()['role'] === 'org') $list = array_filter($list, fn($x) => !is_demo($x));
            if (who()['role'] === 'admin') { // Admin sieht, welche Plätze für den Export markiert sind
                $marked = marked_courses();
                foreach ($list as &$x) $x['merken'] = isset($marked[$x['id']]);
                unset($x);
            }
            usort($list, fn($x, $y) => strcasecmp($x['name'], $y['name']));
            out($list);
        case 'GET courses/*': // Export nur der markierten Golfplätze (Admin), gleiche Datei wie die Sicherung, damit „Golfplätze übernehmen“ sie einliest
            if ($b !== 'export') fail(404, 'Nicht gefunden.');
            $marked = marked_courses();
            $list = array_values(array_filter(array_map(fn($r) => json_decode($r['json'], true), rows('SELECT json FROM foremat_courses')), fn($x) => isset($marked[$x['id']]) && !is_demo($x)));
            // Nur die Abschläge „Gelb“ für Herren und „Rot“ für Damen
            $keep = fn($t) => (mb_strtolower(trim((string)$t['name'])) === 'gelb' && $t['gender'] === 'M') || (mb_strtolower(trim((string)$t['name'])) === 'rot' && $t['gender'] === 'W');
            foreach ($list as &$x) $x['tees'] = array_values(array_filter($x['tees'], $keep));
            unset($x);
            usort($list, fn($x, $y) => strcasecmp($x['name'], $y['name']));
            out(['app' => 'Foremat', 'date' => date('c'), 'courses' => $list]);
        case 'POST courses/*/merken': // Platz für den Export markieren oder die Markierung entfernen
            if (!get_course($b)) fail(404, 'Platz nicht gefunden.');
            if (!empty(body()['on'])) put('foremat_meta', ['k' => "export:$b"], ['v' => '1']);
            else run('DELETE FROM foremat_meta WHERE k=?', ["export:$b"]);
            out(['ok' => true]);
        case 'POST courses':
            out(save_course(body(), code(8)));
        case 'PUT courses/*':
            out(save_course(body(), get_course($b) ? $b : fail(404, 'Platz nicht gefunden.')));
        case 'GET courses/*/check': // ein Platz oder alle ("alle"): Liste der Hinweise je Platz
            $all = array_map(fn($r) => json_decode($r['json'], true), rows('SELECT json FROM foremat_courses'));
            if ($b === 'alle') out(array_combine(array_column($all, 'id'), array_map(fn($x) => course_check($x, $all), $all)));
            out(course_check(get_course($b) ?? fail(404, 'Platz nicht gefunden.'), $all));
        case 'POST courses/*/check': // ungespeicherter Stand aus dem Formular
            $all = array_map(fn($r) => json_decode($r['json'], true), rows('SELECT json FROM foremat_courses'));
            out(course_check(course_data(body(), $b), $all));
        case 'DELETE courses/*':
            run('DELETE FROM foremat_courses WHERE id=?', [$b]);
            out(['ok' => true]);
        case 'POST import/*':
            require __DIR__ . '/lib/claude.php';
            out(ask_claude($b, $_FILES['file'] ?? []));

        // Turniere
        case 'GET rounds':
            out(list_rounds());
        case 'POST rounds':
            create_round(body());
        case 'GET rounds/*':
            out(show_round($b));
        case 'PUT rounds/*':
            edit_round($b, body());
        case 'DELETE rounds/*':
            if (is_co_host(my_round($b), who())) fail(403, 'Löschen kann ein Turnier nur der Organisator, der es angelegt hat, oder der Admin.');
            tx(fn() => delete_round($b));
            out(['ok' => true]);
        case 'POST pdf/*':
            make_pdf($b, body());
        case 'POST rounds/*/day':
            add_day($b, body());
        case 'POST rounds/*/doc':
            save_doc($b, body());
        case 'POST rounds/*/logo':
            save_logo($b, body());
        case 'POST rounds/*/invited':
            mark_invited($b, body());
        case 'POST rounds/*/squad':
            save_player($b, body());
        case 'POST rounds/*/host':
            set_host($b, body());
        case 'POST rounds/*/cohost':
            set_co_host($b, body());
        case 'POST rounds/*/unsquad':
            remove_player($b, body());
        case 'POST rounds/*/resort':
            resort_flights($b);
        case 'POST rounds/*/transport':
            set_transport($b, body());
        case 'POST rounds/*/paid':
            set_paid($b, body());
        case 'POST rounds/*/treasurer':
            set_treasurer($b, body());
        case 'GET kasse/*':
            treasurer_view($b);
        case 'POST kasse/*/paid':
            treasurer_paid($b, body());
        case 'POST rounds/*/flights':
            save_flights($b, body());
        case 'POST rounds/*/start':
        case 'POST rounds/*/finish':
        case 'POST rounds/*/reopen':
        case 'POST rounds/*/reset':
            set_state($b, $c);

        // Einladung und Live-Scoring
        case 'GET doc/*':
            send_doc($b);
        case 'GET logo/*':
            send_logo($b);
        case 'GET join/*':
            $r = invited($b);
            $p = invited_player($r);
            mark_opened($r, $p);
            out(invite_state($r, $p));
        case 'POST join/*':
            join_round($b, body());
        case 'POST join/*/login':
            join_login($b, body());
        case 'POST join/*/pwcheck':
            join_pwcheck($b, body());
        case 'POST join/*/me':
            update_self($b, body());
        case 'POST join/*/pushtest':
            push_test($b, body());
        case 'POST join/*/push':
            set_push($b, body());
        case 'POST report/*':
            add_report($b, body());
        case 'GET tick': // für einen Zeitdienst, der Foremat alle paar Minuten aufruft: Erinnerungen laufen nach jeder Antwort mit
            out(['ok' => true]);
        case 'GET manifest/*': // Symbol auf dem Home-Bildschirm öffnet genau diese Seite, mit dem Symbol des Turniers, wenn es ein Logo hat
            $go = preg_match('/^(einladung|f|live|gesamt|turnier)-([A-Za-z0-9]{4,20})(?:-([A-Za-z0-9]{16}))?$/D', $b, $m) ? ($m[1] === 'einladung' ? "./e/$m[2]" : "./#/$m[1]/$m[2]") : fail(404, 'Nicht gefunden.'); // Einladung mit Suchteil: iOS behält ihn beim Symbol
            $own = isset($m[3]) ? row("SELECT round_id FROM foremat_logos WHERE logo=? AND round_id LIKE 'icon-%'", [$m[3]]) : null;
            $name = $own ? row('SELECT json FROM foremat_rounds WHERE id=?', [substr($own['round_id'], 5)]) : null;
            $name = $name ? mb_substr(json_decode($name['json'], true)['name'], 0, 45) : null;
            $icons = $own ? [['src' => "api.php?p=logo/$m[3]", 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'any'], ['src' => "api.php?p=logo/$m[3]", 'sizes' => '512x512', 'type' => 'image/png', 'purpose' => 'maskable']]
                : array_map(fn($n) => ['src' => "static/icon-$n.png", 'sizes' => "{$n}x$n", 'type' => 'image/png'], [192, 512]);
            header('Content-Type: application/manifest+json');
            out(['id' => "./?$b", 'start_url' => $go, 'scope' => './', 'icons' => $icons] + ($name ? ['name' => $name, 'short_name' => mb_strlen($name) <= 15 ? $name : 'Foremat'] : []) + json_decode(file_get_contents(__DIR__ . '/static/manifest.json'), true));
        case 'GET total/*':
            out(total_state(resolve($b)[0]));
        case 'GET live/*':
            [$id, $flight] = resolve($b);
            $dev = ident(substr((string)(is_string($_GET['d'] ?? null) ? $_GET['d'] : ''), 0, 20));
            if ($flight && $dev) seen_phone($b, $dev);
            out(live_state($id, $flight, (int)($_GET['v'] ?? 0)));
        case 'GET einzel':
            einzel_me();
        case 'GET einzel/*':
            einzel_card($b);
        case 'DELETE einzel/*':
            einzel_hide($b);
        case 'POST live/*/stats':
            out(set_stats($b, body()));
        case 'POST live/*/card':
            out(change_card($b, body()));
        case 'POST live/*/give':
            out(set_give($b, body()));
        case 'POST live/*/scores':
            $d = body();
            out(save_scores($b, items($d['items'] ?? null, 1, 200, 'Scores'), ($d['correct'] ?? false) === true));
    }
    fail(404, 'Nicht gefunden.');
}

try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method === 'POST' && in_array($_GET['m'] ?? '', ['PUT', 'DELETE'], true)) $method = $_GET['m'];
    $p = array_pad(explode('/', is_string($_GET['p'] ?? null) ? $_GET['p'] : '', 3), 3, '');
    handle($method, $p[0], in_array($p[0], ['live', 'join', 'total', 'report'], true) ? strtoupper($p[1]) : $p[1], $p[2]);
} catch (Problem $e) {
    http_response_code($e->getCode() ?: 422);
    out(['detail' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log('Foremat: ' . $e);
    http_response_code(500);
    out(['detail' => $e instanceof PDOException ? 'Die Datenbank ist gerade nicht erreichbar. Bleibt das so, bitte die Angaben in config.php prüfen.' : 'Auf dem Server ist ein Fehler aufgetreten.']);
}
