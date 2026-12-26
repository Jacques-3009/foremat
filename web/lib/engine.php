<?php
/* Golf-Logik: Vorgaben nach World Handicap System und Wertung aller Spielformen.
   Plus-Handicaps sind intern negativ (+2,1 -> -2.1). Ein Score von 0 bedeutet "gestrichen". */
declare(strict_types=1);

class Problem extends Exception {}

/* kind: single = jeder für sich, pair = mehrere Bälle je Team (der beste zählt, mit balls auch mehrere), oneball = ein Ball je Team,
         match = Lochspiel, aggregate = zwei Punkte je Loch
   scoring: feste Wertung oder Liste zur Auswahl, team: [min, max] Spieler je Team, sizes: wählbare Teamgröße => Vorgabenanteil
   classes: getrennte Wertung Damen/Herren, gross: nur Brutto, netOnly: nur Netto anzeigen, off: im Menü ausgeblendet
   balls (nur pair): wie viele Bälle je Loch zählen. Zahl = die besten n, 'all' = alle, 'rotate' = 1-2-3 nach Lochnummer (Loch 1, 4, 7 … einer), 'plus' = bester Ball plus alle Bälle
   Teamgröße 3 oder 4: der ganze Flight ist ein Team */
const FORMATS = [
    'both' => ['name' => 'Brutto + Netto', 'kind' => 'single', 'allowance' => 95, 'scoring' => ['mixed', 'stableford', 'stroke'], 'classes' => true,
        'info' => 'Einzelspiel mit zwei Wertungen aus derselben Runde: Brutto ohne Vorgabe und Netto mit Vorgabe.'],
    'brutto' => ['name' => 'Nur Brutto', 'kind' => 'single', 'allowance' => 0, 'scoring' => ['stroke', 'stableford'], 'classes' => true, 'gross' => true,
        'info' => 'Einzelwertung ohne Vorgabe.'],
    'stableford' => ['name' => 'Nur Netto (Stableford)', 'netOnly' => true, 'kind' => 'single', 'allowance' => 95, 'scoring' => 'stableford', 'classes' => true,
        'info' => 'Stableford-Punkte mit Vorgabe.'],
    'aggregate' => ['name' => 'Best Ball Aggregate', 'kind' => 'aggregate', 'off' => true, // aus dem Menü genommen (Verwechslung mit Best Ball + Aggregate), alte Turniere rechnen weiter
         'allowance' => 90, 'team' => [2, 2],
        'info' => 'Zwei gegen zwei im Flight als Lochspiel. Je Loch zählen zwei Vergleiche: der bessere Ball und die niedrigere Summe beider Bälle. Angezeigt wird, wie viel ein Team vorn liegt (1UP, 2UP) oder AS bei Gleichstand.'],
    'bestball' => ['name' => 'Best Ball', 'kind' => 'pair', 'allowance' => 85, 'scoring' => ['stableford', 'stroke', 'holes'], 'team' => [2, 4], 'sizes' => [2 => 85, 3 => 80, 4 => 75],
        'info' => 'Jeder spielt seinen Ball, pro Loch zählt der beste im Team: im 2er-Team, im 3er-Team oder im ganzen 4er-Flight. Alle Teams stehen in einer Rangliste.'],
    'bb2of3' => ['name' => '2 Best Balls of 3', 'kind' => 'pair', 'allowance' => 90, 'scoring' => ['stableford', 'stroke', 'holes'], 'team' => [3, 3], 'sizes' => [3 => 90], 'balls' => 2,
        'info' => 'Drei Spieler bilden ein Team, jeder spielt seinen Ball. Pro Loch werden die zwei besten Ergebnisse addiert (3er-Aggregate, 2 aus 3).'],
    'bb2of4' => ['name' => '2 Best Balls of 4', 'kind' => 'pair', 'allowance' => 85, 'scoring' => ['stableford', 'stroke', 'holes'], 'team' => [4, 4], 'sizes' => [4 => 85], 'balls' => 2,
        'info' => 'Der ganze 4er-Flight ist ein Team, jeder spielt seinen Ball. Pro Loch werden die zwei besten Ergebnisse addiert.'],
    'bb123' => ['name' => '1-2-3 Best Ball (Cha-Cha-Cha)', 'kind' => 'pair', 'allowance' => 85, 'scoring' => ['stableford', 'stroke', 'holes'], 'team' => [3, 4], 'sizes' => [3 => 90, 4 => 85], 'balls' => 'rotate',
        'info' => 'Der Flight ist ein Team, jeder spielt seinen Ball. Die Zahl der gewerteten Bälle wechselt: Loch 1 der beste Ball, Loch 2 die zwei besten, Loch 3 die drei besten, ab Loch 4 wieder von vorn.'],
    'bbsum' => ['name' => 'Aggregate (alle Bälle zählen)', 'kind' => 'pair', 'allowance' => 100, 'scoring' => ['stableford', 'stroke', 'holes'], 'team' => [2, 4], 'sizes' => [2 => 100, 3 => 100, 4 => 100], 'balls' => 'all',
        'info' => 'Jeder spielt seinen Ball, pro Loch werden die Ergebnisse aller Spieler des Teams addiert: im 2er-Team, im 3er-Team oder im ganzen 4er-Flight.'],
    'blindpartner' => ['name' => 'Blind-Partner (Zufalls-Zweierteam)', 'kind' => 'pair', 'allowance' => 95, 'scoring' => ['stableford'], 'team' => [2, 2], 'sizes' => [2 => 95], 'balls' => 'all', 'blind' => true,
        'info' => 'Jeder spielt seine eigene Runde im Einzel-Stableford mit Vorgabe. Bei der Flighteinteilung lost Foremat jedem Teilnehmer geheim einen Partner zu. Gewertet werden die Netto-Stablefordpunkte beider Partner zusammen. Die Teams bleiben bis zum Ende verborgen. Bei Gleichstand entscheidet die bessere Summe der letzten 9, 6, 3 und des letzten Lochs.'],
    'bbplus' => ['name' => 'Best Ball + Aggregate', 'kind' => 'pair', 'allowance' => 90, 'scoring' => ['stableford', 'stroke', 'holes'], 'team' => [2, 4], 'sizes' => [2 => 90, 3 => 90, 4 => 90], 'balls' => 'plus',
        'info' => 'Pro-Am- und Clubformat: Pro Loch zählt der beste Ball des Teams plus die Summe aller Bälle des Teams. So zählen der Beste und das ganze Team.'],
    'fourball' => ['name' => 'Fourball', 'kind' => 'pair', 'allowance' => 85, 'scoring' => ['stableford', 'stroke', 'match', 'holes'], 'matchAllowance' => 90, 'team' => [2, 2],
        'info' => 'Zwei Spieler bilden ein Team, jeder spielt seinen eigenen Ball. Gewertet wird das bessere Ergebnis pro Loch. Als Lochspiel treten die zwei Teams im Flight gegeneinander an.'],
    'greensome' => ['name' => 'Greensome', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => ['stableford', 'stroke'], 'team' => [2, 2],
        'info' => 'Vierer mit Auswahldrive: Beide schlagen ab, das Team wählt den besseren Drive. Von dort wird im Wechsel weitergespielt.'],
    'foursomes' => ['name' => 'Foursome', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => ['stableford', 'stroke'], 'team' => [2, 2],
        'info' => 'Klassischer Vierer: Zwei Spieler schlagen abwechselnd, auch beim Abschlag. Ein Ball, zwei Spieler, viel Vertrauen.'],
    'scramble' => ['name' => 'Scramble', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => ['stableford', 'stroke'], 'team' => [2, 4], 'sizes' => [2 => 100, 4 => 100],
        'info' => 'Texas Scramble im 2er- oder 4er-Team: Alle schlagen ab, der beste Ball wird ausgewählt. Von dort spielen alle weiter, bis der Ball im Loch ist.'],
    // Sonderwertungen über 9 Löcher (Lochauswahl „Front“ oder „Back“ am Tag): nur Brutto Schläge, ohne Vorgabe
    'bestball9' => ['name' => '9-Loch Best Ball', 'kind' => 'pair', 'cat' => 'fun', 'allowance' => 0, 'gross' => true, 'scoring' => 'stroke', 'team' => [2, 4], 'sizes' => [2 => 0, 4 => 0], 'lochspiel' => true,
        'info' => 'Neun Löcher ohne Vorgabe, nur Brutto Schläge, als Lochspiel. Jeder spielt seinen Ball, pro Loch zählt der beste Ball des Teams. Das Team mit dem niedrigeren Ergebnis gewinnt das Loch (1UP, AS, 1DOWN …). Zwei gegen zwei oder ein 4er-Flight gegen einen anderen 4er-Flight.'],
    'scramble9' => ['name' => '9-Loch Scramble', 'kind' => 'oneball', 'cat' => 'fun', 'allowance' => 0, 'gross' => true, 'scoring' => 'stroke', 'team' => [2, 4], 'sizes' => [2 => 0, 4 => 0], 'lochspiel' => true,
        'info' => 'Neun Löcher ohne Vorgabe, nur Brutto Schläge im Scramble, als Lochspiel: Alle schlagen ab, der beste Ball wird gewählt. Das Team mit dem niedrigeren Ergebnis gewinnt das Loch (1UP, AS, 1DOWN …). Zwei gegen zwei oder ein 4er-Flight gegen einen anderen 4er-Flight.'],
    // Kombiniert über 18 Löcher: eine Hälfte Best Ball, die andere Scramble (Reihenfolge am Tag: combo). Nur Brutto Schläge, ohne Vorgabe.
    'combo' => ['name' => 'Best Ball und Scramble (18 Loch)', 'kind' => 'pair', 'cat' => 'fun', 'allowance' => 0, 'gross' => true, 'scoring' => 'stroke', 'team' => [2, 4], 'sizes' => [2 => 0, 3 => 0, 4 => 0], 'combo' => true, 'lochspiel' => true,
        'info' => 'Eine Runde über 18 Löcher ohne Vorgabe, nur Brutto Schläge, als Lochspiel. Eine Hälfte spielt jeder seinen Ball und zählt den besten Ball des Teams, die andere Hälfte wird als Scramble gespielt: ein Ball je Team. Das Team mit dem niedrigeren Ergebnis gewinnt das Loch (1UP, AS, 1DOWN …). Die Reihenfolge stellt der Organisator am Tag ein (Best Ball zuerst oder Scramble zuerst).'],
    // Matchplay Eins gegen Eins ohne WHS-Vorgabe: das Loch gewinnt, wer weniger Schläge braucht. Mit Vorgabe: vereinbarte Schläge auf den schwersten Löchern (flight['give'])
    'matchplay' => ['name' => 'Matchplay', 'kind' => 'match', 'cat' => 'single', 'allowance' => 0, 'gross' => true, 'pairs' => true,
        'info' => 'Eins gegen Eins im Lochspiel, gezählt werden die Schläge. Das Loch gewinnt, wer weniger Schläge braucht, bei gleicher Zahl ist es geteilt. Im Flight spielen der erste gegen den zweiten und der dritte gegen den vierten Spieler.'],
    'matchplay_hcp' => ['name' => 'Matchplay mit Vorgabe', 'kind' => 'match', 'cat' => 'single', 'allowance' => 0, 'gross' => true, 'pairs' => true, 'agreed' => true,
        'info' => 'Eins gegen Eins im Lochspiel mit einer Vorgabe, auf die sich beide Spieler geeinigt haben. Die Schläge gibt es auf den schwersten Löchern nach Stroke Index. Eingetragen wird die Vorgabe vor dem Start in der Live-Eingabe des Flights.'],
    // Sonder- und Spaßformate (kind fun): eigene Wertung in fun_board(), zählen nur für die Tageswertung
    'flag' => ['name' => 'Flaggenwettspiel', 'kind' => 'fun', 'allowance' => 100, 'scoring' => 'stroke',
        'info' => 'Jeder hat so viele Schläge wie das Par der gespielten Löcher plus seine Vorgabe. Wo der letzte Schlag liegt, steckt er sein Fähnchen. Wer am weitesten kommt, gewinnt. Sind nach dem letzten Loch noch Schläge übrig, zählen sie als Vorsprung.'],
    'eclectic' => ['name' => 'Eclectic (Ringer Score)', 'kind' => 'fun', 'allowance' => 0, 'scoring' => 'stableford', 'gross' => true,
        'info' => 'Über mehrere Tage auf demselben Platz zählt je Loch dein bestes Brutto-Ergebnis. Daraus entsteht deine Eclectic-Karte, gewertet nach Brutto-Stableford-Punkten. Bei Gleichstand entscheidet der Countback (letzte 9, 6, 3 Löcher, letztes Loch).'],
    'bbb' => ['name' => 'Bingo Bango Bongo', 'kind' => 'fun', 'allowance' => 0, 'scoring' => 'stableford', 'gross' => true, 'points' => 3,
        'info' => 'Je Loch drei Punkte im Flight: Bingo für den ersten Ball auf dem Grün, Bango für den Ball am nächsten zur Fahne, sobald alle auf dem Grün sind, Bongo für den ersten, der einlocht. Eingetragen werden die Punkte je Spieler (0 bis 3).'],
    'string' => ['name' => 'Bindfadenwettspiel', 'kind' => 'fun', 'allowance' => 100, 'scoring' => ['stroke', 'stableford'], 'string' => true,
        'info' => 'Statt Vorgabeschlägen bekommt jeder ein Stück Schnur: ein Meter je Vorgabeschlag. Damit darf er den Ball näher ans Loch oder aus einem Hindernis ziehen, die Schnur wird um das gezogene Stück gekürzt. Gewertet wird brutto.'],
    'nassau' => ['name' => 'Nassau', 'kind' => 'fun', 'allowance' => 95, 'scoring' => ['stableford', 'stroke'], 'full' => true,
        'info' => 'Eine 18-Loch-Runde mit drei getrennten Netto-Wertungen: Front Nine (Loch 1 bis 9), Back Nine (Loch 10 bis 18) und alle 18 Löcher.'],
    'schlaeger9' => ['name' => '3-Schläger Turnier (9 Loch)', 'kind' => 'single', 'cat' => 'fun', 'allowance' => 95, 'scoring' => ['mixed', 'stableford', 'stroke'], 'classes' => true, 'nine' => true, 'clubs' => 3,
        'info' => 'Über 9 Löcher, Brutto und Netto wie bei Brutto + Netto. Jeder Spieler wählt vor dem Start drei Schläger aus der Liste. Die Wahl hat keinen Einfluss auf die Wertung, sie steht nur im Kader und in der Startliste.'],
    // zurzeit nicht im Menü
    'stroke' => ['name' => 'Zählspiel', 'kind' => 'single', 'allowance' => 95, 'scoring' => 'stroke', 'off' => true, 'info' => ''],
    'match' => ['name' => 'Lochspiel (Einzel)', 'kind' => 'match', 'allowance' => 100, 'pairs' => true, 'off' => true, 'info' => ''],
    'skins' => ['name' => 'Skins', 'kind' => 'skins', 'allowance' => 100, 'off' => true, 'info' => ''],
    'fourball_match' => ['name' => 'Vierball-Lochspiel', 'kind' => 'match', 'allowance' => 90, 'team' => [2, 2], 'off' => true, 'info' => ''],
    'chapman' => ['name' => 'Chapman-Vierer', 'kind' => 'oneball', 'allowance' => 100, 'scoring' => ['stableford', 'stroke'], 'team' => [2, 2], 'off' => true, 'info' => ''],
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
            $hi = $hi / 2; // halber Index, ungerundet wie in den offiziellen 9-Loch-Tabellen (DGV/EGA)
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

/* Art der Wertung; Fourball kann auch als Lochspiel laufen. */
function kind_of(array $rd): string
{
    $f = FORMATS[$rd['format']];
    if (!empty($f['lochspiel'])) return 'match'; // Best Ball/Scramble-Sonderformate sind immer ein Lochspiel
    // Lochpunkte: bei 2er-Teams zwei gegen zwei im Flight (aggregate), ab 3er-Teams Flight gegen Flight (duel)
    if (is_array($f['scoring'] ?? null) && $rd['scoring'] === 'holes') return ($rd['teamSize'] ?? 0) >= 3 ? 'duel' : 'aggregate';
    return is_array($f['scoring'] ?? null) && $rd['scoring'] === 'match' ? 'match' : $f['kind'];
}

function played_holes(array $rd): array
{
    $n = count($rd['course']['holes']);
    if ($n === 18 && !empty(FORMATS[$rd['format']]['nine'])) return ($rd['holes'] ?? '') === 'back' ? range(9, 17) : range(0, 8); // 9-Loch-Formen: 1 bis 9 oder 10 bis 18
    if ($n === 18 && $rd['holes'] === 'front') return range(0, 8);
    if ($n === 18 && $rd['holes'] === 'back') return range(9, 17);
    return range(0, $n - 1);
}

/* Kombinierte Spielform: true, wenn Loch $h (0 bis 17) als Scramble gespielt wird. combo = 'bbFirst' (Loch 1 bis 9 Best Ball) oder 'scrFirst'. */
function combo_scramble(array $rd, int $h): bool
{
    if (empty(FORMATS[$rd['format']]['combo'])) return false;
    return ($rd['combo'] ?? 'bbFirst') === 'bbFirst' ? $h >= 9 : $h < 9;
}

/* Start eines Flights: Tee Time (null = keine) und Tee 1 oder 10. Ohne eigene Angabe am Flight gilt die Startzeit des Tages plus Abstand je Flight.
   Ohne $i: Start des Tages. Die Wahl zwischen Tee 1 und 10 gibt es nur bei 18 gespielten Löchern. Auch in static/tournament.js eintragen. */
function start_of(array $rd, ?int $i = null): array
{
    $f = $i === null ? [] : $rd['flights'][$i];
    $played = played_holes($rd);
    return ['time' => $f['time'] ?? (($rd['time'] ?? '') === '' ? null : add_minutes($rd['time'], (int)$i * ($rd['gap'] ?? 0))),
        'tee' => count($played) === 18 ? $f['start'] ?? $rd['startTee'] ?? 1 : $played[0] + 1];
}

function add_minutes(string $time, int $n): string
{
    $m = ((int)substr($time, 0, 2) * 60 + (int)substr($time, 3) + $n + 1440) % 1440;
    return sprintf('%02d:%02d', intdiv($m, 60), $m % 60);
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
            [$ch, $source] = isset($fmt['gross']) ? [0.0, 'Brutto'] : course_handicap((float)$p['hi'], $tee, count($course['holes']), count($played));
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
                $units[] = ['id' => "{$fl['id']}-$t", 'ids' => array_column($ps, 'id'), 'name' => implode(' / ', array_map(display_name(...), $ps)), 'raw' => implode(' / ', array_column($ps, 'name')), 'flight' => $fi, 'team' => $t, 'key' => name_key($ps[0]),
                    'ph' => rnd($raw * $allow), 'teeName' => $ps[0]['teeName'], 'lengths' => $ps[0]['lengths'], 'source' => $ps[0]['source']];
            }
        } else {
            foreach ($players as $p) {
                $units[] = ['id' => $p['id'], 'ids' => [$p['id']], 'name' => display_name($p), 'raw' => $p['name'], 'key' => name_key($p), 'flight' => $fi, 'team' => $p['team'], 'pair' => $p['pair'] ?? null, 'ph' => rnd($p['ch'] * $allow),
                    'teeName' => $p['teeName'], 'lengths' => $p['lengths'], 'source' => $p['source'], 'gender' => $p['gender'] ?? null];
            }
        }
    }
    $low = [];
    if (in_array(kind_of($rd), ['match', 'aggregate'], true)) { // Vorgabe zählt gegenüber dem niedrigsten Spieler der Paarung
        foreach (match_groups($rd, $units) as [$a, $b]) {
            $min = min(array_column([...$a, ...$b], 'ph'));
            foreach ([...$a, ...$b] as $u) $low[$u['id']] = $min;
        }
    }
    foreach ($units as &$u) $u['shots'] = shots_per_hole($u['ph'] - ($low[$u['id']] ?? 0), $sis);
    unset($u);
    if (isset($fmt['agreed'])) { // vereinbarte Vorgabe je Partie: give[k] = [Seite 0|1, Schläge]
        foreach (match_groups($rd, $units) as $g) {
            $fi = $g[0][0]['flight'];
            $k = intdiv(array_search($g[0][0]['id'], array_column(array_values(array_filter($units, fn($x) => $x['flight'] === $fi)), 'id'), true), 2);
            [$side, $n] = $rd['flights'][$fi]['give'][$k] ?? [0, 0];
            foreach ($units as &$u) if ($u['id'] === $g[$side][0]['id'] && $n) [$u['ph'], $u['shots']] = [$n, shots_per_hole($n, $sis)];
            unset($u);
        }
    }
    return $units;
}

