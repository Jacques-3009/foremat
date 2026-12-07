<?php
/* Gemeldete Inhalte (Logos, Profilbilder, Namen): Jeder kann melden, der Admin prüft. */
declare(strict_types=1);

const REASONS = ['bild' => 'Anstößiges oder verbotenes Bild', 'recht' => 'Verletzt Rechte (Urheberrecht, eigenes Bild, Marke)', 'name' => 'Beleidigender Name oder Text', 'daten' => 'Meine Daten stehen hier ohne meine Zustimmung', 'sonst' => 'Etwas anderes'];

/* Turnier zu einem Einladungs-, Flight- oder Zuschauer-Code */
function report_round(string $code): array
{
    $id = row('SELECT id FROM foremat_rounds WHERE invite=?', [$code])['id'] ?? resolve($code)[0];
    return get_round(root_id(get_round($id)));
}

function add_report(string $code, array $d): never
{
    $r = report_round($code);
    $why = choice($d['reason'] ?? null, array_keys(REASONS), 'Grund');
    $text = mb_substr(trim(preg_replace('/[^\P{C}\n]+/u', '', is_string($d['text'] ?? null) ? $d['text'] : '') ?? ''), 0, 1000);
    $mail = trim((string)(is_string($d['email'] ?? null) ? $d['email'] : '')) === '' ? null : email($d['email']);
    throttle('report-ip:' . ip(), 5, 3600);
    throttle("report:{$r['id']}", 20, 3600);
    run('INSERT INTO foremat_reports(id,round_id,reason,message,email,created) VALUES(?,?,?,?,?,?)', [code(12), $r['id'], $why, $text, $mail, time()]);
    if (mail_on()) send_mail(config()['admin_mail'] ?? 'anfrage@foremat.de', 'Foremat: Inhalt gemeldet', "Turnier: {$r['rd']['name']}\nGrund: " . REASONS[$why] . "\nNachricht: " . ($text ?: '-') . "\nAntwort an: " . ($mail ?? '-') . "\n\nPrüfen: " . app_link('admin') . "\n");
    out(['ok' => true]);
}

function report_list(): array
{
    return array_map(function ($x) {
        $r = get_round($x['round_id']);
        return ['reason' => REASONS[$x['reason']], 'name' => $r['rd']['name'], 'logo' => $r['rd']['logo'] ?? null, 'photo' => photo_of($r['owner']), 'organizer' => $r['owner'] ? row('SELECT name FROM foremat_users WHERE id=?', [$r['owner']])['name'] ?? null : 'Admin'] + $x;
    }, rows('SELECT p.* FROM foremat_reports p JOIN foremat_rounds r ON r.id=p.round_id ORDER BY p.created'));
}

/* logo oder photo: Bild entfernen, done: Meldung erledigt und gelöscht */
function handle_report(string $id, string $what): never
{
    $x = row('SELECT round_id FROM foremat_reports WHERE id=?', [$id]) ?? fail(404, 'Diese Meldung ist schon erledigt.');
    $owner = get_round($x['round_id'])['owner'];
    if ($what === 'logo') save_logo($x['round_id'], ['png' => null]);
    if ($what === 'photo' && $owner) {
        run('DELETE FROM foremat_logos WHERE round_id=?', ["user-$owner"]);
        run('UPDATE foremat_rounds SET version=version+1 WHERE owner=?', [$owner]);
    }
    if ($what === 'done') run('DELETE FROM foremat_reports WHERE id=?', [$id]);
    out(['ok' => true]);
}
