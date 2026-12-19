<?php
/* PDF der Ergebnisse: das Gerät schickt das fertige Druckbild (HTML der Blätter), der Server macht daraus die PDF-Datei mit dompdf.
   Nur wer das Turnier verwalten darf, bekommt ein PDF. Logos werden direkt aus der Datenbank eingebettet, Skripte und Formulare entfernt. */
declare(strict_types=1);
require_once __DIR__ . '/vendor/autoload.php';

function make_pdf(string $id, array $d): never
{
    my_round($id); // prüft die Berechtigung
    $html = is_string($d['html'] ?? null) ? $d['html'] : fail(422, 'Keine Ergebnisse zum Drucken.');
    if ($html === '' || strlen($html) > 3_000_000) fail(422, 'Die Ergebnisse sind leer oder zu groß für ein PDF.');
    $title = mb_substr(trim((string)($d['title'] ?? 'Ergebnisse')), 0, 120) ?: 'Ergebnisse';
    $html = preg_replace('~<(script|button|select|textarea|iframe|object|embed|form)\b.*?</\1>~is', '', $html);
    $html = preg_replace('~<(input|link|meta)\b[^>]*>~i', '', $html);
    $html = preg_replace_callback('~src="api\.php\?p=logo/(\w{16})"~', function ($m) {
        $x = row('SELECT png FROM foremat_logos WHERE logo=?', [$m[1]]);
        return $x ? 'src="data:image/png;base64,' . $x['png'] . '"' : 'src=""';
    }, $html);
    $css = (string)file_get_contents(__DIR__ . '/../static/style.css');
    // dompdf kann die Web-Schriften der Seite (Source Sans 3, Alexandria) nicht laden und würde auf Helvetica ausweichen.
    // Helvetica kennt ⚑ und das Minuszeichen nicht, sie erscheinen als „?“. Deshalb überall DejaVu Sans (enthält beides).
    $css .= ' *{font-family:"DejaVu Sans",sans-serif !important}';
    $doc = '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>' . htmlspecialchars($title, ENT_QUOTES) . '</title><style>' . $css . '</style></head><body>' . $html . '</body></html>';

    $tmp = sys_get_temp_dir();
    $opt = new Dompdf\Options();
    $opt->setIsRemoteEnabled(false); // keine Abrufe aus dem Netz
    $opt->setChroot(__DIR__); // Dateizugriffe nur im lib-Ordner, nicht auf config.php
    $opt->setDefaultFont('DejaVu Sans');
    $opt->setFontDir($tmp); $opt->setFontCache($tmp); $opt->setTempDir($tmp);
    $dompdf = new Dompdf\Dompdf($opt);
    $dompdf->setPaper('A4', 'landscape'); // quer: Scorekarten sind breit, und quer liest sich auch auf dem Handy gut
    $dompdf->loadHtml($doc, 'UTF-8');
    $dompdf->render();
    $pdf = $dompdf->output();
    header('Content-Type: application/pdf');
    header('Content-Disposition: inline; filename="' . preg_replace('/[^\w\- ]/u', '', $title) . '.pdf"');
    header('Cache-Control: no-store');
    echo $pdf;
    exit;
}