/* Liste von Paarungen; jede Seite ist eine Liste von Einheiten. */
function match_groups(array $rd, array $units): array
{
    $out = [];
    if (!empty(FORMATS[$rd['format']]['lochspiel']) && ($rd['teamSize'] ?? 0) >= 3) { // ab 4er-Teams ist der Flight das Team: jeder Flight gegen jeden anderen
        $fl = [];
        foreach ($units as $u) $fl[$u['flight']][] = $u;
        $fl = array_values($fl);
        foreach ($fl as $i => $x) foreach (array_slice($fl, $i + 1) as $y) $out[] = [$x, $y];
        return $out;
    }
    foreach (array_keys($rd['flights']) as $fi) {
        $us = array_values(array_filter($units, fn($u) => $u['flight'] === $fi));
        if (isset(FORMATS[$rd['format']]['pairs'])) {
            for ($i = 0; $i + 1 < count($us); $i += 2) $out[] = [[$us[$i]], [$us[$i + 1]]];
        } else {
            $out[] = [array_values(array_filter($us, fn($u) => $u['team'] === 1)), array_values(array_filter($us, fn($u) => $u['team'] === 2))];
        }
    }
    return $out;
}

/* Sortierschlüssel "Nachname Vorname". Bei Spielern aus älteren Versionen gilt das letzte Wort als Nachname. */
function name_key(array $p): string
{
    if (empty($p['last'])) [$p['first'], $p['last']] = split_name($p['name']);
    return strtolower(strtr("{$p['last']} {$p['first']}", ['Ä' => 'a', 'ä' => 'a', 'Ö' => 'o', 'ö' => 'o', 'Ü' => 'u', 'ü' => 'u', 'ß' => 'ss', 'É' => 'e', 'é' => 'e', 'è' => 'e', 'á' => 'a', 'à' => 'a', 'ó' => 'o', 'í' => 'i', 'ç' => 'c', 'Ç' => 'c', 'Š' => 's', 'š' => 's', 'Ž' => 'z', 'ž' => 'z', 'ć' => 'c', 'č' => 'c', 'ł' => 'l', 'ñ' => 'n', 'ş' => 's', 'Ş' => 's', 'Ø' => 'o', 'ø' => 'o', 'Å' => 'a', 'å' => 'a']));
}

