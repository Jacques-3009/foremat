<?php // Prüft die Wertung gegen 150 feste Runden über alle Spielformen: php tests/engine_test.php
require __DIR__ . '/../web/lib/engine.php';
$bad = 0;
foreach (json_decode(file_get_contents(__DIR__ . '/cases.json'), true) as $i => $c) {
    $u = build_units($c['rd']);
    $got = array_map(fn($x) => [$x['id'], $x['ph'], $x['shots'], $x['source']], $u);
    if ($got != $c['units'] || board($c['rd'], $u, $c['scores']) != $c['board']) {
        $bad++;
        echo "Abweichung in Runde $i ({$c['rd']['format']})\n";
    }
}

// Von Hand gerechnet: zwei Par-4-Löcher, Platz mit CR = Par und Slope 113 (Course Handicap = Index)
function test_round(string $format, array $his, array $teams, string $scoring = 'stableford', array $genders = []): array
{
    $holes = array_map(fn($i) => ['par' => 4, 'si' => $i], range(1, 18));
    $ps = [];
    foreach ($his as $i => $hi) $ps[] = ['id' => "p$i", 'name' => "P$i", 'hi' => $hi, 'tee' => 't', 'team' => $teams[$i], 'gender' => $genders[$i] ?? 'M'];
    return ['course' => ['holes' => $holes, 'tees' => [['id' => 't', 'name' => 'T', 'cr' => 72, 'slope' => 113, 'par' => 72]]], 'format' => $format, 'scoring' => $scoring,
        'allowance' => 100, 'holes' => 'all', 'flights' => [['id' => 'f', 'players' => $ps]]];
}
function check(string $what, mixed $got, mixed $want): void
{
    global $bad;
    if ($got === $want) return;
    $bad++;
    echo "$what: ", json_encode($got), ' statt ', json_encode($want), "\n";
}
$b = fn($rd, $sc) => board($rd, build_units($rd), $sc);
// Loch 1: bester Ball 3:4 (A), Summe 9:8 (B). Loch 2: bester Ball 4:4, Summe 8:gestrichen (A)
$r = $b(test_round('aggregate', [0, 0, 0, 0], [1, 1, 2, 2]), ['p0' => [3, 4], 'p1' => [6, 4], 'p2' => [4, 4], 'p3' => [4, 0]]);
check('Aggregate', $r['matches'][0]['status'], '2 : 1');
// P3 bekommt gegenüber dem Besten einen Schlag auf Loch 1: 4:4 wird 4:3, Summe 8:7
$r = $b(test_round('aggregate', [5, 5, 5, 6], [1, 1, 2, 2]), ['p0' => [4], 'p1' => [4], 'p2' => [4], 'p3' => [4]]);
check('Aggregate mit Vorgabe', $r['matches'][0]['status'], '0 : 2');
$r = $b(test_round('bestball', [0, 0, 0, 0], [1, 1, 1, 1], 'stroke'), ['p0' => [5], 'p1' => [0], 'p2' => [3], 'p3' => [4]]);
check('Best Ball zu viert', [count($r['netto']), $r['netto'][0]['toPar']], [1, -1]);
$r = $b(test_round('fourball', [0, 0, 0, 0], [1, 1, 2, 2], 'match'), ['p0' => [5], 'p1' => [4], 'p2' => [3], 'p3' => [6]]);
check('Fourball als Lochspiel', [$r['matches'][0]['leader'], $r['matches'][0]['status']], [-1, '1 auf']);
$r = $b(test_round('brutto', [30, 0, 20], [1, 1, 1], 'stroke', ['M', 'W', 'M']), ['p0' => [5], 'p1' => [6], 'p2' => [4]]);
check('Brutto Damen/Herren', array_map(fn($x) => [$x['class'], $x['pos'], $x['name'], $x['toPar']], $r['brutto']), [['W', 1, 'P1', 2], ['M', 1, 'P2', 0], ['M', 2, 'P0', 1]]);
check('Brutto ohne Netto', isset($r['netto']), false);
echo $bad ? "$bad Fehler\n" : "Alle Runden stimmen\n";
exit($bad ? 1 : 0);
