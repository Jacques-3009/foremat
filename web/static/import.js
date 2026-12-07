'use strict';
// Liest Scorekarten und Vorgabentabellen aus PDFs mit echtem Text, direkt im Browser.
// Scans und Fotos gehen (falls eingerichtet) über den Server an Claude.
// Das Ergebnis ist immer nur ein Vorschlag, den der Admin vor dem Speichern prüft.
const Importer = (() => {
  const COLORS = { weiß: 'Weiß', weiss: 'Weiß', white: 'Weiß', gelb: 'Gelb', yellow: 'Gelb', blau: 'Blau', blue: 'Blau', rot: 'Rot', red: 'Rot', schwarz: 'Schwarz', black: 'Schwarz', orange: 'Orange', grün: 'Grün', green: 'Grün', gold: 'Gold', silber: 'Silber',
    blanco: 'Weiß', blancas: 'Weiß', amarillo: 'Gelb', amarillas: 'Gelb', azul: 'Blau', azules: 'Blau', rojo: 'Rot', rojas: 'Rot' };
  const value = s => { s = s.replace(',', '.'); return s[0] === '+' ? -Number(s.slice(1)) : Number(s); };
  const sum = v => v.reduce((a, b) => a + b, 0);
  const colors = ln => (ln.toLowerCase().match(/[a-zäöüßñ]+/g) || []).filter(w => Object.hasOwn(COLORS, w)).map(w => COLORS[w]);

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
        if (t.trim()) lines.push(t.replace(/\s+/g, ' ').trim());
        row = [];
      };
      items.forEach(i => { if (row.length && i.y - row[0].y > Math.max(2, i.h * .4)) flush(); row.push(i); });
      flush();
    }
    return lines;
  }

  const tee = text => ({
    name: Object.keys(COLORS).filter(k => new RegExp(`(^|[^a-zäöüßñ])${k}`, 'i').test(text)).map(k => COLORS[k])[0] || null,
    gender: /\b(damen|ladies|women|lady|señoras|frauen)\b/i.test(text) ? 'W' : /\b(herren|gentlemen|men|caballeros|männer)\b/i.test(text) ? 'M' : null,
  });
  function ratings(text) {
    const m = text.match(/(?:CR|course rating)\D{0,12}(\d{2}[.,]\d).{0,20}?(?:SR|slope)\D{0,12}(\d{2,3})\b/i) || text.match(/\b([2-8]\d[.,]\d)\s*\/\s*(\d{2,3})\b/);
    return m && +m[2] >= 55 && +m[2] <= 155 ? { cr: value(m[1]), slope: +m[2] } : { cr: null, slope: null };
  }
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

  function scorecard(lines) {
    let par = [], si = [];
    const tees = [], info = [], vertical = {};
    const addTee = (name, gender, v) => { const t = tees.find(t => t.name === name && t.gender === gender); if (t) t.lengths.push(...v); else tees.push({ name, gender, lengths: [...v] }); };
    for (const ln of lines) {
      const r = ratings(ln), t = tee(ln);
      if (r.cr && t.name) info.push({ ...t, ...r });
      const m = ln.match(/^(\D*?)\s*((?:\d+\s+){8,}\d+)\b/);
      if (m) {
        const v = stripSums(m[2].split(/\s+/).map(Number)), kind = v && classify(v);
        if (kind === 'par' && par.length < 18) par.push(...v);
        else if (kind === 'si' && si.length < 18) si.push(...v);
        else if (kind === 'len') addTee(t.name || m[1].replace(/^[ :-]+|[ :-]+$/g, '') || 'Abschlag', t.gender, v);
        if (kind) continue;
      }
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
    return { name: lines.slice(0, 8).find(ln => /golf|country club|links/i.test(ln) && ln.length < 70) || null, country: null, unit: /\byards?\b|\byds\b/i.test(lines.join(' ')) ? 'yd' : 'm',
      holes: par.map((p, i) => ({ par: p, si: si.length === par.length ? si[i] : null })), tees: out };
  }

  const TRIPLE = /(\+?\d{1,2}[.,]\d)\s*(?:-|–|—|bis|to|a)?\s*(\+?\d{1,2}[.,]\d)\s*[:=|]?\s*(\+?\d{1,2})(?![\d.,])/g;
  const byIndex = rows => rows.sort((a, b) => a.hi_from - b.hi_from);
  function handicap(lines) {
    const sections = [];
    let cur = null;
    const open = () => sections.push(cur = { name: null, gender: null, cr: null, slope: null, cols: [], colors: [] });
    for (const ln of lines) {
      const hits = [...ln.matchAll(TRIPLE)].map(m => { const a = value(m[1]), b = value(m[2]); return { hi_from: Math.min(a, b), hi_to: Math.max(a, b), ch: value(m[3]) + 0 }; });
      const r = ratings(ln), t = tee(ln);
      if (!hits.length && (t.name || r.cr)) {
        if (!cur || cur.cols.length || (t.name && cur.name) || (r.cr && cur.cr)) open();
        cur.name ||= t.name; cur.gender ||= t.gender; cur.cr ||= r.cr; cur.slope ||= r.slope;
        if (colors(ln).length) cur.colors = colors(ln);
      }
      if (hits.length && !cur) open();
      hits.forEach((h, i) => (cur.cols[i] ||= []).push(h));
    }
    const tables = [];
    for (const s of sections) {
      const all = byIndex(s.cols.flat()), base = { name: s.name || 'Abschlag', gender: s.gender, cr: s.cr, slope: s.slope, par: null };
      if (!all.length) { if (s.cr) tables.push({ ...base, rows: [] }); }
      else if (all.every((r, i) => !i || all[i - 1].hi_to < r.hi_from)) tables.push({ ...base, rows: all }); // eine Tabelle in mehreren Spalten
      else s.cols.forEach((c, i) => tables.push({ ...base, name: s.colors[i] || `Abschlag ${i + 1}`, cr: null, slope: null, rows: byIndex(c) })); // je Spalte ein Abschlag
    }
    if (!tables.length) throw new Error('In dieser PDF wurde keine Vorgabentabelle erkannt. Bitte trage CR und Slope manuell ein.');
    return { tables };
  }

  // ---------- Prüfung ----------
  function checkScorecard(d) {
    const notes = [], n = d.holes.length, si = d.holes.map(h => h.si);
    if (n !== 9 && n !== 18) notes.push(`Es wurden ${n} Löcher erkannt. Erwartet sind 9 oder 18.`);
    if (si.includes(null) || new Set(si).size !== n) notes.push('Der Stroke Index ist unvollständig oder doppelt vergeben.');
    if (d.holes.some(h => h.par === null)) notes.push('Bei einigen Löchern fehlt das Par.');
    if (!d.tees.length) notes.push('Es wurden keine Abschläge erkannt.');
    else if (d.tees.some(t => !t.cr || !t.slope)) notes.push('Course Rating oder Slope fehlen bei mindestens einem Abschlag.');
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
      if (gap > 0) notes.push(`${t.name}: Zwischen Index ${plain(rows[gap - 1].hi_to)} und ${plain(rows[gap].hi_from)} ist die Tabelle nicht lückenlos.`);
      const best = tees.filter(x => !t.gender || !x.gender || t.gender === x.gender).map(x => ({
        id: x.id, same: x.name.trim().toLowerCase() === t.name.trim().toLowerCase(),
        err: rows.length && x.cr && x.slope ? sum(rows.map(r => Math.abs(formula((r.hi_from + r.hi_to) / 2, x, n) - r.ch))) / rows.length : null,
      })).filter(x => x.same || (x.err !== null && x.err < .3)).sort((a, b) => b.same - a.same || (a.err ?? 9) - (b.err ?? 9))[0];
      t.match = best?.id ?? null;
      if (best?.err > .6) notes.push(`${t.name}: Die Tabelle passt nicht zu CR, Slope und Par des Abschlags. Bitte prüfen.`);
    }
    return notes;
  }

  const check = (kind, d, tees, n) => ({ ...d, notes: kind === 'scorecard' ? checkScorecard(d) : checkHandicap(d, tees, n) });

  // ask(file) schickt die Datei an Claude; null, wenn kein Zugang eingerichtet ist
  async function run(kind, file, tees, n, ask) {
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    let local = null, why = null, lines = [];
    if (pdf) {
      try {
        lines = await pdfLines(file);
        if (!lines.length) throw new Error('Diese PDF ist ein Scan oder Bild und enthält keinen lesbaren Text. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
        local = check(kind, (kind === 'scorecard' ? scorecard : handicap)(lines), tees, n);
      } catch (e) { why = e; }
    } else if (!ask) why = new Error('Das ist ein Foto oder Bild. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
    if (local && (!local.notes.length || !ask)) return { ...local, lines };
    if (!ask) throw Object.assign(why, { lines });
    return check(kind, await ask(file), tees, n);
  }
  return { run };
})();