/* Anzeige überall als "Nachname, Vorname" */
function display_name(array $p): string
{
    if (empty($p['last'])) [$p['first'], $p['last']] = split_name($p['name']);
    return $p['last'] . ((string)$p['first'] === '' ? '' : ", {$p['first']}");
}

/* [Vorname, Nachname] */
function split_name(string $name): array
{
    $i = strrpos($name, ' ');
    return $i === false ? ['', $name] : [substr($name, 0, $i), substr($name, $i + 1)];
}

/* tie: Vergleichswerte fürs Stechen, kleiner ist besser (siehe tie_values). Nur wer alle Löcher gespielt hat, nimmt am Stechen teil. */
function rank_rows(array $rows, bool $high): array
{
    $key = fn($r) => [$r['thru'] === 0 ? 1 : 0, $r['nr'] ? 1 : 0, $high ? -$r['sort'] : $r['sort']];
    usort($rows, fn($a, $b) => $key($a) <=> $key($b) ?: (isset($a['tie'], $b['tie']) ? $a['tie'] <=> $b['tie'] : 0) ?: -$a['thru'] <=> -$b['thru'] ?: ($a['key'] ?? '') <=> ($b['key'] ?? ''));
    $pos = 0;
    $last = null;
    foreach ($rows as $i => &$r) {
        $same = $last && [$r['nr'], $r['sort']] === [$last['nr'], $last['sort']];
        $broken = $same && isset($r['tie'], $last['tie']) && $r['tie'] !== $last['tie'];
        if (!$same || $broken) $pos = $i + 1;
        $r['pos'] = $r['nr'] || $r['thru'] === 0 ? null : $pos;
        if ($broken && $r['pos']) $r['tb'] = $rows[$i - 1]['tb'] = true; // Platz nach Stechen entschieden
        $last = $r;
    }
    return $rows;
}

