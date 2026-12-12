<?php
/* Datenbank: MySQL/MariaDB auf dem Webhosting (config.php), SQLite beim lokalen Start mit start.bat. */
declare(strict_types=1);

function config(): array
{
    static $c = null;
    if ($c === null) {
        $f = dirname(__DIR__) . '/config.php';
        $c = is_file($f) ? require $f : [];
        if (!$c && PHP_SAPI !== 'cli-server') throw new Problem('config.php fehlt. Bitte config.example.php kopieren und ausfüllen.', 500);
        if ($c && PHP_SAPI !== 'cli-server' && strlen((string)($c['pin'] ?? '')) < 8) throw new Problem('In config.php fehlt eine PIN mit mindestens 8 Zeichen.', 500);
    }
    return $c;
}

function has_claude(): bool
{
    return (bool)claude_key() && is_file(__DIR__ . '/vendor/autoload.php');
}

function claude_key(): string
{
    return trim((string)(config()['claude_key'] ?? '')) ?: trim((string)getenv('ANTHROPIC_API_KEY'));
}

function is_mysql(): bool
{
    return !empty(config()['db_name']);
}

function for_update(): string
{
    return is_mysql() ? ' FOR UPDATE' : ''; // SQLite sperrt mit BEGIN IMMEDIATE die ganze Datei
}

function db(): PDO
{
    static $db = null;
    if ($db) return $db;
    $c = config();
    $opt = [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC];
    if (is_mysql()) {
        $db = new PDO("mysql:host={$c['db_host']};port=" . ($c['db_port'] ?? 3306) . ";dbname={$c['db_name']};charset=utf8mb4", $c['db_user'], $c['db_password'], $opt);
    } else {
        $dir = getenv('FOREMAT_DATA') ?: dirname(__DIR__, 2) . '/data';
        if (!is_dir($dir)) mkdir($dir, 0700, true);
        $db = new PDO("sqlite:$dir/foremat-php.db", null, null, $opt);
        $db->exec('PRAGMA busy_timeout=8000');
    }
    try {
        $schema = (int)$db->query("SELECT v FROM foremat_meta WHERE k='schema'")->fetchColumn();
    } catch (PDOException) {
        $schema = 0;
    }
    if ($schema < 1) create_tables($db);
    if ($schema < 2) upgrade_2($db);
    if ($schema < 3) upgrade_3($db);
    if ($schema < 4) upgrade_4($db);
    if ($schema < 5) upgrade_5($db);
    if ($schema < 6) upgrade_6($db);
    if ($schema < 7) upgrade_7($db);
    if ($schema < 8) upgrade_8($db);
    if ($schema < 9) upgrade_9($db);
    if ($schema < 10) upgrade_10($db);
    if ($schema < 11) upgrade_11($db);
    if ($schema < 12) upgrade_12($db);
    if ($schema < 13) upgrade_13($db);
    return $db;
}

