<?php
/* Eingaben prüfen und Antworten senden */
declare(strict_types=1);

const FIELD = 'Bitte prüfe: ';

function out(mixed $data): never
{
    echo json_encode($data, JSON_THROW_ON_ERROR);
    if ((int)http_response_code() < 400) after_response();
    exit;
}

function fail(int $status, string $msg): never
{
    throw new Problem($msg, $status);
}

function code(int $n): string
{
    $abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $s = '';
    while (strlen($s) < $n) $s .= $abc[random_int(0, 31)];
    return $s;
}

// ---------- Eingaben prüfen ----------

function body(): array
{
    $d = json_decode(file_get_contents('php://input') ?: '', true);
    return is_array($d) ? $d : fail(422, 'Ungültige Anfrage.');
}

function number(mixed $v, float $min, float $max, string $what, bool $int = true): int|float
{
    if ((!is_int($v) && !is_float($v)) || $v < $min || $v > $max || ($int && floor($v) != $v)) fail(422, FIELD . $what);
    return $int ? (int)$v : (float)$v;
}

function text(mixed $v, int $max, string $what): string
{
    if (!is_string($v) || trim($v) === '' || strlen($v) > $max * 4 || !preg_match('/^[^\x00-\x1f\x7f]*$/Du', $v)) fail(422, FIELD . $what);
    return trim($v);
}

function choice(mixed $v, array $allowed, string $what): mixed
{
    return in_array($v, $allowed, true) ? $v : fail(422, FIELD . $what);
}

function items(mixed $v, int $min, int $max, string $what): array
{
    if (!is_array($v) || !array_is_list($v) || count($v) < $min || count($v) > $max || array_filter($v, fn($x) => !is_array($x))) fail(422, FIELD . $what);
    return $v;
}

function ident(mixed $v): ?string
{
    return is_string($v) && preg_match('/^[A-Za-z0-9]{1,20}$/', $v) ? $v : null;
}