/* Stechen über die Scorekarte: Summen über 9, 6, 3 und 1 Löcher.
   hard = die schwersten Löcher nach Stroke Index, last = die letzten Löcher der Runde. $values: Ergebnis je gespieltem Loch, kleiner ist besser */
function tie_values(string $mode, array $values, array $sis): array
{
    $order = array_keys($values);
    if ($mode === 'hard') usort($order, fn($a, $b) => $sis[$a] <=> $sis[$b]);
    else $order = array_reverse($order);
    return array_map(fn($n) => array_sum(array_map(fn($i) => $values[$i], array_slice($order, 0, $n))), [9, 6, 3, 1]);
}

/* mixed: Brutto als Zählspiel (reine Schlagzahl), Netto nach Stableford-Punkten */
function scoring_of(array $rd, bool $net = true): string
{
    if ($rd['scoring'] === 'mixed') return $net || !empty($rd['einzel']) ? 'stableford' : 'stroke'; // Einzelmatch: Brutto zählt in Punkten
    $s = FORMATS[$rd['format']]['scoring'];
    return is_array($s) ? $rd['scoring'] : $s;
}

/* $rd['maxScore']: Höchstwert je Loch im Zählspiel. Ein gestrichenes Loch zählt diesen Wert, ein höheres Ergebnis wird darauf begrenzt.
   Für Stableford gilt er nicht: gestrichen = 0 Punkte, sonst zählt das echte Ergebnis. Ausnahme: Blind-Partner, dort wird
   jedes Ergebnis über dem Höchstwert auf den Höchstwert gesetzt, bevor die Stableford-Punkte berechnet werden. */