function create_tables(PDO $db): void
{
    // Groß-/Kleinschreibung zählt bei Codes, deshalb binärer Vergleich
    [$id, $txt, $end] = is_mysql() ? ['VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin', 'LONGTEXT', ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'] : ['TEXT', 'TEXT', ''];
    foreach ([
        "meta(k $id NOT NULL PRIMARY KEY, v $txt)",
        "sessions(token $id NOT NULL PRIMARY KEY, created BIGINT NOT NULL)",
        "fails(id $id NOT NULL PRIMARY KEY, ts BIGINT NOT NULL)",
        "courses(id $id NOT NULL PRIMARY KEY, json $txt)",
        "rounds(id $id NOT NULL PRIMARY KEY, code $id NOT NULL UNIQUE, json $txt, version BIGINT NOT NULL, created BIGINT NOT NULL)",
        "flights(code $id NOT NULL PRIMARY KEY, round_id $id NOT NULL, flight $id NOT NULL)",
        "phones(code $id NOT NULL, device $id NOT NULL, seen BIGINT NOT NULL, PRIMARY KEY(code, device))",
        "scores(round_id $id NOT NULL, unit $id NOT NULL, hole INT NOT NULL, strokes INT, ts DOUBLE PRECISION NOT NULL, PRIMARY KEY(round_id, unit, hole))",
    ] as $t) {
        $db->exec("CREATE TABLE IF NOT EXISTS foremat_$t$end");
    }
    $pars = [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5];
    $sis = [7, 3, 17, 1, 11, 5, 15, 9, 13, 8, 18, 2, 6, 12, 4, 16, 10, 14];
    $len = [345, 478, 152, 388, 331, 372, 164, 465, 318, 352, 141, 395, 492, 325, 381, 158, 340, 470];
    $demo = ['id' => 'demo', 'name' => 'Beispielplatz (erfundene Daten)', 'country' => 'DE', 'unit' => 'm', 'holes' => array_map(fn($p, $s) => ['par' => $p, 'si' => $s], $pars, $sis), 'tees' => [
        ['id' => 'gelb', 'name' => 'Gelb', 'gender' => 'M', 'cr' => 71.2, 'slope' => 128, 'par' => 72, 'lengths' => $len, 'table' => []],
        ['id' => 'rot', 'name' => 'Rot', 'gender' => 'W', 'cr' => 72.8, 'slope' => 125, 'par' => 72, 'lengths' => array_map(fn($x) => (int)round($x * .88), $len), 'table' => []]]];
    $ignore = is_mysql() ? 'INSERT IGNORE' : 'INSERT OR IGNORE';
    $db->prepare("$ignore INTO foremat_courses(id,json) VALUES('demo',?)")->execute([json_encode($demo)]);
    $db->exec("$ignore INTO foremat_meta(k,v) VALUES('schema','1')");
}

/* Version 2: Organisatoren, Einladungen, Kader */
function upgrade_2(PDO $db): void
{
    $my = is_mysql();
    [$id, $mail, $end] = $my ? ['VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin', 'VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin', ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'] : ['TEXT', 'TEXT', ''];
    foreach ([
        "users(id $id NOT NULL PRIMARY KEY, email $mail NOT NULL UNIQUE, name VARCHAR(250) NOT NULL, hash VARCHAR(255) NOT NULL, verified INT NOT NULL, blocked INT NOT NULL, created BIGINT NOT NULL)",
        "tokens(token $id NOT NULL PRIMARY KEY, user_id $id NOT NULL, kind $id NOT NULL, expires BIGINT NOT NULL)",
        "tries(id $id NOT NULL PRIMARY KEY, scope $id NOT NULL, expires BIGINT NOT NULL)",
        "squad(id $id NOT NULL PRIMARY KEY, round_id $id NOT NULL, name VARCHAR(250) NOT NULL, email $mail, hi DOUBLE PRECISION NOT NULL, gender $id NOT NULL, secret $id NOT NULL, created BIGINT NOT NULL, UNIQUE(round_id, email))",
    ] as $t) {
        $db->exec("CREATE TABLE IF NOT EXISTS foremat_$t$end");
    }
    foreach (["sessions ADD COLUMN user_id $id", "rounds ADD COLUMN owner $id", "rounds ADD COLUMN invite $id"] as $c) {
        try {
            $db->exec("ALTER TABLE foremat_$c");
        } catch (PDOException $e) { // Spalte gibt es schon, etwa weil zwei Aufrufe gleichzeitig umstellen
            if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
        }
    }
    $db->exec("UPDATE foremat_meta SET v='2' WHERE k='schema'");
}

/* Version 3: gespeicherte und bestätigte Ergebnisse je Flight */
function upgrade_3(PDO $db): void
{
    [$id, $mail, $end] = is_mysql() ? ['VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin', 'VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin', ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'] : ['TEXT', 'TEXT', ''];
    $db->exec("CREATE TABLE IF NOT EXISTS foremat_cards(round_id $id NOT NULL, flight $id NOT NULL, card $id NOT NULL, sig $id NOT NULL, by_player $id, by_email $mail, by_name VARCHAR(250) NOT NULL,
        ok_name VARCHAR(250), ok_org INT, created BIGINT NOT NULL, PRIMARY KEY(round_id, flight))$end");
    $db->exec("UPDATE foremat_meta SET v='3' WHERE k='schema'");
}

/* Version 4: Turnierlogos */
function upgrade_4(PDO $db): void
{
    [$id, $txt, $end] = is_mysql() ? ['VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin', 'LONGTEXT CHARACTER SET ascii', ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'] : ['TEXT', 'TEXT', ''];
    $db->exec("CREATE TABLE IF NOT EXISTS foremat_logos(round_id $id NOT NULL PRIMARY KEY, logo $id NOT NULL UNIQUE, png $txt NOT NULL)$end");
    $db->exec("UPDATE foremat_meta SET v='4' WHERE k='schema'");
}

/* Version 5: Turniere über mehrere Tage. Jeder Tag ist eine Zeile, parent zeigt auf den zuerst angelegten Tag. */
function upgrade_5(PDO $db): void
{
    try {
        $db->exec('ALTER TABLE foremat_rounds ADD COLUMN parent ' . (is_mysql() ? 'VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin' : 'TEXT'));
    } catch (PDOException $e) {
        if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
    }
    $db->exec("UPDATE foremat_meta SET v='5' WHERE k='schema'");
}

/* Version 6: Vor- und Nachname getrennt (name bleibt der volle Name für die Anzeige) */
function upgrade_6(PDO $db): void
{
    foreach (['first', 'last'] as $c) {
        try {
            $db->exec("ALTER TABLE foremat_squad ADD COLUMN {$c}_name VARCHAR(250)");
        } catch (PDOException $e) {
            if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
        }
    }
    $db->exec("UPDATE foremat_meta SET v='6' WHERE k='schema'");
}

/* Version 7: Organisator-Profil und Werbe-Einwilligungen. confirmed = Zeitpunkt, zu dem die E-Mail-Adresse per Link bestätigt wurde */
function upgrade_7(PDO $db): void
{
    [$id, $mail, $end] = is_mysql() ? ['VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin', 'VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin', ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'] : ['TEXT', 'TEXT', ''];
    foreach (['first_name VARCHAR(250)', 'last_name VARCHAR(250)', 'club VARCHAR(250)', 'phone VARCHAR(60)', 'kind VARCHAR(20)', 'confirmed BIGINT'] as $c) {
        try {
            $db->exec("ALTER TABLE foremat_users ADD COLUMN $c");
        } catch (PDOException $e) {
            if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
        }
    }
    $db->exec("CREATE TABLE IF NOT EXISTS foremat_consents(id $id NOT NULL PRIMARY KEY, user_id $id NOT NULL, email $mail NOT NULL, granted INT NOT NULL, wording VARCHAR(1000) NOT NULL, created DOUBLE PRECISION NOT NULL)$end");
    if (!empty(config()['mail_from']) && !empty(config()['url'])) $db->exec('UPDATE foremat_users SET confirmed=created WHERE verified=1 AND confirmed IS NULL');
    $db->exec("UPDATE foremat_meta SET v='7' WHERE k='schema'");
}

/* Version 8: HCPI und Wertung (M/W) des Organisators, er ist immer der erste Spieler im Kader */
function upgrade_8(PDO $db): void
{
    foreach (['hi DOUBLE PRECISION', 'gender VARCHAR(1)'] as $c) {
        try {
            $db->exec("ALTER TABLE foremat_users ADD COLUMN $c");
        } catch (PDOException $e) {
            if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
        }
    }
    $db->exec("UPDATE foremat_meta SET v='8' WHERE k='schema'");
}

/* Version 9: Push-Nachrichten, gemeldete Inhalte */
function upgrade_9(PDO $db): void
{
    [$id, $mail, $txt, $end] = is_mysql() ? ['VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin', 'VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin', 'VARCHAR(1000) CHARACTER SET ascii COLLATE ascii_bin', ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'] : ['TEXT', 'TEXT', 'TEXT', ''];
    foreach ([
        "push(id $id NOT NULL PRIMARY KEY, player $id NOT NULL, round_id $id NOT NULL, endpoint $txt NOT NULL, p256dh VARCHAR(120) NOT NULL, auth VARCHAR(40) NOT NULL, tz VARCHAR(60), created BIGINT NOT NULL)",
        "sent(id $id NOT NULL PRIMARY KEY, created BIGINT NOT NULL)",
        "reports(id $id NOT NULL PRIMARY KEY, round_id $id NOT NULL, reason $id NOT NULL, message TEXT NOT NULL, email $mail, created BIGINT NOT NULL)",
    ] as $t) {
        $db->exec("CREATE TABLE IF NOT EXISTS foremat_$t$end");
    }
    $db->exec((is_mysql() ? 'INSERT IGNORE' : 'INSERT OR IGNORE') . " INTO foremat_meta(k,v) VALUES('tick','0')");
    $db->exec("UPDATE foremat_meta SET v='9' WHERE k='schema'");
}

/* Version 10: Zeitpunkt der Zustimmung zu den Nutzungsbedingungen */
function upgrade_10(PDO $db): void
{
    foreach (['users', 'squad'] as $t) {
        try {
            $db->exec("ALTER TABLE foremat_$t ADD COLUMN terms BIGINT");
        } catch (PDOException $e) {
            if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
        }
    }
    $db->exec("UPDATE foremat_meta SET v='10' WHERE k='schema'");
}

/* Version 11: pending = 1, wenn der Organisator nur den Namen eingetragen hat; HCPI und Wertung ergänzt der Spieler bei seiner Anmeldung */
/* Version 13: Einzelmatch-Statistik je Loch (Putts, Bunkerschläge, Strafschläge), freiwillig */
function upgrade_13(PDO $db): void
{
    foreach (['putts', 'bunker', 'pen'] as $c) {
        try {
            $db->exec("ALTER TABLE foremat_scores ADD COLUMN $c SMALLINT");
        } catch (PDOException $e) {
            if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
        }
    }
    $db->exec("UPDATE foremat_meta SET v='13' WHERE k='schema'");
}

/* Version 12: Zeitpunkt, zu dem ein Spieler seine Einladung zum ersten Mal geöffnet hat */
function upgrade_12(PDO $db): void
{
    try {
        $db->exec('ALTER TABLE foremat_squad ADD COLUMN opened BIGINT');
    } catch (PDOException $e) {
        if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
    }
    $db->exec("UPDATE foremat_meta SET v='12' WHERE k='schema'");
}

function upgrade_11(PDO $db): void
{
    try {
        $db->exec('ALTER TABLE foremat_squad ADD COLUMN pending SMALLINT');
    } catch (PDOException $e) {
        if (!preg_match('/duplicate column/i', $e->getMessage())) throw $e;
    }
    $db->exec("UPDATE foremat_meta SET v='11' WHERE k='schema'");
}

function run(string $sql, array $args = []): PDOStatement
{
    $s = db()->prepare($sql);
    $s->execute($args);
    return $s;
}

function rows(string $sql, array $args = []): array
{
    return run($sql, $args)->fetchAll();
}

function row(string $sql, array $args = []): ?array
{
    return rows($sql, $args)[0] ?? null;
}

/* Einfügen oder aktualisieren */
function put(string $table, array $key, array $values): void
{
    $all = $key + $values;
    $cols = array_keys($values);
    $set = is_mysql() ? 'ON DUPLICATE KEY UPDATE ' . implode(',', array_map(fn($c) => "$c=VALUES($c)", $cols))
        : 'ON CONFLICT(' . implode(',', array_keys($key)) . ') DO UPDATE SET ' . implode(',', array_map(fn($c) => "$c=excluded.$c", $cols));
    run("INSERT INTO $table(" . implode(',', array_keys($all)) . ') VALUES(' . implode(',', array_fill(0, count($all), '?')) . ") $set", array_values($all));
}

function tx(callable $fn): void
{
    db()->exec(is_mysql() ? 'START TRANSACTION' : 'BEGIN IMMEDIATE');
    try {
        $fn();
        db()->exec('COMMIT');
    } catch (Throwable $e) {
        db()->exec('ROLLBACK');
        throw $e;
    }
}
