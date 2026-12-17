<?php
/* Anmeldung: Admin (PIN) und Organisatoren (E-Mail und Passwort). */
declare(strict_types=1);

const SESSION_DAYS = 90;

/* Bremst Rateversuche: höchstens $max Einträge je Bereich im Zeitraum. Liefert die ID des Versuchs. */
function throttle(string $scope, int $max = 10, int $seconds = 300): string
{
    $scope = substr(hash('sha256', $scope), 0, 40);
    run('DELETE FROM foremat_tries WHERE expires<?', [time()]);
    $id = code(16);
    run('INSERT INTO foremat_tries(id,scope,expires) VALUES(?,?,?)', [$id, $scope, time() + $seconds]); // zählt vorab, damit parallele Versuche nicht durchrutschen
    if (row('SELECT COUNT(*) AS n FROM foremat_tries WHERE scope=?', [$scope])['n'] > $max) {
        run('DELETE FROM foremat_tries WHERE id=?', [$id]);
        fail(429, 'Zu viele Versuche. Bitte später noch einmal probieren.');
    }
    return $id;
}

function forgive(string $try): void
{
    run('DELETE FROM foremat_tries WHERE id=?', [$try]);
}

function ip(): string
{
    return (string)($_SERVER['REMOTE_ADDR'] ?? '');
}

// ---------- Sitzungen ----------

function my_session(): string
{
    return hash('sha256', $_SERVER['HTTP_X_TOKEN'] ?? '');
}

/* null = nicht angemeldet, sonst ['role' => 'admin'] oder ['role' => 'org', 'id' => …, 'name' => …, 'email' => …] */
function who(): ?array
{
    static $who = false;
    if ($who !== false) return $who;
    if (($_SERVER['HTTP_X_TOKEN'] ?? '') === '') return $who = null;
    $s = row('SELECT user_id FROM foremat_sessions WHERE token=? AND created>?', [my_session(), time() - SESSION_DAYS * 86400]);
    if (!$s) return $who = null;
    if ($s['user_id'] === null) return $who = ($v = view_as()) === false ? ['role' => 'admin', 'id' => null, 'name' => 'Admin'] : $v;
    $u = row('SELECT id,name,email FROM foremat_users WHERE id=? AND verified=1 AND blocked=0', [$s['user_id']]);
    return $who = $u ? ['role' => 'org'] + $u : null;
}

/* Vorschau für den Admin: Seiten so laden, wie sie ein Organisator ("org:<id>"), ein Spieler ("player:<id>") oder ein Gast ("guest") sieht.
   Gilt nur für lesende Anfragen. Rückgabe: der Organisator, null (nicht angemeldet) für Spieler und Gast, false ohne Vorschau. */
