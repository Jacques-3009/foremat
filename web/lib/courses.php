<?php
/* Golfplätze. Anlegen und ändern darf nur der Admin. */
declare(strict_types=1);

/* Für den Export markierte Plätze: foremat_meta 'export:<Platz-ID>' = '1'. Liefert [Platz-ID => true]. */
function marked_courses(): array
{
    $ids = [];
    foreach (rows("SELECT k FROM foremat_meta WHERE k LIKE 'export:%'") as $r) $ids[substr($r['k'], 7)] = true;
    return $ids;
}

function save_course(array $d, string $id): array
{
    $c = course_data($d, $id);
    put('foremat_courses', ['id' => $id], ['json' => json_encode($c, JSON_THROW_ON_ERROR)]);
    return $c;
}

/* Prüft und vereinheitlicht die Angaben eines Platzes, ohne zu speichern. */
function course_data(array $d, string $id): array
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
    // Region innerhalb des Landes (Hessen, Andalusien …), frei wählbar, für die Gliederung der Übersicht
    if (is_string($d['region'] ?? null) && trim($d['region']) !== '') $c['region'] = text($d['region'], 60, 'Region');
    // Runde einer 27-Loch-Anlage (3 × 9): Name der Anlage und Kombination, damit der Assistent alle Runden gemeinsam bearbeiten kann
    if (($d['group'] ?? null) !== null) {
        $c['group'] = text($d['group'], 100, 'Name der Anlage');
        $c['combo'] = choice($d['combo'] ?? null, ['AB', 'AC', 'BC', 'A', 'B', 'C'], 'Runde der Anlage');
        if ($n !== (strlen($c['combo']) === 2 ? 18 : 9)) fail(422, "Runde {$c['combo']}: falsche Zahl an Löchern.");
    }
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



/* Platzprüfung: findet Angaben, die gespeichert werden dürfen, aber wahrscheinlich nicht stimmen.
   Ergebnis: [['level' => 'error'|'warn'|'info', 'text' => …], …]. error: Turniere rechnen falsch oder brechen ab. */
