'use strict';
// Liest Scorekarten und Vorgabentabellen aus PDFs mit echtem Text, direkt im Browser.
// Scans und Fotos gehen (falls eingerichtet) über den Server an Claude.
// Das Ergebnis ist immer nur ein Vorschlag, den der Admin vor dem Speichern prüft.
const Importer = (() => {
  const COLORS = { weiß: 'Weiß', weiss: 'Weiß', white: 'Weiß', gelb: 'Gelb', yellow: 'Gelb', blau: 'Blau', blue: 'Blau', rot: 'Rot', red: 'Rot', schwarz: 'Schwarz', black: 'Schwarz', orange: 'Orange', grün: 'Grün', green: 'Grün', gold: 'Gold', silber: 'Silber',
    blanco: 'Weiß', blancas: 'Weiß', amarillo: 'Gelb', amarillas: 'Gelb', azul: 'Blau', azules: 'Blau', rojo: 'Rot', rojas: 'Rot' };
  // Plus-Handicaps stehen je nach Verband als "+2,1" oder (DGV-Tabellen) als "-2,1"; intern sind beide negativ
  const value = s => { s = s.replace(',', '.'); return s[0] === '+' ? -Number(s.slice(1)) : Number(s); };
  const sum = v => v.reduce((a, b) => a + b, 0);
  const colors = ln => (ln.toLowerCase().match(/[a-zäöüßñ]+/g) || []).filter(w => Object.hasOwn(COLORS, w)).map(w => COLORS[w]);

  const isColor = name => Object.values(COLORS).some(c => c.toLowerCase() === name.trim().toLowerCase());

  async function pdfLines(file) {
    const lib = await import(new URL('static/pdf.min.js', document.baseURI));
    lib.GlobalWorkerOptions.workerSrc = new URL('static/pdf.worker.min.js', document.baseURI).href;
    let pdf;
    try { pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise; }
    catch (e) { console.warn(e); throw new Error('Die PDF-Datei ist beschädigt oder geschützt.'); }
    const lines = [];
    for (let p = 1; p <= Math.min(pdf.numPages, 20); p++) {
      const page = await pdf.getPage(p), view = page.getViewport({ scale: 1 });
      const items = (await page.getTextContent()).items.filter(i => i.str?.trim()).map(i => {
        // über die Seitendrehung umrechnen, damit auch quer gespeicherte Karten stimmen
        const [x, y] = view.convertToViewportPoint(i.transform[4], i.transform[5]);
        return { x, y, w: i.width, h: i.height || 8, s: i.str };
      }).sort((a, b) => a.y - b.y);
      let row = [];
      const flush = () => {
        row.sort((a, b) => a.x - b.x);
        let end = null, t = '';
        row.forEach(i => { t += (end !== null && i.x - end > i.h * .12 ? ' ' : '') + i.s; end = i.x + i.w; });
        if (t.trim()) lines.push(t.replace(/[−‒]/g, '-').replace(/\s+/g, ' ').trim());
        row = [];
      };
      items.forEach(i => { if (row.length && i.y - row[0].y > Math.max(2, i.h * .4)) flush(); row.push(i); });
      flush();
    }
    return lines;
  }

  const tee = text => ({
    name: Object.keys(COLORS).filter(k => new RegExp(`(^|[^a-zäöüßñ])${k}(e[rsnm]?)?(?![a-zäöüßñ])`, 'i').test(text)).map(k => COLORS[k])[0] || null,
    gender: /\b(damen|ladies|women|lady|señoras|frauen)\b/i.test(text) ? 'W' : /\b(herren|gentlemen|men|caballeros|männer)\b/i.test(text) ? 'M' : null,
  });
  function ratings(text) {
    const m = text.match(/(?:CR|course rating)\D{0,12}(\d{2}[.,]\d).{0,20}?(?:SR|slope)\D{0,12}(\d{2,3})\b/i) || text.match(/\b([2-8]\d[.,]\d)\s*\/\s*(\d{2,3})\b/);
    return m && +m[2] >= 55 && +m[2] <= 155 ? { cr: value(m[1]), slope: +m[2] } : { cr: null, slope: null };
  }
  const allRatings = text => [...text.matchAll(/(?:CR|course rating)\D{0,12}(\d{2}[.,]\d).{0,20}?(?:SR|slope)\D{0,12}(\d{2,3})\b(?:\W{0,6}par\W{0,4}(\d{2})\b)?/gi)]
    .filter(m => +m[2] >= 55 && +m[2] <= 155).map(m => ({ cr: value(m[1]), slope: +m[2], par: m[3] ? +m[3] : null }));
  const genders = text => [...text.matchAll(/\b(?:(damen|ladies|women|frauen)|(herren|gentlemen|men))\b/gi)].map(m => m[1] ? 'W' : 'M');
  // entfernt Zwischensummen (Out/In/Total) aus einer Zahlenreihe
  function stripSums(v) {
    if (v.length >= 19 && v[9] === sum(v.slice(0, 9)) && ((v.length >= 20 && v[19] === sum(v.slice(10, 19))) || v.at(-1) === sum(v.slice(10, 19)) + v[9])) return [...v.slice(0, 9), ...v.slice(10, 19)];
    if (v.length >= 10 && v.length <= 12 && v[9] === sum(v.slice(0, 9))) return v.slice(0, 9);
    return v.length === 9 || v.length === 18 ? v : null;
  }
  function classify(v) {
    if (v.every((x, i) => x === i + 1) || v.every((x, i) => x === i + 10)) return 'hole';
    if (v.every(x => x >= 3 && x <= 6)) return 'par';
    if (new Set(v).size === v.length && v.every(x => x >= 1 && x <= 18)) return 'si';
    return v.every(x => x >= 40 && x <= 700) ? 'len' : null;
  }

  // kürzeste Zeile am Anfang, die nach einem Clubnamen aussieht
  const clubName = lines => {
    const club = club1(lines), sub = lines.map(ln => ln.match(/18[- ]loch[- ]+([\p{L} -]*?(?:course|platz|kurs))(?!\p{L})/iu)?.[1]).find(Boolean);
    return club && sub ? `${club}, ${sub.toLowerCase().replace(/(^|[ -])\p{L}/gu, c => c.toUpperCase())}` : club;
  };
  const club1 = lines => lines.map(ln => ln.replace(/\s*\(\d+\)$/, '')).filter(ln => /golf ?(club|park|platz|anlage|resort|course)|\bgc\b|country club|golf links/i.test(ln) && !/\d|www|@/.test(ln) && ln.length < 60)
    .sort((a, b) => a.length - b.length)[0] || null;

  function scorecard(lines) {
    let par = [], si = [];
    const tees = [], info = [], vertical = {};
    const addTee = (name, gender, v) => { const t = tees.find(t => t.name === name && t.gender === gender); if (t) t.lengths.push(...v); else tees.push({ name, gender, lengths: [...v] }); };
    for (const ln of lines) {
      const r = ratings(ln), t = tee(ln);
      if (r.cr && t.name) info.push({ ...t, ...r });
      let used = false;
      for (const m of ln.matchAll(/(\D*)\b((?:\d+ ){8,}\d+)(?![\d.,-])/g)) {
        const v = stripSums(m[2].split(' ').map(Number)), kind = v && classify(v), own = tee(m[1]);
        if (kind === 'par' && par.length < 18) par.push(...v);
        else if (kind === 'si' && si.length < 18) si.push(...v);
        else if (kind === 'len') addTee(own.name || t.name || m[1].replace(/\b(damen|herren|ladies|women|gentlemen|men)\b/gi, '').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') || 'Abschlag', own.gender || t.gender, v);
        used ||= !!kind;
      }
      if (used) continue;
      if (/^[\d ]+$/.test(ln)) { // ein Loch je Zeile, auch 1–9 und 10–18 nebeneinander
        const v = ln.split(' ').map(Number), h = v.length / 2;
        (v.length % 2 === 0 && v[h] === v[0] + 9 ? [v.slice(0, h), v.slice(h)] : [v]).forEach(p => { if (p.length >= 3 && p[0] >= 1 && p[0] <= 18) vertical[p[0]] ||= p.slice(1); });
      }
    }
    if (!par.length) {
      const n = Object.keys(vertical).length === 18 ? 18 : 9, rows = Array.from({ length: n }, (_, i) => vertical[i + 1]);
      if (rows.every(r => r && r.length === rows[0].length)) {
        const names = lines.filter(ln => !/\d/.test(ln)).flatMap(colors);
        rows[0].forEach((_, c) => {
          const col = rows.map(r => r[c]), kind = classify(col);
          if (kind === 'par' && !par.length) par = col;
          else if ((kind === 'si' || kind === 'hole') && !si.length) si = col;
          else if (kind === 'len') tees.push({ name: names[tees.length] || `Abschlag ${tees.length + 1}`, gender: null, lengths: col });
        });
      }
    }
    const full = v => v.length === 9 || v.length === 18;
    if (!full(par)) { // ohne Par-Reihe wenigstens das übernehmen, was erkannt wurde
      const n = full(si) ? si.length : tees.find(t => full(t.lengths))?.lengths.length || (info.length ? 18 : 0);
      if (!n) throw new Error('In dieser PDF wurde keine Scorekarte erkannt: Es fehlen Reihen für Par, Stroke Index und Längen.');
      par = Array(n).fill(null);
    }
    const out = [];
    for (const t of [...tees, ...info.filter(i => !tees.some(t => t.name === i.name)).map(i => ({ name: i.name, gender: i.gender, lengths: [] }))]) {
      const found = info.filter(i => i.name === t.name && (!t.gender || t.gender === i.gender));
      for (const i of found.length ? found : [{}]) {
        if (!out.some(o => o.name === t.name && o.gender === (i.gender || t.gender))) out.push({ name: t.name, gender: i.gender || t.gender, cr: i.cr ?? null, slope: i.slope ?? null, par: sum(par) || null, lengths: t.lengths });
      }
    }
    return { name: clubName(lines), country: null, unit: /\byards?\b|\byds\b/i.test(lines.join(' ')) ? 'yd' : 'm',
      holes: par.map((p, i) => ({ par: p, si: si.length === par.length ? si[i] : null })), tees: out };
  }

  // "Index von, Index bis, Course Handicap" mit Strich, "bis" oder nur Leerzeichen dazwischen
  const TRIPLE = /([+-]?\d{1,2}[.,]\d)(?:\s*(?:–|—|bis|to|a)\s*|\s+-\s+|-(?=[+\d])|\s+)([+-]?\d{1,2}[.,]\d)\s*[:=|]?\s*([+-]?\d{1,2})(?![\d.,])/g;
  const byIndex = rows => rows.sort((a, b) => a.hi_from - b.hi_from);
  const follows = (last, h) => Math.round((h.hi_from - last.hi_to) * 10) === 1 && h.ch >= last.ch;
  // Anzahl verschiedener Abschläge im Tabellenkopf; "ROT ROT" mit gleichen Werten ist eine Tabelle in zwei Spalten
  const columns = s => new Set(Array.from({ length: Math.max(s.colors.length, s.ratings.length, 1) }, (_, i) => [s.colors[i], s.genders[i] || s.genders[0], s.ratings[i]?.cr, s.ratings[i]?.slope].join())).size;
  function handicap(lines) {
    const sections = [];
    let cur = null;
    const open = () => sections.push(cur = { colors: [], genders: [], ratings: [], cols: [] });
    for (const ln of lines) {
      const hits = [...ln.matchAll(TRIPLE)].map(m => {
        const a = value(m[1]);
        let b = value(m[2]);
        if (a >= 0 && b < 0) b = -b; // "10,0 -10,9": das Minus ist hier der Strich
        return { hi_from: Math.min(a, b), hi_to: Math.max(a, b), ch: value(m[3]) + 0 };
      });
      if (!hits.length) {
        let r = allRatings(ln);
        if (!r.length && ratings(ln).cr) r = [{ ...ratings(ln), par: null }];
        const c = colors(ln), g = genders(ln);
        if (!c.length && !g.length && !r.length) continue;
        if (!cur || cur.cols.length || (c.length && cur.colors.length) || (r.length && cur.ratings.length)) open();
        if (c.length) cur.colors = c;
        if (g.length) cur.genders = g;
        if (r.length) cur.ratings = r;
        continue;
      }
      if (!cur) open();
      const many = columns(cur) > 1, taken = new Set();
      hits.forEach((h, i) => {
        // Endet eine Spalte früher, rutschen die übrigen nach links: deshalb zählt der Anschluss an die letzte Zeile
        const next = many ? cur.cols.findIndex((c, k) => !taken.has(k) && follows(c.at(-1), h)) : -1, k = next < 0 ? i : next;
        taken.add(k);
        (cur.cols[k] ||= []).push(h);
      });
    }
    const tables = [];
    for (const s of sections) {
      const cols = s.cols.filter(Boolean), all = byIndex(cols.flat()), one = v => (v.length === 1 ? v[0] : null);
      const entry = (i, rows) => ({ name: s.colors[i] || `Abschlag ${i + 1}`, gender: s.genders[i] || one(s.genders), cr: null, slope: null, par: null, ...s.ratings[i], rows });
      if (!all.length) s.ratings.slice(0, columns(s)).forEach((_, i) => tables.push(entry(i, [])));
      else if ((s.colors.length > 1 && columns(s) === 1) || all.every((r, i) => !i || all[i - 1].hi_to < r.hi_from)) tables.push(entry(0, all)); // eine Tabelle in mehreren Spalten
      else cols.forEach((c, i) => tables.push(entry(i, byIndex(c)))); // je Spalte ein Abschlag
    }
    if (!tables.length) throw new Error('In dieser PDF wurde keine Vorgabentabelle erkannt. Bitte trage CR und Slope von Hand ein.');
    return { name: clubName(lines), tables };
  }

  // ---------- Prüfung ----------
  function checkScorecard(d) {
    const notes = [], n = d.holes.length, si = d.holes.map(h => h.si);
    if (n !== 9 && n !== 18) notes.push(`Es wurden ${n} Löcher erkannt. Erwartet sind 9 oder 18.`);
    if (si.includes(null) || new Set(si).size !== n) notes.push('Der Stroke Index ist unvollständig oder doppelt vergeben.');
    if (d.holes.some(h => h.par === null)) notes.push('Bei einigen Löchern fehlt das Par.');
    if (!d.tees.length) notes.push('Es wurden keine Abschläge erkannt.');
    else if (d.tees.some(t => !t.cr || !t.slope)) notes.push('Course Rating oder Slope fehlen bei mindestens einem Abschlag. Lade dazu die Spielvorgaben hoch oder trage sie ein.');
    d.tees.forEach(t => { if (t.lengths.length !== n) t.lengths = []; });
    return notes;
  }
  const formula = (hi, t, n) => { // wie course_handicap() in lib/engine.php
    const cr = n === 9 && t.cr > 50 ? t.cr / 2 : t.cr;
    return Math.floor((n === 9 ? Math.floor(hi * 5 + .5) / 10 : hi) * t.slope / 113 + cr - t.par + .5 + 1e-7);
  };
  // prüft die Tabellen und ordnet sie den Abschlägen des Platzes zu
  function checkHandicap(d, tees, n) {
    const notes = [], plain = v => String(v).replace('.', ',').replace('-', '+');
    for (const t of d.tables) {
      const rows = byIndex(t.rows), gap = rows.findIndex((r, i) => i && (Math.round((r.hi_from - rows[i - 1].hi_to) * 10) !== 1 || r.ch < rows[i - 1].ch));
      if (gap > 0) notes.push(rows[gap].hi_from <= rows[gap - 1].hi_to ? `${t.name}: Index ${plain(rows[gap].hi_from)} steht in der Datei in zwei Zeilen. Foremat nimmt die erste (Course Handicap ${plain(rows[gap - 1].ch)}).`
        : `${t.name}: Zwischen Index ${plain(rows[gap - 1].hi_to)} und ${plain(rows[gap].hi_from)} ist die Tabelle nicht lückenlos.`);
      const best = tees.filter(x => !t.gender || !x.gender || t.gender === x.gender).map(x => ({
        id: x.id, name: x.name, same: x.name.trim().toLowerCase() === t.name.trim().toLowerCase(),
        err: rows.length && x.cr && x.slope ? sum(rows.map(r => Math.abs(formula((r.hi_from + r.hi_to) / 2, x, n) - r.ch))) / rows.length : null,
      })).filter(x => x.same || (x.err !== null && x.err < .3 && !(isColor(x.name) && isColor(t.name)))).sort((a, b) => b.same - a.same || (a.err ?? 9) - (b.err ?? 9))[0];
      // Die Scorekarte nennt statt der Farbe oft nur "Mittlere Herren": gibt es je Geschlecht genau einen, gehören sie zusammen
      const alone = tees.filter(x => t.gender && x.gender === t.gender);
      const only = !best && alone.length === 1 && !isColor(alone[0].name) && d.tables.filter(x => x.gender === t.gender).length === 1 ? alone[0] : null;
      t.match = best?.id ?? only?.id ?? null;
      t.rename = !!only && isColor(t.name);
      // gelesene Tabelle gegen die CR-/Slope-Werte aus derselben Datei prüfen, sonst gegen den Abschlag
      const own = t.cr && t.slope && rows.length ? { cr: t.cr, slope: t.slope, par: t.par || tees.find(x => x.id === best?.id)?.par || 72 } : null;
      const err = own ? sum(rows.map(r => Math.abs(formula((r.hi_from + r.hi_to) / 2, own, n) - r.ch))) / rows.length : best?.err;
      if (err > .1) notes.push(`${t.name}: Die Tabelle passt nicht zu CR, Slope und Par des Abschlags. Bitte prüfen.`);
    }
    return notes;
  }

  // Auswahlfeld "nur Herren" oder "nur Damen": gilt, wenn die Datei selbst nichts anderes sagt
  function withGender(d, gender) {
    if (!gender || !d.tables) return d;
    d.other = d.tables.some(t => t.gender && t.gender !== gender);
    d.tables.forEach(t => { t.gender ||= gender; });
    return d;
  }
  const check = (kind, d, tees, n) => ({ ...d, notes: kind === 'scorecard' ? checkScorecard(d) : checkHandicap(d, tees, n) });

  // ask(file) schickt die Datei an Claude; null, wenn kein Zugang eingerichtet ist
  async function run(kind, file, tees, n, ask, gender) {
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    let local = null, why = null, lines = [];
    if (pdf) {
      try {
        lines = await pdfLines(file);
        if (!lines.length) throw new Error('Diese PDF ist ein Scan oder Bild und enthält keinen lesbaren Text. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
        local = check(kind, withGender((kind === 'scorecard' ? scorecard : handicap)(lines), gender), tees, n);
      } catch (e) { why = e; }
    } else if (!ask) why = new Error('Das ist ein Foto oder Bild. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
    if (local && (!local.notes.length || !ask)) return { ...local, lines };
    if (!ask) throw Object.assign(why, { lines });
    return check(kind, withGender(await ask(file), gender), tees, n);
  }
  return { run };
})();
