<?php
/* Golf-Logik: Vorgaben nach World Handicap System und Wertung aller Spielformen.
   Plus-Handicaps sind intern negativ (+2,1 -> -2.1). Ein Score von 0 bedeutet "gestrichen". */
declare(strict_types=1);

class Problem extends Exception {}

/* kind: single = jeder für sich, pair = zwei Bälle je Team, oneball = ein Ball je Team, match = Lochspiel */
const FORMATS = [
    'stableford' => ['name' => 'Stableford', 'kind' => 'single', 'allowance' => 95, 'scoring' => 'stableford',
        'info' => 'Punkte pro Loch nach Netto-Ergebnis. Die meisten Punkte gewinnen.'],
    'stroke' => ['name' => 'Zählspiel', 'kind' => 'single', 'allowance' => 95, 'scoring' => 'stroke',
        'info' => 'Alle Schläge zählen. Das niedrigste Ergebnis gewinnt.'],
    'match' => ['name' => 'Lochspiel (Einzel)', 'kind' => 'match', 'allowance' => 100,
        'info' => 'Spieler 1 gegen 2 und 3 gegen 4 im selben Flight, Loch für Loch.'],
    'skins' => ['name' => 'Skins', 'kind' => 'skins', 'allowance' => 100,
        'info' => 'Wer ein Loch allein gewinnt, holt den Skin. Geteilte Löcher wandern weiter.'],
    'fourball' => ['name' => 'Vierball-Bestball', 'kind' => 'pair', 'allowance' => 85, 'scoring' => 'choice', 'team' => [2, 2],
        'info' => 'Zweierteams, jeder spielt seinen Ball. Der bessere Score zählt.'],
    'fourball_match' => ['name' => 'Vierball-Lochspiel', 'kind' => 'match', 'allowance' => 90, 'team' => [2, 2],
        'info' => 'Zwei gegen zwei im selben Flight, der bessere Ball gewinnt das Loch.'],
    'scramble' => ['name' => 'Texas Scramble', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => 'choice', 'team' => [2, 4],
        'info' => 'Alle schlagen, das Team spielt vom besten Ball weiter. 2 bis 4 Spieler.'],
    'foursomes' => ['name' => 'Klassischer Vierer', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => 'choice', 'team' => [2, 2],
        'info' => 'Zweierteams spielen abwechselnd einen Ball.'],
    'greensome' => ['name' => 'Greensome', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => 'choice', 'team' => [2, 2],
        'info' => 'Beide schlagen ab, danach abwechselnd mit dem besseren Ball.'],
    'chapman' => ['name' => 'Chapman-Vierer', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => 'choice', 'team' => [2, 2],
        'info' => 'Beide schlagen ab, tauschen die Bälle, danach geht es mit einem Ball weiter.'],
];
const SCRAMBLE = [2 => [.35, .15], 3 => [.30, .20, .10], 4 => [.25, .20, .15, .10]];

/* Rundung nach WHS: ,5 wird aufgerundet (auch bei Plus-Vorgaben). */
function rnd(float $x): int
{
    return (int)floor(round($x, 6) + 0.5);
}

function fmt_hcp(int|float $v): string
{
    return str_replace('.', ',', $v < 0 ? '+' . -$v : (string)$v);
}

/* [Course Handicap, Quelle]. Die Tabelle aus dem PDF hat Vorrang vor der Formel. */
function course_handicap(float $hi, array $tee, int $nCourse, int $nPlayed): array
{
    $ch = null;
    foreach ($tee['table'] ?? [] as $row) {
        if ($row['from'] - 1e-9 <= $hi && $hi <= $row['to'] + 1e-9) {
            $ch = (float)$row['ch'];
            break;
        }
    }
    $source = $ch === null ? 'Formel' : 'Tabelle';
    if ($ch === null) {
        $cr = $tee['cr'] ?? null;
        if (!$cr || empty($tee['slope'])) {
            throw new Problem('Index ' . fmt_hcp($hi) . " steht nicht in der Vorgabentabelle von {$tee['name']}, und CR/Slope fehlen.");
        }
        if ($nCourse === 9) {
            // 9-Loch-Plätze: Werte über 50 sind 18-Loch-Werte (zwei Runden)
            $cr = $cr > 50 ? $cr / 2 : $cr;
            $hi = floor($hi * 5 + 0.5) / 10; // halber Index, auf 0,1 gerundet
        }
        $ch = $hi * $tee['slope'] / 113 + $cr - $tee['par'];
    }
    return [$nCourse === 18 && $nPlayed === 9 ? $ch / 2 : $ch, $source];
}

/* Verteilt eine Spielvorgabe nach Stroke Index auf die gespielten Löcher. */
function shots_per_hole(int $ph, array $sis): array
{
    $n = count($sis);
    $sorted = $sis;
    sort($sorted);
    $q = intdiv(abs($ph), $n);
    $r = abs($ph) % $n;
    return array_map(function ($si) use ($ph, $sorted, $n, $q, $r) {
        $rank = array_search($si, $sorted, true) + 1;
        return $ph >= 0 ? $q + ($rank <= $r ? 1 : 0) : -($q + ($rank > $n - $r ? 1 : 0));
    }, $sis);
}