function view_as(): array|null|false
{
    $v = $_SERVER['HTTP_X_VIEW_AS'] ?? '';
    if ($v === '' || ($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') return false;
    $GLOBALS['view_as'] = $v;
    if (str_starts_with($v, 'org:')) {
        $u = row('SELECT id,name,email FROM foremat_users WHERE id=?', [substr($v, 4)]);
        return $u ? ['role' => 'org'] + $u : fail(404, 'Diesen Organisator gibt es nicht mehr.');
    }
    return null;
}

/* Läuft gerade eine Vorschau? Dann z. B. kein Handy als verbunden zählen */
function viewing(): string
{
    who();
    return $GLOBALS['view_as'] ?? '';
}

function need_user(): array
{
    return who() ?? fail(401, 'Bitte melde dich an.');
}

function need_admin(): void
{
    if (need_user()['role'] !== 'admin') fail(403, 'Das darf nur der Admin.');
}

function new_session(?string $user): never
{
    $t = bin2hex(random_bytes(32));
    run('DELETE FROM foremat_sessions WHERE created<?', [time() - SESSION_DAYS * 86400]);
    run('INSERT INTO foremat_sessions(token,created,user_id) VALUES(?,?,?)', [hash('sha256', $t), time(), $user]);
    out(['token' => $t]);
}

// ---------- Admin ----------

function pin_hash_stored(): ?string
{
    return row('SELECT v FROM foremat_meta WHERE k=?', ['pin'])['v'] ?? null;
}

/* Erste PIN nur direkt am eigenen Rechner festlegen, nie über Netzwerk oder Webserver. */
function is_local(): bool
{
    return PHP_SAPI === 'cli-server' && in_array(ip(), ['127.0.0.1', '::1'], true)
        && preg_match('/^(localhost|127\.0\.0\.1)(:\d+)?$/D', $_SERVER['HTTP_HOST'] ?? '') && !isset($_SERVER['HTTP_X_FORWARDED_FOR']);
}

function check_pin(string $pin): void
{
    $try = throttle('admin');
    $own = (string)(config()['pin'] ?? '');
    $ok = $own !== '' ? hash_equals(hash('sha256', $own), hash('sha256', $pin)) : password_verify($pin, pin_hash_stored() ?? '');
    if (!$ok) fail(403, 'Die PIN stimmt nicht.');
    forgive($try);
}

function setup_pin(array $d): never
{
    if (!empty(config()['pin']) || pin_hash_stored() || !is_local()) fail(403, 'Die PIN lässt sich nur beim ersten Start direkt an diesem Rechner festlegen.');
    put('foremat_meta', ['k' => 'pin'], ['v' => password_hash(secret($d['pin'] ?? null, 6, 'PIN'), PASSWORD_DEFAULT)]);
    new_session(null);
}

function change_pin(array $d): never
{
    if (!empty(config()['pin'])) fail(409, 'Auf diesem Server steht die PIN in config.php und wird dort geändert.');
    $new = secret($d['new'] ?? null, 6, 'neue PIN');
    check_pin(secret($d['old'] ?? null, 1, 'bisherige PIN'));
    put('foremat_meta', ['k' => 'pin'], ['v' => password_hash($new, PASSWORD_DEFAULT)]);
    run('DELETE FROM foremat_sessions WHERE token<>? AND user_id IS NULL', [my_session()]);
    out(['ok' => true]);
}

function secret(mixed $v, int $min, string $what): string
{
    if (!is_string($v) || strlen($v) > 200 || $v === '') fail(422, FIELD . $what);
    if (strlen($v) < $min) fail(422, "$what: mindestens $min Zeichen.");
    return $v;
}

function email(mixed $v): string
{
    $v = strtolower(trim(is_string($v) ? $v : ''));
    return strlen($v) <= 190 && filter_var($v, FILTER_VALIDATE_EMAIL) ? $v : fail(422, FIELD . 'E-Mail-Adresse');
}

// ---------- E-Mail ----------

/* Versand nur, wenn Absender und Adresse der App in config.php stehen. */
function mail_on(): bool
{
    return !empty(config()['mail_from']) && !empty(config()['url']);
}

function send_mail(string $to, string $subject, string $text): void
{
    $from = config()['mail_from'];
    if (PHP_SAPI === 'cli-server') { // lokaler Test: nichts verschicken, nur protokollieren
        file_put_contents((getenv('FOREMAT_DATA') ?: dirname(__DIR__, 2) . '/data') . '/mail.log', "$to\n$subject\n$text\n---\n", FILE_APPEND);
        return;
    }
    $ok = mail($to, '=?UTF-8?B?' . base64_encode($subject) . '?=', $text, ['From' => "Foremat <$from>", 'MIME-Version' => '1.0', 'Content-Type' => 'text/plain; charset=utf-8', 'Content-Transfer-Encoding' => '8bit'], "-f$from");
    if (!$ok) error_log('Foremat: E-Mail konnte nicht verschickt werden.');
}

function app_link(string $hash): string
{
    return rtrim((string)(config()['url'] ?? ''), '/') . '/#/' . $hash;
}

/* Einmal-Link, nur als Prüfsumme gespeichert. kind: verify oder reset */
function new_token(string $user, string $kind, int $hours): string
{
    $t = bin2hex(random_bytes(24));
    run('DELETE FROM foremat_tokens WHERE expires<? OR (user_id=? AND kind=?)', [time(), $user, $kind]);
    run('INSERT INTO foremat_tokens(token,user_id,kind,expires) VALUES(?,?,?,?)', [hash('sha256', $t), $user, $kind, time() + $hours * 3600]);
    return $t;
}

function use_token(mixed $t, string $kind): string
{
    $h = hash('sha256', is_string($t) ? $t : '');
    $r = row('SELECT user_id FROM foremat_tokens WHERE token=? AND kind=? AND expires>?', [$h, $kind, time()]);
    if (!$r || run('DELETE FROM foremat_tokens WHERE token=?', [$h])->rowCount() !== 1) fail(410, 'Dieser Link ist abgelaufen oder wurde schon benutzt.');
    return $r['user_id'];
}

// ---------- Organisatoren ----------

const KINDS = ['', 'privat', 'club', 'firma', 'reise'];

/* Wortlaut der Werbe-Einwilligung. Er wird genau so angezeigt und mit jeder Zustimmung gespeichert. */
function ads_text(): string
{
    return (config()['ads_text'] ?? '') ?: 'Ja, TEMA Golf darf mir per E-Mail Angebote zu Golfreisen und Turnieren schicken. Das kann ich jederzeit in meinem Konto oder per E-Mail an ' . (config()['admin_mail'] ?? 'anfrage@foremat.de') . ' widerrufen.';
}

/* Letzte Entscheidung zur Werbung, null = nie zugestimmt */
function ads_of(string $user): ?array
{
    return row('SELECT granted,wording,created FROM foremat_consents WHERE user_id=? ORDER BY created DESC LIMIT 1', [$user]);
}

/* Hält Zustimmung oder Widerruf als eigenen Eintrag fest, frühere bleiben als Nachweis stehen. */
function set_ads(string $user, string $mail, bool $on, string $how = 'Widerruf im Konto'): void
{
    if ((bool)(ads_of($user)['granted'] ?? false) === $on) return;
    run('INSERT INTO foremat_consents(id,user_id,email,granted,wording,created) VALUES(?,?,?,?,?,?)', [code(16), $user, $mail, $on ? 1 : 0, $on ? ads_text() : $how, microtime(true)]);
}

/* [Vorname, Nachname]; name allein stammt aus älteren Versionen */
function person_name(array $d): array
{
    return isset($d['last']) ? [text($d['first'] ?? null, 40, 'Vorname'), text($d['last'], 40, 'Nachname')] : split_name(text($d['name'] ?? null, 60, 'Name'));
}

function profile_of(string $id): array
{
    $u = row('SELECT name,first_name AS first,last_name AS last,club,phone,kind,hi,gender,terms FROM foremat_users WHERE id=?', [$id]);
    if ((string)$u['last'] === '') [$u['first'], $u['last']] = split_name($u['name']);
    return ['terms' => (int)$u['terms'] >= TERMS_SINCE, 'ads' => (bool)(ads_of($id)['granted'] ?? false), 'hi' => $u['hi'] === null ? null : (float)$u['hi']] + $u;
}

/* Eigener WhatsApp-Einladungstext: gespeichert in foremat_meta unter 'wa:<Id>' (Admin: 'wa:admin'). Leer = Standardtext. */
function invite_text_key(array $me): string
{
    return 'wa:' . ($me['id'] ?? 'admin');
}

function invite_text_of(?array $me): ?string
{
    if (!$me) return null;
    return row('SELECT v FROM foremat_meta WHERE k=?', [invite_text_key($me)])['v'] ?? null;
}

/* Persönliche Signatur (Abbinder) unter dem Einladungstext: gespeichert unter 'wasig:<Id>'. Leer = Vorname wie bisher. */
function invite_sig_key(array $me): string
{
    return 'wasig:' . ($me['id'] ?? 'admin');
}

function invite_sig_of(?array $me): ?string
{
    if (!$me) return null;
    return row('SELECT v FROM foremat_meta WHERE k=?', [invite_sig_key($me)])['v'] ?? null;
}

function save_invite_text(array $d): never
{
    $me = need_user();
    $t = is_string($d['waText'] ?? null) ? trim($d['waText']) : '';
    $s = is_string($d['waSig'] ?? null) ? trim($d['waSig']) : '';
    if (mb_strlen($t) > 3000) fail(422, 'Der Einladungstext ist zu lang (höchstens 3000 Zeichen).');
    if (mb_strlen($s) > 500) fail(422, 'Die Signatur ist zu lang (höchstens 500 Zeichen).');
    if ($t === '') run('DELETE FROM foremat_meta WHERE k=?', [invite_text_key($me)]);
    else put('foremat_meta', ['k' => invite_text_key($me)], ['v' => $t]);
    if ($s === '') run('DELETE FROM foremat_meta WHERE k=?', [invite_sig_key($me)]);
    else put('foremat_meta', ['k' => invite_sig_key($me)], ['v' => $s]);
    out(['ok' => true, 'waText' => $t === '' ? null : $t, 'waSig' => $s === '' ? null : $s]);
}

/* Freiwillige Angaben im Konto */
function save_profile(array $d): never
{
    $me = need_user();
    if ($me['role'] !== 'org') fail(403, 'Nur für Organisatoren.');
    [$first, $last] = person_name($d);
    $opt = fn($k, $max, $what) => trim(is_string($d[$k] ?? null) ? $d[$k] : '') === '' ? null : text($d[$k], $max, $what);
    $phone = $opt('phone', 30, 'Telefon');
    if ($phone !== null && !preg_match('~^[0-9+()/ .-]{5,30}$~D', $phone)) fail(422, FIELD . 'Telefon');
    $golf = isset($d['hi']) ? golf_fields($d) : null;
    $old = profile_of($me['id']);
    run('UPDATE foremat_users SET name=?, first_name=?, last_name=?, club=?, phone=?, kind=? WHERE id=?', [trim("$first $last"), $first, $last, $opt('club', 80, 'Golfclub oder Firma'), $phone, choice($d['kind'] ?? '', KINDS, 'Art des Organisators') ?: null, $me['id']]);
    set_ads($me['id'], $me['email'], choice($d['ads'] ?? null, [true, false], 'Einwilligung'));
    if ($golf) save_golf($me['id'], $golf);
    host_sync($me['id'], $old);
    out(profile_of($me['id']));
}

/* Für den Admin: nur gültige Einwilligungen von Organisatoren, die ihre E-Mail-Adresse per Link bestätigt haben */
function ads_list(): array
{
    $out = [];
    foreach (rows('SELECT id,email,confirmed FROM foremat_users WHERE confirmed IS NOT NULL AND blocked=0') as $u) {
        $a = ads_of($u['id']);
        if (!$a || !$a['granted']) continue;
        $p = profile_of($u['id']);
        $out[] = ['first' => $p['first'], 'last' => $p['last'], 'email' => $u['email'], 'club' => $p['club'], 'kind' => $p['kind'], 'granted' => (int)$a['created'], 'confirmed' => (int)$u['confirmed'], 'wording' => $a['wording']];
    }
    return $out;
}

/* Wer vor diesem Zeitpunkt zugestimmt hat, wird erneut gefragt. Bei wesentlichen Änderungen der Nutzungsbedingungen auf time() des Änderungstags setzen. */
const TERMS_SINCE = 1;

function need_terms(array $d): void
{
    if (($d['terms'] ?? null) !== true) fail(422, 'Bitte stimme den Nutzungsbedingungen zu. Fehlt das Feld dafür, lade die Seite neu.');
}

/* Organisator mit älterem Konto stimmt nachträglich zu */
function accept_terms(array $d): never
{
    $me = need_user();
    if ($me['role'] !== 'org') fail(403, 'Nur für Organisatoren.');
    need_terms($d);
    run('UPDATE foremat_users SET terms=? WHERE id=?', [time(), $me['id']]);
    out(['ok' => true]);
}

function register(array $d): never
{
    [$first, $last] = person_name($d);
    $name = trim("$first $last");
    $mail = email($d['email'] ?? null);
    $hash = password_hash(secret($d['password'] ?? null, 8, 'Passwort'), PASSWORD_DEFAULT);
    if (($d['consent'] ?? null) !== true) fail(422, 'Bitte stimme der Speicherung deiner Daten zu.');
    need_terms($d);
    throttle('register-ip:' . ip(), 10, 3600);
    throttle("register:$mail", 5, 3600);
    $u = row('SELECT id,verified FROM foremat_users WHERE email=?', [$mail]);
    $known = $u && $u['verified'];
    if ($known && !mail_on()) fail(409, 'Für diese E-Mail-Adresse gibt es schon ein Konto. Bitte melde dich an.');
    if ($known) {
        // nach außen dieselbe Antwort, damit niemand fremde Konten erkunden kann
        send_mail($mail, 'Dein Foremat-Konto', "Hallo,\n\nfür diese E-Mail-Adresse gibt es bereits ein Foremat-Konto. Hier meldest du dich an:\n" . app_link('anmelden') . "\n\nWenn du das nicht warst, kannst du diese E-Mail ignorieren.\n");
        out(['verify' => true]);
    }
    $id = $u['id'] ?? code(12);
    $vals = [$name, $first, $last, $hash, mail_on() ? 0 : 1, time(), $id];
    if ($u) run('UPDATE foremat_users SET name=?, first_name=?, last_name=?, hash=?, verified=?, created=? WHERE id=? AND verified=0', $vals);
    else run('INSERT INTO foremat_users(name,first_name,last_name,hash,verified,created,id,email,blocked) VALUES(?,?,?,?,?,?,?,?,0)', [...$vals, $mail]);
    run('UPDATE foremat_users SET terms=? WHERE id=? AND verified=?', [time(), $id, mail_on() ? 0 : 1]);
    if ($u) run('DELETE FROM foremat_consents WHERE user_id=?', [$id]); // neue Registrierung ersetzt die unbestätigte
    set_ads($id, $mail, ($d['ads'] ?? null) === true);
    if (!mail_on()) new_session($id);
    send_mail($mail, 'Bitte bestätige dein Foremat-Konto', "Hallo,\n\nbitte bestätige deine Registrierung als Organisator bei Foremat:\n" . app_link('bestaetigen/' . new_token($id, 'verify', 48)) . "\n\nDer Link gilt 48 Stunden. Wenn du dich nicht registriert hast, kannst du diese E-Mail ignorieren.\n");
    out(['verify' => true]);
}

/* Bestätigt das Konto. Das Passwort gehört dazu, damit niemand ein Konto auf eine fremde Adresse vorbereiten kann. */
function verify_user(array $d): never
{
    $h = hash('sha256', is_string($d['token'] ?? null) ? $d['token'] : '');
    $u = row('SELECT u.id,u.hash FROM foremat_tokens t JOIN foremat_users u ON u.id=t.user_id WHERE t.token=? AND t.kind=? AND t.expires>?', [$h, 'verify', time()])
        ?? fail(410, 'Dieser Link ist abgelaufen oder wurde schon benutzt. Versuch, dich anzumelden, oder registriere dich neu.');
    $try = throttle("verify:{$u['id']}");
    if (!password_verify(secret($d['password'] ?? null, 1, 'Passwort'), $u['hash'])) fail(403, 'Das Passwort stimmt nicht. Nimm das Passwort von deiner Registrierung.');
    forgive($try);
    $id = use_token($d['token'], 'verify');
    run('UPDATE foremat_users SET verified=1, confirmed=? WHERE id=?', [time(), $id]);
    new_session($id);
}

function login_user(array $d): never
{
    $mail = email($d['email'] ?? null);
    $try = throttle("login:$mail");
    $u = row('SELECT id,hash,verified,blocked FROM foremat_users WHERE email=?', [$mail]);
    // auch ohne Konto rechnen, damit die Antwortzeit nichts verrät
    $pw = secret($d['password'] ?? null, 1, 'Passwort');
    $ok = $u ? password_verify($pw, $u['hash']) : password_hash($pw, PASSWORD_DEFAULT) === '';
    if (!$u || !$ok) fail(403, 'E-Mail-Adresse oder Passwort stimmt nicht.');
    if (!$u['verified']) fail(403, 'Bitte bestätige zuerst den Link in der E-Mail, die wir dir geschickt haben.');
    if ($u['blocked']) fail(403, 'Dieses Konto ist gesperrt. Bitte wende dich an den Admin.');
    forgive($try);
    new_session($u['id']);
}

function forgot(array $d): never
{
    $mail = email($d['email'] ?? null);
    if (!mail_on()) fail(409, 'Der E-Mail-Versand ist nicht eingerichtet. Bitte wende dich an den Admin.');
    throttle('forgot-ip:' . ip(), 10, 3600);
    throttle("forgot:$mail", 3, 3600);
    $u = row('SELECT id FROM foremat_users WHERE email=? AND verified=1', [$mail]);
    if ($u) send_mail($mail, 'Neues Passwort für Foremat', "Hallo,\n\nhier legst du ein neues Passwort fest:\n" . app_link('passwort/' . new_token($u['id'], 'reset', 2)) . "\n\nDer Link gilt 2 Stunden. Wenn du das nicht warst, kannst du diese E-Mail ignorieren.\n");
    out(['ok' => true]);
}

function reset_password(array $d): never
{
    $hash = password_hash(secret($d['password'] ?? null, 8, 'Passwort'), PASSWORD_DEFAULT);
    $id = use_token($d['token'] ?? null, 'reset');
    run('UPDATE foremat_users SET hash=? WHERE id=?', [$hash, $id]);
    run('DELETE FROM foremat_sessions WHERE user_id=?', [$id]);
    out(['ok' => true]);
}

function delete_user(string $id): void
{
    foreach (rows('SELECT id FROM foremat_rounds WHERE owner=?', [$id]) as $r) delete_round($r['id']);
    foreach (['sessions', 'tokens', 'consents'] as $t) run("DELETE FROM foremat_$t WHERE user_id=?", [$id]);
    run('DELETE FROM foremat_logos WHERE round_id=?', ["user-$id"]);
    run('DELETE FROM foremat_users WHERE id=?', [$id]);
}

/* Organisator ändert sein Passwort oder löscht sein Konto */
function account(array $d): never
{
    $me = need_user();
    if ($me['role'] !== 'org') fail(403, 'Nur für Organisatoren.');
    $try = throttle("login:{$me['email']}");
    if (!password_verify(secret($d['password'] ?? null, 1, 'Passwort'), row('SELECT hash FROM foremat_users WHERE id=?', [$me['id']])['hash'])) fail(403, 'Das Passwort stimmt nicht.');
    forgive($try);
    if (($d['delete'] ?? false) === true) {
        delete_user($me['id']);
    } else {
        run('UPDATE foremat_users SET hash=? WHERE id=?', [password_hash(secret($d['new'] ?? null, 8, 'neues Passwort'), PASSWORD_DEFAULT), $me['id']]);
        run('DELETE FROM foremat_sessions WHERE user_id=? AND token<>?', [$me['id'], my_session()]);
    }
    out(['ok' => true]);
}

/* Admin verwaltet Organisatoren */
function manage_user(string $id, string $what): never
{
    if (!row('SELECT id FROM foremat_users WHERE id=?', [$id])) fail(404, 'Organisator nicht gefunden.');
    switch ($what) {
        case 'block':
            run('UPDATE foremat_users SET blocked=1 WHERE id=?', [$id]);
            run('DELETE FROM foremat_sessions WHERE user_id=?', [$id]);
            break;
        case 'unblock':
            run('UPDATE foremat_users SET blocked=0, verified=1 WHERE id=?', [$id]);
            break;
        case 'noads': // Widerruf per E-Mail oder Telefon
            set_ads($id, row('SELECT email FROM foremat_users WHERE id=?', [$id])['email'], false, 'Widerruf, vom Admin eingetragen');
            break;
        case 'delete':
            delete_user($id);
            break;
        case 'reset':
            out(['token' => new_token($id, 'reset', 48)]);
        default:
            fail(404, 'Nicht gefunden.');
    }
    out(['ok' => true]);
}
