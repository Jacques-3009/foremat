<?php
declare(strict_types=1);

/* Spielformen für das Turnierformular: die fest programmierten aus FORMATS, sortiert in drei Kategorien,
   und eigene Spielformen des Admins. Eine eigene Spielform rechnet immer nach einer festen (base) und
   legt Name, Beschreibung, Kategorie, Teamgröße, Zählweisen und Vorgabenanteil fest.
   Gespeichert in foremat_meta unter 'formats': {builtin: {key: {cat, off}}, custom: [{id, name, info, cat, base, allowance, teamSize, scoring, off}]} */

const FORMAT_CATS = ['single' => 'Einzel- & Grundformate', 'team' => 'Team- & Zweierformate', 'fun' => 'Sonder-, Spaß- & Nebenwertungen'];

function format_cfg(): array
{
    $v = json_decode((string)(row('SELECT v FROM foremat_meta WHERE k=?', ['formats'])['v'] ?? ''), true);
    return ['builtin' => is_array($v['builtin'] ?? null) ? $v['builtin'] : [], 'custom' => is_array($v['custom'] ?? null) ? $v['custom'] : []];
}

/* Fest programmierte Spielformen, die im Formular wählbar sind (ohne die noch nicht freigegebenen) */
function builtin_formats(): array
{
    return array_filter(FORMATS, fn($f) => empty($f['off']));
}

function default_cat(array $f): string
{
    if (isset($f['cat'])) return $f['cat'];
    return $f['kind'] === 'single' ? 'single' : (in_array($f['kind'], ['skins', 'fun'], true) ? 'fun' : 'team');
}

/* Rechenregeln für eigene Spielformen: die wählbaren, dazu ausgeblendete, auf denen schon eine eigene Form aufbaut */
function format_bases(): array
{
    return builtin_formats() + array_intersect_key(FORMATS, array_flip(array_column(format_cfg()['custom'], 'base')));
}

/* Alle wählbaren Spielformen in der Reihenfolge des Formulars */
function format_list(): array
{
    $cfg = format_cfg();
    $out = [];
    foreach (builtin_formats() as $k => $f) {
        $b = $cfg['builtin'][$k] ?? [];
        $out[] = ['key' => $k, 'base' => $k, 'name' => $f['name'], 'info' => $f['info'], 'cat' => isset(FORMAT_CATS[$b['cat'] ?? '']) ? $b['cat'] : default_cat($f),
            'off' => !empty($b['off']), 'custom' => false, 'allowance' => $f['allowance']];
    }
    foreach ($cfg['custom'] as $c) $out[] = $c + ['custom' => true];
    return $out;
}

function format_entry(string $key): ?array
{
    foreach (format_list() as $e) if ($e['key'] === $key) return $e;
    return null;
}

/* Name und Beschreibung, wie sie Spieler sehen: bei eigenen Spielformen der eigene Name */
function format_name(array $rd): string
{
    return $rd['formatName'] ?? FORMATS[$rd['format']]['name'];
}

function format_info(array $rd): string
{
    return $rd['formatInfo'] ?? FORMATS[$rd['format']]['info'];
}

/* Admin speichert Kategorien, an/aus und die eigenen Spielformen */
function save_formats(array $d): array
{
    $base = format_bases();
    $builtin = [];
    foreach ($base as $k => $f) {
        $b = $d['builtin'][$k] ?? [];
        $builtin[$k] = ['cat' => choice($b['cat'] ?? default_cat($f), array_keys(FORMAT_CATS), 'Kategorie'), 'off' => (bool)($b['off'] ?? false)];
    }
    $old = array_column(format_cfg()['custom'], null, 'id');
    $custom = [];
    $names = array_map(fn($f) => mb_strtolower($f['name']), $base);
    foreach (is_array($d['custom'] ?? null) && array_is_list($d['custom']) ? $d['custom'] : [] as $c) {
        if (!is_array($c)) fail(422, FIELD . 'Spielform');
        $id = is_string($c['id'] ?? null) && isset($old[$c['id']]) ? $c['id'] : 'v' . code(7); // neue bekommen eine neue Id
        $name = text($c['name'] ?? null, 40, 'Name der Spielform');
        if (mb_strlen($name) > 40) fail(422, 'Der Name einer Spielform darf höchstens 40 Zeichen haben.');
        if (in_array(mb_strtolower($name), $names, true)) fail(422, "Die Spielform „{$name}“ gibt es schon.");
        $names[] = mb_strtolower($name);
        $k = choice($c['base'] ?? null, array_keys($base), 'Rechenregel');
        $f = $base[$k];
        $info = trim((string)($c['info'] ?? ''));
        if ($info !== '') $info = text($info, 300, 'Beschreibung');
        if (mb_strlen($info) > 300) fail(422, 'Die Beschreibung darf höchstens 300 Zeichen haben.');
        $size = isset($f['sizes']) && ($c['teamSize'] ?? null) !== null ? choice($c['teamSize'], array_keys($f['sizes']), 'Teamgröße') : null;
        $scoring = null;
        if (is_array($f['scoring'] ?? null)) {
            $scoring = array_values(array_intersect($f['scoring'], is_array($c['scoring'] ?? null) ? $c['scoring'] : $f['scoring']));
            if (!$scoring) fail(422, "Bitte für „{$name}“ mindestens eine Zählweise wählen.");
        }
        $custom[] = ['key' => $id, 'id' => $id, 'name' => $name, 'info' => $info !== '' ? $info : $f['info'], 'cat' => choice($c['cat'] ?? null, array_keys(FORMAT_CATS), 'Kategorie'),
            'base' => $k, 'allowance' => number($c['allowance'] ?? $f['allowance'], 0, 100, 'Vorgabenanteil'), 'teamSize' => $size, 'scoring' => $scoring, 'off' => (bool)($c['off'] ?? false)];
    }
    if (count(array_filter($builtin, fn($b) => !$b['off'])) + count(array_filter($custom, fn($c) => !$c['off'])) === 0) fail(422, 'Mindestens eine Spielform muss eingeschaltet bleiben.');
    put('foremat_meta', ['k' => 'formats'], ['v' => json_encode(['builtin' => $builtin, 'custom' => $custom], JSON_UNESCAPED_UNICODE)]);
    return formats_state();
}

function formats_state(): array
{
    return ['cats' => FORMAT_CATS, 'list' => format_list(), 'base' => format_bases()];
}