function played_holes(array $rd): array
{
    $n = count($rd['course']['holes']);
    if ($n === 18 && $rd['holes'] === 'front') return range(0, 8);
    if ($n === 18 && $rd['holes'] === 'back') return range(9, 17);
    return range(0, $n - 1);
}

/* Zähleinheiten (Spieler oder Teams mit einem Ball) samt Vorgaben. */
function build_units(array $rd): array
{
    $course = $rd['course'];
    $fmt = FORMATS[$rd['format']];
    $played = played_holes($rd);
    $sis = array_map(fn($h) => $course['holes'][$h]['si'], $played);
    $allow = $rd['allowance'] / 100;
    $tees = array_column($course['tees'], null, 'id');
    $units = [];
    foreach ($rd['flights'] as $fi => $fl) {
        $players = [];
        foreach ($fl['players'] as $p) {
            $tee = $tees[$p['tee']];
            [$ch, $source] = course_handicap((float)$p['hi'], $tee, count($course['holes']), count($played));
            $players[] = $p + ['ch' => $ch, 'source' => $source, 'teeName' => $tee['name'], 'lengths' => $tee['lengths'] ?? []];
        }
        if ($fmt['kind'] === 'oneball') {
            $teams = [];
            foreach ($players as $p) $teams[$p['team']][] = $p;
            ksort($teams);
            foreach ($teams as $t => $ps) {
                $chs = array_column($ps, 'ch');
                sort($chs);
                if ($rd['format'] === 'scramble') {
                    $raw = array_sum(array_map(fn($c, $w) => $c * $w, $chs, SCRAMBLE[count($ps)]));
                } elseif ($rd['format'] === 'foursomes') {
                    $raw = array_sum($chs) * .5;
                } else {
                    $raw = $chs[0] * .6 + $chs[1] * .4;
                }
                $units[] = ['id' => "{$fl['id']}-$t", 'name' => implode(' / ', array_column($ps, 'name')), 'flight' => $fi, 'team' => $t,
                    'ph' => rnd($raw * $allow), 'teeName' => $ps[0]['teeName'], 'lengths' => $ps[0]['lengths'], 'source' => $ps[0]['source']];
            }
        } else {
            foreach ($players as $p) {
                $units[] = ['id' => $p['id'], 'name' => $p['name'], 'flight' => $fi, 'team' => $p['team'], 'ph' => rnd($p['ch'] * $allow),
                    'teeName' => $p['teeName'], 'lengths' => $p['lengths'], 'source' => $p['source']];
            }
        }
    }
    $low = [];
    if ($fmt['kind'] === 'match') { // Vorgabe zählt gegenüber dem niedrigsten Spieler der Paarung
        foreach (match_groups($rd, $units) as [$a, $b]) {
            $min = min(array_column([...$a, ...$b], 'ph'));
            foreach ([...$a, ...$b] as $u) $low[$u['id']] = $min;
        }
    }
    foreach ($units as &$u) $u['shots'] = shots_per_hole($u['ph'] - ($low[$u['id']] ?? 0), $sis);
    return $units;
}

/* Liste von Paarungen; jede Seite ist eine Liste von Einheiten. */
function match_groups(array $rd, array $units): array
{
    $out = [];
    foreach (array_keys($rd['flights']) as $fi) {
        $us = array_values(array_filter($units, fn($u) => $u['flight'] === $fi));
        if ($rd['format'] === 'match') {
            for ($i = 0; $i + 1 < count($us); $i += 2) $out[] = [[$us[$i]], [$us[$i + 1]]];
        } else {
            $out[] = [array_values(array_filter($us, fn($u) => $u['team'] === 1)), array_values(array_filter($us, fn($u) => $u['team'] === 2))];
        }
    }
    return $out;
}

function rank_rows(array $rows, bool $high): array
{
    $key = fn($r) => [$r['thru'] === 0 ? 1 : 0, $r['nr'] ? 1 : 0, $high ? -$r['sort'] : $r['sort'], -$r['thru']];
    usort($rows, fn($a, $b) => $key($a) <=> $key($b));
    $pos = 0;
    $last = null;
    foreach ($rows as $i => &$r) {
        if ([$r['nr'], $r['sort']] !== $last) {
            $pos = $i + 1;
            $last = [$r['nr'], $r['sort']];
        }
        $r['pos'] = $r['nr'] || $r['thru'] === 0 ? null : $pos;
    }
    return $rows;
}

function scoring_of(array $rd): string
{
    $s = FORMATS[$rd['format']]['scoring'];
    return $s === 'choice' ? $rd['scoring'] : $s;
}

