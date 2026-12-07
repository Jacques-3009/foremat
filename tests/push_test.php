<?php
/* Prüft die Verschlüsselung der Push-Nachrichten mit dem Beispiel aus RFC 8291 und die Signatur. Aufruf: php tests/push_test.php */
declare(strict_types=1);
require __DIR__ . '/../web/lib/push.php';
function config(): array { return []; }
function check(bool $ok, string $what): void { if (!$ok) { fwrite(STDERR, "FEHLER: $what\n"); exit(1); } }

$pub = unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
$der = hex2bin('30770201010420') . unb64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') . hex2bin('a00a06082a8648ce3d030107a144034200') . $pub;
$key = openssl_pkey_get_private("-----BEGIN EC PRIVATE KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END EC PRIVATE KEY-----\n");
$got = push_encrypt('When I grow up, I want to be a watermelon', unb64u('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'), unb64u('BTBZMqHH6r4Tts7J_aSIgg'), unb64u('DGv6ra1nlYgDCS1FRnbzlw'), $key);
check(b64u($got) === 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN', 'RFC 8291');

$int = fn($n) => "\x02" . chr(strlen($n = (ord(($n = ltrim($n, "\0"))[0]) > 127 ? "\0" : '') . $n)) . $n;
for ($i = 0; $i < 600; $i++) { // viele, weil kurze Zahlen in der Signatur selten sind
    check(preg_match('/^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=/', push_auth('https://fcm.googleapis.com/x', $key), $m) === 1 && strlen($s = unb64u($m[2])) === 64, 'Aufbau');
    $seq = $int(substr($s, 0, 32)) . $int(substr($s, 32));
    check(openssl_verify($m[1], "\x30" . chr(strlen($seq)) . $seq, ec_public($pub), OPENSSL_ALGO_SHA256) === 1, 'Signatur');
}
check(zone_of('ES', 'Atlantic/Canary')->getName() === 'Europe/Madrid' && zone_of('AT', 'America/New_York')->getName() === 'Europe/Vienna' && zone_of('DE', null)->getOffset(new DateTime()) === zone_of('AT', null)->getOffset(new DateTime()) && zone_of('US', 'America/Denver')->getName() === 'America/Denver', 'Zeitzonen');
foreach (['https://fcm.googleapis.com/fcm/send/a' => 1, 'https://web.push.apple.com/a' => 1, 'https://fcm.googleapis.com.evil.de/a' => 0, 'http://fcm.googleapis.com/a' => 0, 'https://a@evil.de/.push.apple.com/' => 0, 'https://evil.de#.push.apple.com/a' => 0] as $u => $ok) check(preg_match(PUSH_HOSTS, $u) === $ok, $u);
echo "Push-Tests bestanden\n";