/* $rd['groups']: Netto-Klassen (Spieler-ID => Schlüssel aus net_groups). $ids: Spieler-IDs für die Gesamtwertung mitliefern */
function ranking(array $rd, array $units, array $scores, bool $net, bool $ids = false): array
{
    $pair = FORMATS[$rd['format']]['kind'] === 'pair';
    $stb = scoring_of($rd, $net) === 'stableford';
    $groups = [];
    $blind = !empty(FORMATS[$rd['format']]['blind']); // Blind-Partner: Teams über alle Flights des Tages
    foreach ($units as $u) $groups[$blind ? 'p' . $u['pair'] : ($pair ? "{$u['flight']}-{$u['team']}" : 'u' . $u['id'])][] = $u;
    $max = $stb && !$blind ? 0 : $rd['maxScore'] ?? 0;
    $rows = [];
    foreach ($groups as $us) {
        $total = $toPar = $points = $thru = 0;
        $nr = false;
        $each = $sis = [];
        foreach (played_holes($rd) as $i => $h) {
            $par = $rd['course']['holes'][$h]['par'];
            $sis[$i] = $rd['course']['holes'][$h]['si'];
            $each[$i] = 0;
            $valid = $capped = [];
            foreach ($us as $u) {
                $s = $scores[$u['id']][$h] ?? null;
                if ($s === null) continue 2; // Loch zählt erst, wenn alle eingetragen sind
                $x = $net ? $u['shots'][$i] : 0;
                if ($s) $valid[] = ($max ? min($s, $max) : $s) - $x;
                elseif ($max && !$stb) $capped[] = $max - $x;
            }
            if ($blind && $stb && count($us) === 3) { // Dreierteam: Durchschnitt der Netto-Stableford-Punkte der drei Spieler
                $pts = 0; $nets = [];
                foreach ($us as $u) {
                    $s = $scores[$u['id']][$h];
                    $x = $net ? $u['shots'][$i] : 0;
                    if ($s) { $v = ($max ? min($s, $max) : $s) - $x; $nets[] = $v; $pts += max(0, $par + 2 - $v); }
                }
                $thru++;
                $pts /= 3;
                $total += array_sum($nets) / 3;
                $points += $pts;
                $each[$i] = -$pts;
                continue;
            }
            $thru++;
            sort($valid);
            sort($capped);
            $pool = [...$valid, ...$capped]; // im Team zählt der Höchstwert nur, wenn zu wenige ohne Streichen gespielt haben
            [$use, $need] = counted_balls($rd, $h, count($us), $pool);
            if (!$use || (!$stb && count($use) < $need)) {
                $nr = true;
                continue;
            }
            $sum = array_sum($use);
            $pts = array_sum(array_map(fn($v) => max(0, $par + 2 - $v), $use));
            $total += $sum;
            $toPar += $sum - count($use) * $par;
            $points += $pts;
            $each[$i] = $stb ? -$pts : $sum - count($use) * $par;
        }
        $tie = !empty($rd['tiebreak']) && $thru === count($each) ? ['tie' => tie_values($rd['tiebreak'], $each, $sis)] : [];
        $secret = $blind && empty($rd['finished']); // Blind-Partner: Teams erst nach der Runde aufdecken
        $rows[] = $tie + ['key' => $us[0]['key']] + ['name' => $secret ? 'Geheimes Team ' . $us[0]['pair'] : implode(' / ', array_column($us, 'name')), 'flight' => $us[0]['flight'] + 1, 'thru' => $thru,
            'ph' => implode(' / ', array_map(fn($u) => fmt_hcp($u['ph']), $us)), 'total' => $total, 'toPar' => $toPar, 'points' => round($points, 1),
            'nr' => $nr && !$stb, 'sort' => $stb ? $points : $toPar]
            + (isset(FORMATS[$rd['format']]['classes'], $us[0]['gender']) ? ['class' => $net && isset($rd['groups'][$us[0]['id']]) ? $rd['groups'][$us[0]['id']] : (!$net && !empty($rd['grossJoint']) ? 'N' : $us[0]['gender'])] : [])
            + (isset($rd['groups']) ? ['nc' => $rd['groups'][$us[0]['ids'][0]] ?? null] : []) // Nettoklasse für die Farbe am Namen
            + (isset($rd['cup']) ? ['cup' => array_values(array_unique(array_filter(array_map(fn($id) => $rd['cup'][(string)$id] ?? null, array_merge(...array_column($us, 'ids'))), fn($t) => $t !== null)))] : [])
            + ($ids ? ['ids' => array_merge(...array_column($us, 'ids'))] : []);
    }
    $rows = rank_classes($rows, $stb);
    if (!$ids) foreach ($rows as &$r) unset($r['tie'], $r['key']); // nur intern nötig
    return $rows;
}

/* Streicher der Gesamtwertung: jeder Spieler streicht sein schlechtestes Tagesergebnis unter den markierten Tagen ($eligible = Tagesnummern).
   Nur ein Tag wird gestrichen, und nur, wenn der Spieler dort ein Ergebnis hat. Zählspiel: der höchste Wert fällt weg, Stableford: der niedrigste.
   Setzt $row['dropped'] auf die Tagesnummer und zieht den Wert aus $row['sort'] ab. $row['days'] ist nach Tagesnummer indiziert. */
function apply_strike(array $rows, array $eligible, bool $stroke): array
{
    if (!$eligible) return $rows;
    foreach ($rows as &$r) {
        $drop = null;
        foreach ($eligible as $n) {
            $v = $r['days'][$n] ?? null;
            if ($v === null) continue;
            if ($drop === null || ($stroke ? $v > $r['days'][$drop] : $v < $r['days'][$drop])) $drop = $n;
        }
        if ($drop !== null) {
            $r['sort'] -= $r['days'][$drop];
            $r['dropped'] = $drop;
        }
    }
    unset($r);
    return $rows;
}

/* Gewertete Bälle eines Lochs aus den sortierten Ergebnissen des Teams (bester zuerst): [gewertete Werte, nötige Anzahl].
   Fehlen Bälle (gestrichen), zählt im Stableford, was da ist; im Zählspiel ist das Loch dann ohne Ergebnis. */
function counted_balls(array $rd, int $h, int $n, array $pool): array
{
    $b = FORMATS[$rd['format']]['balls'] ?? 1;
    if ($b === 'plus') return [$pool ? [$pool[0], ...$pool] : [], $n + 1];
    $k = match (true) {
        $b === 'all' => $n,
        $b === 'rotate' => min($h % 3 + 1, $n),
        default => min((int)$b, $n),
    };
    return [array_slice($pool, 0, $k), $k];
}

function rank_classes(array $rows, bool $high): array
{
    $out = [];
    foreach (['WA', 'WB', 'WC', 'MA', 'MB', 'MC', 'A', 'B', 'C', 'N', 'W', 'M', null] as $c) array_push($out, ...rank_rows(array_values(array_filter($rows, fn($r) => ($r['class'] ?? null) === $c)), $high));
    return $out;
}

function matches(array $rd, array $units, array $scores): array
{
    $played = played_holes($rd);
    $n = count($played);
    $out = [];
    foreach (match_groups($rd, $units) as [$a, $b]) {
        $diff = $thru = 0;
        $final = null;
        $first = array_search(start_of($rd, $a[0]['flight'])['tee'] - 1, $played, true); // gezählt wird in gespielter Reihenfolge
        $counted = []; // Scorekarte: gewertete Löcher mit den Einzelschlägen
        foreach (array_slice($played, $first, null, true) + $played as $i => $h) {
            $best = [];
            $cells = [[], []];
            foreach ([$a, $b] as $si => $side) {
                $vals = [];
                foreach ($side as $u) {
                    $s = $scores[$u['id']][$h] ?? null;
                    if ($s === null) continue 3;
                    $cells[$si][] = ['name' => $u['name'], 'v' => $s];
                    if ($s) $vals[] = $s - $u['shots'][$i];
                }
                $best[] = $vals ? min($vals) : 99;
            }
            $thru++;
            $counted[] = ['h' => $h + 1, 'par' => $rd['course']['holes'][$h]['par'] ?? null, 'mode' => FORMATS[$rd['format']]['kind'] === 'oneball' || combo_scramble($rd, $h) ? 'scr' : null, 'cells' => $cells, 'best' => $best];
            $diff += $best[1] <=> $best[0];
            $left = $n - $thru;
            if (abs($diff) > $left) {
                $final = abs($diff) . ($left ? "&$left" : 'UP');
                break;
            }
        }
        if ($final === null && $thru === $n) $final = 'AS';
        // Stand nach jedem gewerteten Loch für die Scorekarte
        $run = 0;
        foreach ($counted as $k => &$c) {
            $run += $c['best'][1] <=> $c['best'][0];
            $c['diff'] = $run;
            $c['status'] = match_standing($run, $k + 1);
            $c['win'] = $c['best'][1] <=> $c['best'][0]; // 1: Seite a gewinnt das Loch, -1: Seite b, 0: geteilt
            $c['best'] = array_map(fn($x) => $x === 99 ? null : $x, $c['best']);
        }
        unset($c);
        // Vollständige Scorekarte: alle Löcher der Runde (played_holes: 9 oder 18) in Spielreihenfolge ab Start, auch die ungespielten (leer)
        $P = played_holes($rd);
        $N = count($P);
        $t = max(0, (int)array_search(start_of($rd, $a[0]['flight'])['tee'] - 1, $P, true));
        $byHole = [];
        foreach ($counted as $c) $byHole[$c['h'] - 1] = $c;
        $full = [];
        for ($k = 0; $k < $N; $k++) {
            $h = $P[($t + $k) % $N];
            $full[] = $byHole[$h] ?? ['h' => $h + 1, 'par' => $rd['course']['holes'][$h]['par'] ?? null, 'mode' => FORMATS[$rd['format']]['kind'] === 'oneball' || combo_scramble($rd, $h) ? 'scr' : null, 'cells' => [[], []], 'best' => [null, null], 'diff' => null, 'status' => '', 'win' => 0];
        }
        $out[] = ['a' => implode(' / ', array_column($a, 'name')), 'b' => implode(' / ', array_column($b, 'name')), 'thru' => $thru,
            'flight' => $a[0]['flight'] + 1, 'leader' => $diff <=> 0,
            'status' => $final ?? match_standing($diff, $thru), 'done' => $final !== null, 'diff' => $diff,
            'card' => $counted, 'full' => $full,
            'names' => [array_column($a, 'name'), array_column($b, 'name')],
            'ids' => [array_merge(...array_column($a, 'ids')), array_merge(...array_column($b, 'ids'))]]
            + ($b[0]['flight'] !== $a[0]['flight'] ? ['flight2' => $b[0]['flight'] + 1] : []); // Flight gegen Flight
    }
    return $out;
}

