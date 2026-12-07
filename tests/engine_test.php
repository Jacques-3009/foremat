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
echo $bad ? "$bad Fehler\n" : "Alle Runden stimmen\n";
exit($bad ? 1 : 0);
