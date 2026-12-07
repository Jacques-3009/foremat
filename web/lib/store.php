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
        $db->query("SELECT v FROM foremat_meta WHERE k='schema'")->fetchColumn() ?: create_tables($db);
    } catch (PDOException) {
        create_tables($db);
    }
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