/* Lochpunkte (Best Ball Aggregate und Zählweise „Lochpunkte“): Zwei Teams im Flight (ab 3er-Teams jeder Flight gegen jeden anderen), je Loch gewinnt das bessere Team 1 Punkt, bei Gleichstand bekommt jedes ½.
   Best Ball Aggregate vergibt je Loch zwei solche Punkte: bester Ball und Summe beider Bälle. Sonst zählt der Wert der gewerteten Bälle (balls) netto.
   Gezählt wird in gespielter Reihenfolge ab dem Starttee, damit der Stand nach jedem gespielten Loch stimmt. */
function aggregate(array $rd, array $units, array $scores): array
{
    $played = played_holes($rd);
    $both = FORMATS[$rd['format']]['kind'] === 'aggregate';
    $duel = kind_of($rd) === 'duel';
    $groups = [];
    if ($duel) {
        $flights = [];
        foreach ($units as $u) $flights[$u['flight']][] = $u;
        $flights = array_values($flights);
        foreach ($flights as $i => $x) foreach (array_slice($flights, $i + 1) as $y) $groups[] = [$x, $y];
    } else $groups = match_groups($rd, $units);
    $out = [];
    $per = $both ? 2 : 1; // Vergleiche je Loch
    foreach ($groups as $sides) {
        $pts = [0.0, 0.0];
        $thru = 0;
        $decided = false;
        $first = array_search(start_of($rd, $sides[0][0]['flight'])['tee'] - 1, $played, true);
        foreach (array_slice($played, $first ?: 0, null, true) + $played as $i => $h) {
            $vals = [];
            foreach ($sides as $side) {
                $v = [];
                foreach ($side as $u) {
                    $s = $scores[$u['id']][$h] ?? null;
                    if ($s === null) continue 3; // Loch zählt erst, wenn alle Spieler beider Teams eingetragen sind
                    if ($s) $v[] = $s - $u['shots'][$i];
                }
                sort($v);
                if ($both) $vals[] = [$v ? $v[0] : 999, count($v) === count($side) ? array_sum($v) : 999]; // ein gestrichener Ball verliert die Summe
                else {
                    [$use, $need] = counted_balls($rd, $h, count($side), $v);
                    $vals[] = [count($use) < $need ? 999 : array_sum($use)];
                }
            }
            $thru++;
            foreach (array_keys($vals[0]) as $k) {
                [$x, $y] = [$vals[0][$k], $vals[1][$k]];
                if ($x === $y) {
                    $pts[0] += .5;
                    $pts[1] += .5;
                } else $pts[$x < $y ? 0 : 1]++;
            }
            if (abs($pts[0] - $pts[1]) > $per * (count($played) - $thru)) { // der Rückstand ist nicht mehr aufzuholen
                $decided = true;
                break;
            }
        }
        [$a, $b] = $sides;
        $diff = (int)round($pts[0] - $pts[1]);
        $left = count($played) - $thru;
        $done = $decided || !$left;
        $out[] = ['a' => implode(' / ', array_column($a, 'name')), 'b' => implode(' / ', array_column($b, 'name')), 'thru' => $thru, 'flight' => $a[0]['flight'] + 1,
            'ids' => [array_merge(...array_column($a, 'ids')), array_merge(...array_column($b, 'ids'))], 'points' => $pts,
            'leader' => $diff <=> 0, 'diff' => $diff, 'status' => $done && $left && $diff ? abs($diff) . "&$left" : match_standing($diff, $thru), 'done' => $done]
            + ($duel ? ['flight2' => $b[0]['flight'] + 1] : []);
    }
    return $out;
}

/* Stand eines Lochspiels aus Sicht der führenden Seite: 1UP, 2UP … oder AS (all square) */
function match_standing(int $diff, int $thru): string
{
    return !$thru ? '–' : ($diff ? abs($diff) . 'UP' : 'AS');
}

/* Ergebnis einer Partie für Seite 0 oder 1: [Matchpunkt (Sieg 1, geteilt ½, sonst 0; null vor dem ersten Loch), Löcher vorn, Anzeige] */
function side_result(array $m, int $s): array
{
    $lead = $s ? -$m['leader'] : $m['leader'];
    return [$m['thru'] ? ($lead > 0 ? 1.0 : ($lead ? 0.0 : 0.5)) : null, $s ? -$m['diff'] : $m['diff'], ['status' => $m['status'], 'lead' => $lead, 'done' => $m['done']]];
}

