<?php
/* Golfplätze. Anlegen und ändern darf nur der Admin. */
declare(strict_types=1);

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
    // Runde einer 27-Loch-Anlage (3 × 9): Name der Anlage und Kombination, damit der Assistent alle Runden gemeinsam bearbeiten kann
    if (($d['group'] ?? null) !== null) {
        $c['group'] = text($d['group'], 100, 'Name der Anlage');
        $c['combo'] = choice($d['combo'] ?? null, ['AB', 'AC', 'BC', 'A', 'B', 'C'], 'Runde der Anlage');
        if ($n !== (strlen($c['combo']) === 2 ? 18 : 9)) fail(422, "Runde {$c['combo']}: falsche Zahl an Löchern.");
    }
    put('foremat_courses', ['id' => $id], ['json' => json_encode($c, JSON_THROW_ON_ERROR)]);
    return $c;
}

/* Der mitgelieferte Beispielplatz. Wird er zu einem echten Platz umbenannt, zählt er nicht mehr dazu. */
function is_demo(array $c): bool
{
    return $c['id'] === 'demo' && str_starts_with($c['name'], 'Beispielplatz');
}

function get_course(string $id): ?array
{
    $r = row('SELECT json FROM foremat_courses WHERE id=?', [$id]);
    return $r ? json_decode($r['json'], true) : null;
}