function course_check(array $c, array $all = []): array
{
    $out = [];
    $add = function (string $level, string $text) use (&$out) { $out[] = ['level' => $level, 'text' => $text]; };
    $n = count($c['holes']);
    $parSum = array_sum(array_column($c['holes'], 'par'));
    $h = fn($v) => fmt_hcp(round((float)$v, 1));
    $title = fn($t) => $t['name'] . ($t['gender'] === 'M' ? ' Herren' : ($t['gender'] === 'W' ? ' Damen' : ''));
    // Spielvorgabe nach Formel, gerundet wie im Turnier
    $formula = function (float $hi, array $t) use ($n): int {
        $cr = $n === 9 && $t['cr'] > 50 ? $t['cr'] / 2 : $t['cr'];
        $x = $n === 9 ? $hi / 2 : $hi;
        return (int)floor($x * $t['slope'] / 113 + $cr - $t['par'] + 0.5 + 1e-7);
    };

    // Löcher und Längen
    foreach ($c['holes'] as $i => $hole) {
        if ($hole['par'] === 6) $add('info', 'Loch ' . ($i + 1) . ' hat Par 6. Bitte prüfen.');
    }
    $seen = [];
    foreach ($c['tees'] as $t) {
        $name = $title($t);
        $key = mb_strtolower($t['name']) . '|' . $t['gender'];
        if (isset($seen[$key])) $add('warn', "Den Abschlag $name gibt es zweimal. Spieler können dann den falschen wählen.");
        $seen[$key] = true;
        if ($t['par'] !== $parSum) $add('warn', "$name: Par des Abschlags ist {$t['par']}, die Löcher ergeben zusammen $parSum. Die Spielvorgabe rechnet mit {$t['par']}, die Punkte je Loch mit dem Par der Löcher.");
        if ($t['cr'] && $t['slope']) {
            $cr = $n === 9 && $t['cr'] > 50 ? $t['cr'] / 2 : $t['cr'];
            if (abs($cr - $t['par']) > ($n === 9 ? 6 : 12)) $add('warn', "$name: Course Rating " . $h($t['cr']) . " liegt weit vom Par {$t['par']} entfernt. Bitte prüfen.");
        }
        $short = [];
        foreach ($t['lengths'] as $i => $len) {
            $m = $c['unit'] === 'yd' ? $len * 0.9144 : $len;
            [$lo, $hi] = [3 => [50, 280], 4 => [180, 520], 5 => [350, 700], 6 => [450, 800]][$c['holes'][$i]['par']];
            if ($m < $lo || $m > $hi) $short[] = 'Loch ' . ($i + 1) . " ($len {$c['unit']}, Par {$c['holes'][$i]['par']})";
        }
        if ($short) $add('info', "$name: Länge passt nicht zum Par bei " . implode(', ', array_slice($short, 0, 4)) . (count($short) > 4 ? ' und ' . (count($short) - 4) . ' weiteren' : '') . '. Vielleicht ist eine Längen-Zeile verrutscht.');

        // Vorgabentabelle
        $rows = $t['table'];
        if (!$rows) {
            continue;
        }
        usort($rows, fn($a, $b) => $a['from'] <=> $b['from']);
        $formulaOk = $t['cr'] && $t['slope'];
        foreach ($rows as $i => $r) {
            if ($r['from'] > $r['to']) $add('error', "$name: Zeile " . $h($r['from']) . ' bis ' . $h($r['to']) . ' ist verdreht.');
            if (!$i) continue;
            $p = $rows[$i - 1];
            if ($r['from'] <= $p['to'] + 1e-9) $add('error', "$name: Index " . $h($r['from']) . ' bis ' . $h(min($p['to'], $r['to'])) . " steht in zwei Zeilen (Course Handicap {$p['ch']} und {$r['ch']}).");
            elseif ($r['from'] - $p['to'] > 0.1 + 1e-9) $add($formulaOk ? 'warn' : 'error', "$name: Index " . $h($p['to'] + 0.1) . ' bis ' . $h($r['from'] - 0.1) . ' fehlt in der Tabelle' . ($formulaOk ? ', Foremat rechnet dort mit der Formel.' : ' und CR/Slope fehlen. Spieler mit diesem Index können nicht starten.'));
            if ($r['ch'] < $p['ch']) $add('error', "$name: Course Handicap fällt bei Index " . $h($r['from']) . " von {$p['ch']} auf {$r['ch']}. Die Zeile ist wohl falsch gelesen.");
        }
        $top = end($rows)['to'];
        if ($top < 54 - 1e-9) $add($formulaOk ? 'info' : 'error', "$name: Tabelle endet bei Index " . $h($top) . ($formulaOk ? ', darüber rechnet Foremat mit der Formel.' : '. Für höhere Indizes fehlen CR und Slope.'));
        if ($formulaOk) {
            $bad = [];
            foreach ($rows as $r) {
                $a = $formula((float)$r['from'], $t);
                $b = $formula((float)$r['to'], $t);
                if ($a !== (int)$r['ch'] || $b !== (int)$r['ch']) $bad[] = $h($r['from']) . ' bis ' . $h($r['to']) . ": Tabelle {$r['ch']}, Formel " . ($a === $b ? $a : "$a bis $b");
            }
            if (count($bad) > count($rows) / 2) $add('warn', "$name: Die Tabelle passt nicht zu Course Rating " . $h($t['cr']) . ", Slope {$t['slope']} und Par {$t['par']} (" . count($bad) . ' von ' . count($rows) . ' Zeilen weichen ab). Gehört sie zu einem anderen Abschlag?');
            elseif ($bad) $add('warn', "$name: " . count($bad) . (count($bad) === 1 ? ' Zeile weicht' : ' Zeilen weichen') . ' von der Formel aus CR und Slope ab: ' . implode('; ', array_slice($bad, 0, 3)) . (count($bad) > 3 ? ' …' : '') . '. Bitte mit dem Aushang vergleichen.');
        }
    }
    $g = array_column($c['tees'], 'gender');
    if (!in_array(null, $g, true)) {
        if (!in_array('M', $g, true)) $add('info', 'Es gibt keinen Abschlag für Herren.');
        if (!in_array('W', $g, true)) $add('info', 'Es gibt keinen Abschlag für Damen.');
    }

    // Runde einer 3 × 9-Loch-Anlage: mit den anderen Runden vergleichen
    if (isset($c['group'])) {
        $sib = [];
        foreach ($all as $o) if (($o['group'] ?? null) === $c['group'] && $o['id'] !== $c['id']) $sib[$o['combo']] = $o;
        $sib[$c['combo']] = $c;
        $loop = function (array $o, string $L) { $j = strpos($o['combo'], $L); return array_slice($o['holes'], $j * 9, 9); };
        foreach (str_split($c['combo']) as $L) {
            $mine = $loop($c, $L);
            foreach ($sib as $k => $o) {
                if ($k === $c['combo'] || !str_contains($k, $L)) continue;
                $other = $loop($o, $L);
                $lab = strlen($k) === 2 ? "$k[0]+$k[1]" : $k;
                if (array_column($mine, 'par') !== array_column($other, 'par')) $add('warn', "Schleife $L hat hier ein anderes Par als in Runde $lab.");
                // Reihenfolge der Schwierigkeit einer Schleife muss in allen Runden gleich sein
                $rank = function (array $hs) { $s = array_column($hs, 'si'); asort($s); return array_keys($s); };
                if ((strlen($k) === 1 || strlen($c['combo']) === 1) && $rank($mine) !== $rank($other)) $add('warn', "Schleife $L: Die Reihenfolge des Stroke Index passt nicht zu Runde $lab.");
            }
        }
        // Course Rating einer 18-Loch-Runde ist ungefähr die Summe der beiden Schleifen
        if (strlen($c['combo']) === 2 && isset($sib[$c['combo'][0]], $sib[$c['combo'][1]])) {
            foreach ($c['tees'] as $t) {
                $parts = [];
                foreach (str_split($c['combo']) as $L) foreach ($sib[$L]['tees'] as $x) if ($x['name'] === $t['name'] && $x['gender'] === $t['gender']) $parts[] = $x;
                if (count($parts) !== 2 || !$t['cr'] || !$parts[0]['cr'] || !$parts[1]['cr']) continue;
                $sum = $parts[0]['cr'] + $parts[1]['cr'];
                if (abs($sum - $t['cr']) > 0.6) $add('warn', $title($t) . ': Course Rating ' . $h($t['cr']) . ' passt nicht zu den Schleifen (' . $h($parts[0]['cr']) . ' + ' . $h($parts[1]['cr']) . ' = ' . $h($sum) . ').');
            }
        }
    }
    return $out;
}