/* Rangliste aller Teams über alle Flights: zuerst die Matchpunkte, dann die Löcher vorn */
function hole_table(array $matches): array
{
    $rows = [];
    foreach ($matches as $m) {
        foreach ([0, 1] as $s) {
            $k = implode(',', $m['ids'][$s]); // Flight gegen Flight: ein Flight hat mehrere Gegner
            $rows[$k] ??= ['name' => $s ? $m['b'] : $m['a'], 'ids' => $m['ids'][$s], 'flight' => $s ? $m['flight2'] ?? $m['flight'] : $m['flight'], 'thru' => 0, 'points' => 0.0, 'up' => 0, 'matches' => [],
                'against' => isset($m['flight2']) ? null : ($s ? $m['a'] : $m['b'])];
            [$mp, $up, $res] = side_result($m, $s);
            $rows[$k]['thru'] = max($rows[$k]['thru'], $m['thru']);
            $rows[$k]['points'] += $mp ?? 0;
            $rows[$k]['up'] += $up;
            $rows[$k]['matches'][] = $res + ['flight' => $s ? $m['flight'] : $m['flight2'] ?? $m['flight']];
        }
    }
    $rows = array_values($rows);
    usort($rows, fn($x, $y) => [!$x['thru'], -$x['points'], -$x['up'], $x['flight']] <=> [!$y['thru'], -$y['points'], -$y['up'], $y['flight']]);
    foreach ($rows as $k => &$r) {
        $same = $k && [$rows[$k - 1]['points'], $rows[$k - 1]['up']] === [$r['points'], $r['up']] && $rows[$k - 1]['pos'];
        $r['pos'] = !$r['thru'] ? null : ($same ? $rows[$k - 1]['pos'] : $k + 1);
    }
    unset($r);
    return $rows;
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

/* Name, Flight und Kennzeichen (Nettoklasse, Team) wie in ranking() */
function fun_row(array $rd, array $u, array $r, bool $ids): array
{
    return $r + ['name' => $u['name'], 'flight' => $u['flight'] + 1, 'ph' => fmt_hcp($u['ph']), 'nr' => false, 'total' => 0, 'toPar' => 0, 'points' => $r['sort']]
        + (isset($rd['groups']) ? ['nc' => $rd['groups'][$u['ids'][0]] ?? null] : [])
        + (isset($rd['cup']) ? ['cup' => array_values(array_filter([$rd['cup'][(string)$u['ids'][0]] ?? null], fn($t) => $t !== null))] : [])
        + ($ids ? ['ids' => $u['ids']] : []);
}

/* Löcher in gespielter Reihenfolge des Flights (Start an Tee 10: zuerst 10 bis 18) */
function play_order(array $rd, int $fi): array
{
    $played = played_holes($rd);
    $k = max(0, (int)array_search(start_of($rd, $fi)['tee'] - 1, $played, true));
    return [...array_slice($played, $k), ...array_slice($played, 0, $k)];
}

/* Flaggenwettspiel: Budget = Par der gespielten Löcher + Spielvorgabe. sort: 2 je fertig gespieltem Loch, +1 wenn die Fahne auf dem nächsten Loch steht;
   alle Löcher geschafft: 2n + übrige Schläge. Gestrichenes Loch: Fahne steht auf diesem Loch. */
function flag_rows(array $rd, array $units, array $scores, bool $ids = false): array
{
    $n = count(played_holes($rd));
    $rows = [];
    foreach ($units as $u) {
        $budget = $u['ph'] + array_sum(array_map(fn($h) => $rd['course']['holes'][$h]['par'], played_holes($rd)));
        $used = $done = $thru = 0;
        $flag = $holed = null;
        foreach (play_order($rd, $u['flight']) as $h) {
            $s = $scores[$u['id']][$h] ?? null;
            if ($s === null) break;
            $thru++;
            if ($s === 0 || $used + $s > $budget) {
                $flag = $h;
                break;
            }
            $used += $s;
            $done++;
            if ($used === $budget && $done < $n) {
                $holed = $h;
                break;
            }
        }
        $left = $budget - $used;
        if ($flag !== null) [$sort, $show, $thru] = [2 * $done + 1, 'Loch ' . ($flag + 1), $n];
        elseif ($holed !== null) [$sort, $show, $thru] = [2 * $done, 'im Loch ' . ($holed + 1), $n];
        elseif ($done === $n) [$sort, $show] = [2 * $n + $left, $left ? "alle + $left" : 'im letzten Loch'];
        else [$sort, $show] = [2 * $done, $thru ? "noch $left Schläge" : '–'];
        $rows[] = fun_row($rd, $u, ['sort' => $sort, 'show' => $show, 'thru' => $thru, 'total' => $used, 'budget' => $budget], $ids);
    }
    return rank_rows($rows, true);
}

/* Bingo Bango Bongo: eingetragen werden die Punkte je Loch (0 bis 3) */
function bbb_rows(array $rd, array $units, array $scores, bool $ids = false): array
{
    $rows = [];
    foreach ($units as $u) {
        $got = array_filter(array_map(fn($h) => $scores[$u['id']][$h] ?? null, played_holes($rd)), fn($v) => $v !== null);
        $rows[] = fun_row($rd, $u, ['sort' => array_sum($got), 'show' => (string)array_sum($got), 'thru' => count($got)], $ids);
    }
    return rank_rows($rows, true);
}

/* Nassau: Front Nine und Back Nine als eigene Ranglisten (Schläge je Loch aus der 18-Loch-Vorgabe) */
function nassau_parts(array $rd, array $units, array $scores): array
{
    $out = [];
    foreach (['front' => ['Front Nine', 'Loch 1 bis 9', 0], 'back' => ['Back Nine', 'Loch 10 bis 18', 9]] as $k => [$title, $sub, $from]) {
        $us = array_map(fn($u) => ['shots' => array_slice($u['shots'], $from, 9)] + $u, $units);
        $out[] = ['title' => "$title ($sub)", 'rows' => ranking(['holes' => $k] + $rd, $us, $scores, true)];
    }
    return $out;
}

/* Eclectic nach der Systematik des Winter Königs: je Loch zählt das beste Brutto-Ergebnis (wenigste Schläge) aus allen begonnenen
   Eclectic-Tagen auf demselben Platz; gestrichene Löcher zählen nicht. Gewertet werden die Brutto-Stableford-Punkte der Eclectic-Karte
   (Albatros und besser 5, Eagle 4, Birdie 3, Par 2, Bogey 1). Gleichstand: Countback über die letzten 9, 6, 3 Löcher und das letzte Loch. */
function ecl_pts(?int $s, int $par): int
{
    return $s ? min(5, max(0, 2 + $par - $s)) : 0;
}

function eclectic(array $days, callable $scoresOf): ?array
{
    $list = array_values(array_filter($days, fn($d) => $d['rd']['format'] === 'eclectic' && $d['rd']['started']));
    if (!$list) return null;
    $cid = $list[0]['rd']['course']['id'];
    $list = array_values(array_filter($list, fn($d) => $d['rd']['course']['id'] === $cid));
    $holes = $list[0]['rd']['course']['holes'];
    $n = count($holes);
    $par = array_column($holes, 'par');
    $nr = array_flip(array_column($days, 'id')); // Tag-Nummer im Turnier
    $people = $cards = [];
    foreach ($list as $d) {
        $scores = $scoresOf($d['id']);
        foreach ($d['rd']['flights'] as $f) foreach ($f['players'] as $p) {
            $id = (string)$p['id'];
            $people[$id] ??= $p;
            $card = array_fill(0, $n, null);
            foreach (played_holes($d['rd']) as $h) if (($v = $scores[$p['id']][$h] ?? null) > 0) $card[$h] = $v;
            if (array_filter($card)) $cards[$id][] = ['nr' => $nr[$d['id']] + 1, 'date' => $d['rd']['date'], 'card' => $card];
        }
    }
    $stats = function (array $a) use ($par, $n) {
        $o = ['out' => 0, 'in' => 0, 'pts' => 0, 'toPar' => 0, 'n' => 0];
        foreach ($a as $i => $s) if ($s) {
            $o[$n === 18 && $i >= 9 ? 'in' : 'out'] += $s;
            $o['pts'] += ecl_pts($s, $par[$i]);
            $o['toPar'] += $s - $par[$i];
            $o['n']++;
        }
        return $o + ['tot' => $o['out'] + $o['in']];
    };
    $back = array_values(array_filter([[9, 'letzte neun'], [6, 'letzte sechs'], [3, 'letzte drei'], [1, 'letztes Loch']], fn($c) => $c[0] < $n));
    $cb = fn(array $a, int $k) => array_sum(array_map(fn($i) => ecl_pts($a[$i], $par[$i]), range($n - $k, $n - 1)));
    $rows = $none = [];
    $all = array_fill(0, $n, null);
    foreach ($people as $id => $p) {
        if (!isset($cards[$id])) {
            $none[] = display_name($p);
            continue;
        }
        $best = array_fill(0, $n, null);
        foreach ($cards[$id] as $c) foreach ($c['card'] as $i => $s) if ($s && (!$best[$i] || $s < $best[$i])) $best[$i] = $s;
        foreach ($best as $i => $s) if ($s && (!$all[$i] || $s < $all[$i])) $all[$i] = $s;
        $used = array_fill(0, $n, false); // je Loch das erste Ergebnis, das in die Karte zählt (gold)
        $rounds = array_map(function ($c) use ($best, &$used, $stats) {
            $mark = [];
            foreach ($c['card'] as $i => $s) $mark[$i] = $s && $s === $best[$i] && !$used[$i] && ($used[$i] = true);
            return $c + ['used' => $mark, 'pts' => $stats($c['card'])['pts']];
        }, $cards[$id]);
        $rows[] = ['name' => display_name($p), 'key' => name_key($p), 'card' => $best, 'rounds' => count($rounds), 'days' => $rounds] + $stats($best)
            + ['cb' => array_map(fn($c) => $cb($best, $c[0]), $back)];
    }
    usort($rows, fn($a, $b) => $b['pts'] <=> $a['pts'] ?: array_map(fn($x) => -$x, $a['cb']) <=> array_map(fn($x) => -$x, $b['cb']) ?: $a['key'] <=> $b['key']);
    $ties = [];
    foreach ($rows as $k => &$r) {
        $p = $k ? $rows[$k - 1] : null;
        $r['pos'] = $p && $p['pts'] === $r['pts'] && $p['cb'] === $r['cb'] ? $p['pos'] : $k + 1;
        if ($p && $p['pts'] === $r['pts']) {
            $at = array_key_first(array_filter(array_keys($back), fn($i) => $p['cb'][$i] !== $r['cb'][$i]));
            $ties[] = $at === null ? "{$p['name']} und {$r['name']} (je {$r['pts']} Punkte): auch nach Countback gleichauf, geteilter Platz {$r['pos']}"
                : "{$p['name']} vor {$r['name']} (je {$r['pts']} Punkte): {$back[$at][1]} {$p['cb'][$at]} gegen {$r['cb'][$at]} Punkte";
        }
    }
    unset($r);
    foreach ($rows as &$r) unset($r['cb'], $r['key']);
    return ['title' => 'Eclectic Brutto', 'sub' => 'Je Loch zählt das beste Brutto-Ergebnis aus ' . count($list) . ' von ' . count(array_filter($days, fn($d) => $d['rd']['format'] === 'eclectic')) . ' Eclectic-Tagen.',
        'par' => $par, 'nine' => $n === 18, 'all' => ['card' => $all] + $stats($all), 'rows' => $rows, 'ties' => $ties, 'none' => $none,
        'rule' => 'Rangfolge nach Brutto-Stableford-Punkten der Eclectic-Karte (Albatros 5, Eagle 4, Birdie 3, Par 2, Bogey 1). Bei Gleichstand entscheiden die Punkte der ' . implode(', ', array_column($back, 1)) . '.'];
}

function fun_board(array $rd, array $units, array $scores): array
{
    return match ($rd['format']) {
        'flag' => ['type' => 'flag', 'label' => 'Fahne', 'netto' => flag_rows($rd, $units, $scores), 'note' => 'Stehen Fahnen am selben Loch, entscheidet auf dem Platz, wer weiter gekommen ist.'],
        'bbb' => ['type' => 'bbb', 'label' => 'Punkte', 'brutto' => bbb_rows($rd, $units, $scores)],
        'string' => ['type' => scoring_of($rd), 'brutto' => ranking($rd, $units, $scores, false), 'note' => 'Schnur: ein Meter je Vorgabeschlag (Vorgabe steht unter dem Namen).'],
        'nassau' => ['type' => scoring_of($rd), 'title' => 'Gesamt (alle 18 Löcher)', 'netto' => ranking($rd, $units, $scores, true), 'parts' => nassau_parts($rd, $units, $scores)],
        default => ['type' => 'stableford', 'brutto' => ranking($rd, $units, $scores, false), 'note' => 'Tageswertung in Brutto-Stableford. Die Eclectic-Karte über alle Tage steht in der Gesamtwertung.'], // eclectic
    };
}

/* Einzelmatch: Putts, Bunkerschläge und Strafschläge je Spieler, nur eingetragene Werte */
function stat_rows(array $units, array $stats): array
{
    return array_map(function ($u) use ($stats) {
        $t = ['putts' => 0, 'bunker' => 0, 'pen' => 0, 'holes' => 0];
        foreach ($stats[$u['id']] ?? [] as $s) {
            $t['holes']++;
            foreach (['putts', 'bunker', 'pen'] as $k) $t[$k] += $s[$k] ?? 0;
        }
        return ['name' => $u['name'], 'flight' => $u['flight'] + 1] + $t;
    }, $units);
}

function board(array $rd, array $units, array $scores, array $stats = []): array
{
    $kind = kind_of($rd);
    if ($kind === 'fun') return fun_board($rd, $units, $scores);
    if ($kind === 'aggregate' || $kind === 'duel') return ['type' => 'match', 'holes' => $kind === 'duel' ? 'duel' : (FORMATS[$rd['format']]['kind'] === 'aggregate' ? 2 : 1), 'matches' => $m = aggregate($rd, $units, $scores), 'teams' => hole_table($m)];
    if ($kind === 'match' && !empty(FORMATS[$rd['format']]['lochspiel'])) {
        $m = matches($rd, $units, $scores);
        return ['type' => 'match', 'holes' => ($rd['teamSize'] ?? 0) >= 3 ? 'duel' : 1, 'matches' => $m, 'teams' => hole_table($m)];
    }
    if ($kind === 'match') return ['type' => 'match', 'matches' => matches($rd, $units, $scores), 'cards' => in_array($rd['format'], ['matchplay', 'matchplay_hcp'], true)]; // Matchplay: Scorekarten auch ohne Teams
    if (isset(FORMATS[$rd['format']]['gross'])) return ['type' => scoring_of($rd), 'brutto' => ranking($rd, $units, $scores, false)];
    $f = $kind === 'skins' ? 'skins' : 'ranking';
    return ['type' => $kind === 'skins' ? 'skins' : scoring_of($rd), 'netto' => $f($rd, $units, $scores, true), 'brutto' => $f($rd, $units, $scores, false)]
        + ($rd['scoring'] === 'mixed' ? ['grossType' => scoring_of($rd, false)] : [])
        + (!empty($rd['einzel']) ? ['stats' => stat_rows($units, $stats)] : []);
}