function ranking(array $rd, array $units, array $scores, bool $net): array
{
    $pair = FORMATS[$rd['format']]['kind'] === 'pair';
    $stb = scoring_of($rd) === 'stableford';
    $groups = [];
    foreach ($units as $u) $groups[$pair ? "{$u['flight']}-{$u['team']}" : 'u' . $u['id']][] = $u;
    $rows = [];
    foreach ($groups as $us) {
        $total = $toPar = $points = $thru = 0;
        $nr = false;
        foreach (played_holes($rd) as $i => $h) {
            $par = $rd['course']['holes'][$h]['par'];
            $valid = [];
            foreach ($us as $u) {
                $s = $scores[$u['id']][$h] ?? null;
                if ($s === null) continue 2; // Loch zählt erst, wenn alle eingetragen sind
                if ($s) $valid[] = $s - ($net ? $u['shots'][$i] : 0);
            }
            $thru++;
            if (!$valid) {
                $nr = true;
                continue;
            }
            $best = min($valid);
            $total += $best;
            $toPar += $best - $par;
            $points += max(0, $par + 2 - $best);
        }
        $rows[] = ['name' => implode(' / ', array_column($us, 'name')), 'flight' => $us[0]['flight'] + 1, 'thru' => $thru,
            'ph' => implode(' / ', array_map(fn($u) => fmt_hcp($u['ph']), $us)), 'total' => $total, 'toPar' => $toPar, 'points' => $points,
            'nr' => $nr && !$stb, 'sort' => $stb ? $points : $toPar];
    }
    return rank_rows($rows, $stb);
}

function matches(array $rd, array $units, array $scores): array
{
    $played = played_holes($rd);
    $n = count($played);
    $out = [];
    foreach (match_groups($rd, $units) as [$a, $b]) {
        $diff = $thru = 0;
        $final = null;
        foreach ($played as $i => $h) {
            $best = [];
            foreach ([$a, $b] as $side) {
                $vals = [];
                foreach ($side as $u) {
                    $s = $scores[$u['id']][$h] ?? null;
                    if ($s === null) continue 3;
                    if ($s) $vals[] = $s - $u['shots'][$i];
                }
                $best[] = $vals ? min($vals) : 99;
            }
            $thru++;
            $diff += $best[1] <=> $best[0];
            $left = $n - $thru;
            if (abs($diff) > $left) {
                $final = abs($diff) . ($left ? "&$left" : ' auf');
                break;
            }
        }
        if ($final === null && $thru === $n) $final = 'geteilt';
        $out[] = ['a' => implode(' / ', array_column($a, 'name')), 'b' => implode(' / ', array_column($b, 'name')), 'thru' => $thru,
            'flight' => $a[0]['flight'] + 1, 'leader' => $diff <=> 0,
            'status' => $final ?? (!$thru ? '–' : (!$diff ? 'gleich' : abs($diff) . ' auf')), 'done' => $final !== null];
    }
    return $out;
}

function skins(array $rd, array $units, array $scores, bool $net): array
{
    $played = played_holes($rd);
    $won = array_fill_keys(array_column($units, 'id'), 0);
    $pot = 0;
    $log = [];
    foreach ($played as $i => $h) {
        $valid = [];
        foreach ($units as $k => $u) {
            $s = $scores[$u['id']][$h] ?? null;
            if ($s === null) break 2; // Übertrag hängt von der Reihenfolge ab: beim ersten offenen Loch ist Schluss
            if ($s) $valid[$k] = $s - ($net ? $u['shots'][$i] : 0);
        }
        $pot++;
        $winners = $valid ? array_keys($valid, min($valid), true) : [];
        if (count($winners) === 1) {
            $u = $units[$winners[0]];
            $won[$u['id']] += $pot;
            $log[] = ['hole' => $h + 1, 'name' => $u['name'], 'skins' => $pot];
            $pot = 0;
        } else {
            $log[] = ['hole' => $h + 1, 'name' => null, 'skins' => $pot];
        }
    }
    $rows = array_map(fn($u) => ['name' => $u['name'], 'flight' => $u['flight'] + 1, 'ph' => fmt_hcp($u['ph']), 'nr' => false,
        'sort' => $won[$u['id']], 'points' => $won[$u['id']],
        'thru' => count(array_filter($played, fn($h) => isset($scores[$u['id']][$h])))], $units);
    return ['rows' => rank_rows($rows, true), 'log' => $log, 'pot' => $pot];
}

function board(array $rd, array $units, array $scores): array
{
    $kind = FORMATS[$rd['format']]['kind'];
    if ($kind === 'match') return ['type' => 'match', 'matches' => matches($rd, $units, $scores)];
    $f = $kind === 'skins' ? 'skins' : 'ranking';
    return ['type' => $kind === 'skins' ? 'skins' : scoring_of($rd), 'netto' => $f($rd, $units, $scores, true), 'brutto' => $f($rd, $units, $scores, false)];
}
