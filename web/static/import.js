'use strict';
// Liest Scorekarten und Vorgabentabellen aus PDFs mit echtem Text, direkt im Browser.
// Scans und Fotos gehen (falls eingerichtet) über den Server an Claude.
// Das Ergebnis ist immer nur ein Vorschlag, den der Admin vor dem Speichern prüft.
const Importer = (() => {
  // Farben und Begriffe: Deutsch, Englisch, Spanisch, Portugiesisch, Französisch, Italienisch, Niederländisch, Schwedisch, Dänisch, Norwegisch, Finnisch, Polnisch, Tschechisch, Türkisch
  const COLORS = Object.fromEntries(Object.entries({
    Weiß: 'weiß weiss white whites blanco blancos blanca blancas branco brancos branca brancas blanc blancs blanche blanches bianco bianchi bianca bianche wit witte vit vita hvid hvide hvit hvite valkoinen biały białe białych bílá bílé bílých beyaz',
    Gelb: 'gelb yellow yellows amarillo amarillos amarilla amarillas amarelo amarelos amarela amarelas jaune jaunes giallo gialli gialla gialle geel gele gul gula gule keltainen żółty żółte żółtych žlutá žluté žlutých sarı',
    Blau: 'blau blue blues azul azules azuis bleu bleus bleue bleues blu blauw blauwe blå blåa sininen niebieski niebieskie niebieskich modrá modré modrých mavi',
    Rot: 'rot red reds rojo rojos roja rojas vermelho vermelhos vermelha vermelhas encarnado encarnados encarnada encarnadas rouge rouges rosso rossi rossa rosse rood rode röd röda rød røde punainen czerwony czerwone czerwonych červená červené červených kırmızı',
    Schwarz: 'schwarz black blacks negro negros negra negras preto pretos preta pretas noir noirs noire noires nero neri nera nere zwart zwarte svart svarta svarte sort sorte musta czarny czarne czarnych černá černé černých siyah',
    Orange: 'orange oranges naranja naranjas laranja laranjas arancio arancione arancioni oranje oranssi pomarańczowy pomarańczowe oranžová oranžové turuncu',
    Grün: 'grün green greens verde verdes verdi vert verts verte vertes groen groene grön gröna grøn grønne grønn vihreä zielony zielone zielonych zelená zelené zelených yeşil',
    Gold: 'gold golds dorado dorados doradas dourado dourados douradas oro goud gouden guld złoty złote zlatá zlaté',
    Silber: 'silber silver plata prata argento argent zilver zilveren sølv srebrny srebrne stříbrná stříbrné',
  }).flatMap(([name, words]) => words.split(' ').map(w => [w, name])));
  const WOMEN = "damen|frauen|ladies|lady|women|womens|señoras|senoras|mujeres|damas|femenino|femeninas|senhoras|mulheres|feminino|femininas|dames|femmes|femme|donne|donna|femminile|vrouwen|damer|kvinnor|kvinder|kvinner|naiset|kobiety|panie|ženy|kadın|kadınlar|bayanlar";
  const MEN = "herren|männer|gentlemen|gents|men|mens|caballeros|hombres|masculino|masculinos|senhores|homens|cavalheiros|hommes|homme|messieurs|uomini|uomo|maschile|heren|mannen|herrar|män|herrer|mænd|menn|miehet|mężczyźni|panowie|muži|erkek|erkekler";
  const SEX = () => new RegExp(`(?<!\\p{L})(?:(${WOMEN})|(${MEN}))(?!\\p{L})`, 'giu');
  // Plus-Handicaps stehen je nach Verband als "+2,1" oder (DGV-Tabellen) als "-2,1"; intern sind beide negativ
  const value = s => { s = s.replace(',', '.'); return s[0] === '+' ? -Number(s.slice(1)) : Number(s); };
  const sum = v => v.reduce((a, b) => a + b, 0);
  // "BLANCAS / WHITE" oder "HOMBRES / MEN" ist zweisprachig und zählt einmal, "ROT ROT" sind zwei Spalten
  const once = list => list.filter(([w, v], i) => !i || list[i - 1][1] !== v || list[i - 1][0] === w).map(x => x[1]);
  const colors = ln => once((ln.toLowerCase().match(/\p{L}+/gu) || []).filter(w => Object.hasOwn(COLORS, w)).map(w => [w, COLORS[w]]));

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

  // Nur Gelb (Herren) und Rot (Damen) werden automatisch übernommen. Manche Karten schreiben die Farbe, andere den Namen: „Gelb“ oder „Mittlere Herren“
  const teeAlias = label => {
    const t = label.replace(/\s+/g, ' ').trim();
    if (/(?<!\p{L})(gelb|yellow|mittlere herren|mittlere männer)(?!\p{L})/iu.test(t)) return { name: 'Gelb', gender: 'M' };
    if (/(?<!\p{L})(rot|red|mittlere damen|mittlere frauen)(?!\p{L})/iu.test(t)) return { name: 'Rot', gender: 'W' };
    return null;
  };
  const tee = text => ({
    name: colors(text)[0] || Object.keys(COLORS).filter(k => new RegExp(`(?<!\\p{L})${k}(e[rsnm]?)?(?!\\p{L})`, 'iu').test(text)).map(k => COLORS[k])[0] || null,
    gender: genders(text)[0] || null,
  });
  const genders = text => once([...text.matchAll(SEX())].map(m => [m[0].toLowerCase(), m[1] ? 'W' : 'M']));
  // Course Rating und Slope: CR/SR, spanisch "Valor de campo"/"Valor slope" (VC/VS), französisch SSS, schwedisch "Banvärde"
  const RATING = String.raw`(?:CR|C\.R\.|(?:course )?rating|valor (?:de |do |del )?campo|(?<!\p{L})V\.? ?C\.?|(?<!\p{L})SSS|banvärde)[^\d]{0,12}(\d{2}[.,]\d).{0,20}?(?:SR|S\.R\.|slope|(?<!\p{L})V\.? ?S\.?)[^\d]{0,12}(\d{2,3})(?!\d)`;
  function ratings(text) {
    const m = text.match(new RegExp(RATING, 'iu')) || text.match(/\b([2-8]\d[.,]\d)\s*\/\s*(\d{2,3})\b/);
    return m && +m[2] >= 55 && +m[2] <= 155 ? { cr: value(m[1]), slope: +m[2] } : { cr: null, slope: null };
  }
  const allRatings = text => [...text.matchAll(new RegExp(RATING + String.raw`(?:[^\p{L}\d]{0,6}par[^\p{L}\d]{0,4}(\d{2})(?!\d))?`, 'giu'))]
    .filter(m => +m[2] >= 55 && +m[2] <= 155).map(m => ({ cr: value(m[1]), slope: +m[2], par: m[3] ? +m[3] : null }));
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
  const club1 = lines => lines.map(ln => ln.replace(/\s*\(\d+\)$/, '').replace(/^[A-Z]{1,3}\d{2}-\d+\s+(.*?)\s+\d\d\/\d\d\/\d{4}$/, '$1')).filter(ln => /golf ?(club|park|platz|anlage|resort|course|klub|bana)|^golf (?!course)[\p{L} ]+$|(club|clube|campo|real club) de golfe?|\bgc\b|country club|golf links/iu.test(ln) && !/federaci|federaç|fédération|federazione/i.test(ln) && !/\d|www|@/.test(ln) && ln.length < 60)
    .sort((a, b) => a.length - b.length)[0] || null;

  // Scorekarte mit drei Schleifen untereinander: Blöcke „Loch 1–9“ (A), „10–18“ (B), „19–27“ (C), je mit Par, Hcp-Zeilen und Längen je Abschlag
  // Die Zeilen können nebeneinander stehen: dann kommen je Zeile mehrere Blöcke hintereinander. Der n-te Block mit gleichem Namen gehört zur n-ten Schleife der Kopfzeile.
  function blocks27(lines) {
    const LOOP = { 1: 'A', 10: 'B', 19: 'C' };
    const out = { par: {}, si: {}, lengths: {} };
    let order = [];
    for (const ln of lines) {
      const segs = ln.split(/(?<=[\d�–-])\s+(?=\p{L})/u).map(s => s.trim()).filter(Boolean); // leere Felder sind �, – oder -
      const seen = {}, heads = [];
      for (const seg of segs) {
        const label = (seg.match(/^[^\d�–-]*/u) || [''])[0].trim();
        const tokens = seg.slice(label.length).trim().split(/\s+/).filter(Boolean);
        if (/^loch$/i.test(label) && /^\d+$/.test(tokens[0] || '') && tokens.some(t => /^\d+-\d+$/.test(t))) { const L = LOOP[+tokens[0]]; if (L) heads.push(L); continue; }
        if (!label) continue;
        const occ = seen[label] = (seen[label] || 0) + 1;
        const loop = order[occ - 1];
        if (!loop) continue;
        const nums = tokens.map(t => /^\d+(\/\d+)?$/.test(t) ? Number(t.split('/')[0]) : null);
        while (nums.length && nums.at(-1) === null) nums.pop();
        const v = nums.length && nums.every(x => x !== null) ? stripSums(nums) : null;
        if (!v || v.length !== 9) continue;
        if (/^par$/i.test(label)) { if (v.every(x => x >= 3 && x <= 6)) out.par[loop] ||= v; continue; }
        // Stroke-Index-Zeile: „Hcp Platz A+B“, „Hcp B + C“, „a + c“ … (Groß- und Kleinschreibung egal)
        const key = label.match(/(?<!\p{L})([ABC])\s*\+\s*([ABC])(?!\p{L})/iu);
        if (key) {
          if (v.every(x => x >= 1 && x <= 18)) (out.si[[key[1], key[2]].map(x => x.toUpperCase()).sort().join('')] ||= {})[loop] = v;
          continue;
        }
        if (teeAlias(label) && v.every(x => x >= 40 && x <= 700)) (out.lengths[label] ||= {})[loop] = v;
      }
      if (heads.length) order = heads;
      else if (segs.some(s => /^loch\b/i.test(s))) order = []; // Kopfzeile ohne Blöcke: nichts zuordnen
    }
    return Object.keys(out.par).length >= 2 ? out : null;
  }
  // Für eine Runde (z. B. AC) die Blöcke der Schleifen hintereinander setzen; null, wenn Teile fehlen
  function fromBlocks(b, combo) {
    const L = combo.split('');
    if (L.some(x => !b.par[x])) return null;
    const cat = m => L.flatMap(x => m[x]);
    const holes = cat(b.par), total = sum(holes);
    const si = b.si[combo] && L.every(x => b.si[combo][x]) ? cat(b.si[combo]) : null;
    const tees = Object.entries(b.lengths).filter(([label, m]) => teeAlias(label) && L.every(x => m[x])).map(([label, m]) => ({ name: teeAlias(label).name, gender: teeAlias(label).gender, cr: null, slope: null, par: total || null, lengths: cat(m) }));
    return { holes: holes.map((p, i) => ({ par: p, si: si ? si[i] : null })), tees };
  }
  function scorecard(lines) {
    // Drei Schleifen gehören immer in die 3 × 9-Loch-Anlage, dort entstehen alle Runden auf einmal
    if (threeLoops(lines)) throw new Error('Diese Scorekarte hat drei Schleifen (A, B, C). Lege sie über „3 × 9-Loch-Anlage anlegen“ an, dort werden alle Runden auf einmal übernommen.');
    let par = [], si = [];
    const tees = [], info = [], vertical = {};
    const addTee = (name, gender, v) => { const t = tees.find(t => t.name === name && t.gender === gender); if (t) t.lengths.push(...v); else tees.push({ name, gender, lengths: [...v] }); };
    // steht die Farbe nicht in der Zahlenreihe, sondern knapp darüber oder darunter
    const taken = new Set(), near = i => [i - 1, i + 1].filter(k => lines[k] && !taken.has(k) && !/\d/.test(lines[k]) && colors(lines[k]).length === 1).slice(0, 1).map(k => { taken.add(k); return colors(lines[k])[0]; })[0];
    for (const [row, ln] of lines.entries()) {
      const r = ratings(ln), t = tee(ln);
      if (r.cr && t.name) info.push({ ...t, ...r });
      let used = false;
      for (const m of ln.matchAll(/(\D*)\b((?:\d+ ){8,}\d+)(?![\d.,-])/g)) {
        const v = stripSums(m[2].split(' ').map(Number)), kind = v && classify(v), own = tee(m[1]);
        if (kind === 'par' && par.length < 18) par.push(...v);
        else if (kind === 'si' && si.length < 18) si.push(...v);
        else if (kind === 'len') addTee(own.name || t.name || m[1].replace(SEX(), '').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '') || near(row) || (v.length === 18 ? `Abschlag ${tees.length + 1}` : 'Abschlag'), own.gender || t.gender, v);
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
      const found = info.filter(i => i.name === t.name && (!t.gender || t.gender === i.gender || (!i.gender && tees.filter(x => x.name === t.name).length === 1)));
      for (const i of found.length ? found : [{}]) {
        if (!out.some(o => o.name === t.name && o.gender === (i.gender || t.gender))) out.push({ name: t.name, gender: i.gender || t.gender, cr: i.cr ?? null, slope: i.slope ?? null, par: sum(par) || null, lengths: t.lengths });
      }
    }
    return { name: clubName(lines), country: null, unit: /\b(yards?|yds|yardas|jardas)\b/i.test(lines.join(' ')) ? 'yd' : 'm',
      holes: par.map((p, i) => ({ par: p, si: si.length === par.length ? si[i] : null })), tees: out };
  }

  // "Index von, Index bis, Course Handicap" mit Strich, "bis" oder nur Leerzeichen dazwischen
  const TRIPLE = /([+-]?\d{1,2}[.,]\d)(?:\s*(?:–|—|bis|to|a|à|al|até|tot|till|til|do)\s*|\s+-\s+|-(?=[+\d])|\s+)([+-]?\d{1,2}[.,]\d)\s*[:=|]?\s*([+-]?\d{1,2})(?![\d.,])/g;
  const byIndex = rows => rows.sort((a, b) => a.hi_from - b.hi_from);
  const follows = (last, h) => Math.round((h.hi_from - last.hi_to) * 10) === 1 && h.ch >= last.ch;
  // Anzahl verschiedener Abschläge im Tabellenkopf; "ROT ROT" mit gleichen Werten ist eine Tabelle in zwei Spalten
  const columns = s => new Set(Array.from({ length: Math.max(s.colors.length, s.ratings.length, 1) }, (_, i) => [s.colors[i], s.genders[i] || s.genders[0], s.ratings[i]?.cr, s.ratings[i]?.slope].join())).size;
  // Tabellen mit einer gemeinsamen Spalte für das Course Handicap, z. B. vom spanischen Verband:
  // je Abschlag eine oder mehrere Index-Spalten (100 %, 95 %, 85 %), das Course Handicap steht nur einmal je Zeile
  const CELL = /([+-]?\d{1,2}[.,]\d)(?:\s*(?:–|—|bis|to|a|à|al|até|tot|till|til|do)\s*|\s+-\s+|-(?=[+\d]))([+-]?\d{1,2}[.,]\d)(?![\d.,])|(?<![\d.,])([+-]?\d{1,2})(?![\d.,%])/g;
  function shared(ln, going) {
    if (ln.replace(CELL, '').trim()) return null;
    const cells = [...ln.matchAll(CELL)].map(m => {
      if (m[3] !== undefined) return value(m[3]) + 0;
      const a = value(m[1]), b = value(m[2]);
      return { hi_from: Math.min(a, b), hi_to: Math.max(a, b) };
    });
    const at = cells.findIndex(c => typeof c === 'number'), ranges = cells.filter(c => typeof c !== 'number'), nums = cells.length - ranges.length;
    if (!ranges.length || !(nums === 1 || (nums === 2 && at === 0 && cells.at(-1) === cells[0])) || (ranges.length === 1 && at !== 0 && !going)) return null;
    return { ch: cells[at], left: at, ranges };
  }
  // ordnet die Spalten den Abschlägen zu; bei mehreren je Abschlag zählt die, die zu CR und Slope passt (100 %)
  function sharedTables(s) {
    const wide = s.shared.reduce((a, b) => (b.ranges.length > a.ranges.length ? b : a)), total = wide.ranges.length, cols = Array.from({ length: total }, () => []);
    const sorted = [...s.shared].sort((a, b) => a.ch - b.ch);
    for (const r of sorted) {
      let k = -1;
      r.ranges.forEach((x, i) => {
        const h = { ...x, ch: r.ch };
        if (r.ranges.length === total) k = i;
        else { // in kürzeren Zeilen sind Spalten schon zu Ende: der Anschluss an die vorige Zeile entscheidet
          const next = cols.findIndex((c, j) => j > k && (j < wide.left) === (i < r.left) && c.length && follows(c.at(-1), h));
          if (next < 0) return;
          k = next;
        }
        cols[k].push(h);
      });
    }
    const named = Math.max(s.colors.length, s.ratings.length), n = named && total % named === 0 ? named : total, per = total / n;
    return Array.from({ length: n }, (_, i) => {
      const r = s.ratings[i], own = cols.slice(i * per, (i + 1) * per);
      const off = rows => sum(rows.map(x => Math.abs(formula((x.hi_from + x.hi_to) / 2, { ...r, par: r.par || 72 }, 18) - x.ch))) / rows.length;
      return { i, rows: r && per > 1 ? own.reduce((a, b) => (off(b) < off(a) ? b : a)) : own[0] };
    });
  }
  function handicap(lines) {
    const sections = [];
    let cur = null;
    const open = () => sections.push(cur = { colors: [], genders: [], ratings: [], cols: [] });
    for (const ln of lines) {
      const sh = shared(ln, cur?.shared);
      if (sh) {
        if (!cur) open();
        (cur.shared ||= []).push(sh);
        continue;
      }
      const hits = [...ln.matchAll(TRIPLE)].map(m => {
        const a = value(m[1]);
        let b = value(m[2]);
        if (a >= 0 && b < 0) b = -b; // "10,0 -10,9": das Minus ist hier der Strich
        return { hi_from: Math.min(a, b), hi_to: Math.max(a, b), ch: value(m[3]) + 0 };
      });
      if (!hits.length) {
        let r = allRatings(ln);
        if (!r.length && ratings(ln).cr) r = [{ ...ratings(ln), par: null }];
        const g = genders(ln);
        let c = colors(ln);
        if (cur?.colors.length && !cur.cols.length && !cur.shared && !g.length && !r.length && /golf|club/i.test(ln)) c = []; // Clubname wie "Golf Costa Verde" unter den Farben
        if (!c.length && !g.length && !r.length) continue;
        if (!cur || cur.cols.length || cur.shared || (c.length && cur.colors.length) || (r.length && cur.ratings.length)) open();
        if (c.length) cur.colors = c;
        if (g.length) cur.genders = g;
        if (r.length) cur.ratings = r;
        continue;
      }
      if (!cur) open();
      const many = columns(cur) > 1, taken = new Set();
      hits.forEach((h, i) => {
        // Endet eine Spalte früher, rutschen die übrigen nach links: deshalb zählt der Anschluss an die letzte Zeile
        const strict = many ? cur.cols.findIndex((c, k) => !taken.has(k) && follows(c.at(-1), h)) : -1;
        // Tippfehler in der PDF (z. B. "51,2 - 54,0" statt "51,2 - 51,9"): dann zählt, dass der Course Handicap um 1 steigt
        const next = strict >= 0 || !many ? strict : cur.cols.findIndex((c, k) => !taken.has(k) && c.at(-1) && h.ch === c.at(-1).ch + 1 && h.hi_from > c.at(-1).hi_from), k = next < 0 ? i : next;
        taken.add(k);
        (cur.cols[k] ||= []).push(h);
      });
    }
    const tables = [];
    // Fortsetzung auf der nächsten Seite mit demselben Tabellenkopf
    const head = s => JSON.stringify([s.colors, s.genders, s.ratings]), joined = sections.filter((s, i) => {
      const first = s.shared && (s.colors.length || s.ratings.length) && sections.slice(0, i).find(o => o.shared && head(o) === head(s));
      if (first) first.shared.push(...s.shared);
      return !first;
    });
    for (const s of joined) {
      const cols = s.cols.filter(Boolean), all = byIndex(cols.flat()), one = v => (v.length === 1 ? v[0] : null);
      const entry = (i, rows) => ({ name: s.colors[i] || `Abschlag ${i + 1}`, gender: s.genders[i] || one(s.genders), cr: null, slope: null, par: null, ...s.ratings[i], rows });
      if (s.shared) sharedTables(s).forEach(x => tables.push(entry(x.i, x.rows)));
      else if (!all.length) s.ratings.slice(0, columns(s)).forEach((_, i) => tables.push(entry(i, [])));
      else if ((s.colors.length > 1 && columns(s) === 1) || all.every((r, i) => !i || all[i - 1].hi_to < r.hi_from)) tables.push(entry(0, all)); // eine Tabelle in mehreren Spalten
      else cols.forEach((c, i) => tables.push(entry(i, byIndex(c)))); // je Spalte ein Abschlag
    }
    if (!tables.length) throw new Error('In dieser PDF wurde keine Vorgabentabelle erkannt. Bitte trage CR und Slope von Hand ein.');
    // überlappende oder zu große Bereiche (Tippfehler in der PDF) an die nächste Zeile anpassen und melden
    const fixed = [], show = v => (v < 0 ? '+' + -v : String(v)).replace('.', ',');
    tables.forEach(t => t.rows.forEach((r, i) => {
      const nx = t.rows[i + 1], was = `${show(r.hi_from)} – ${show(r.hi_to)}`;
      if (nx && r.hi_to >= nx.hi_from && nx.hi_from > r.hi_from) r.hi_to = Math.round((nx.hi_from - .1) * 10) / 10;
      else if (r.hi_to > 54) r.hi_to = 54;
      if (was !== `${show(r.hi_from)} – ${show(r.hi_to)}`) fixed.push(`${t.name}${t.gender === 'W' ? ' Damen' : t.gender === 'M' ? ' Herren' : ''}: Zeile ${was} (Course Handicap ${t.rows[i].ch}) passt nicht zur nächsten Zeile und wurde auf ${show(r.hi_from)} – ${show(r.hi_to)} korrigiert. Bitte mit dem Aushang im Club vergleichen.`);
    }));
    return { name: clubName(lines), tables, fixed };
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
    return Math.floor((n === 9 ? hi / 2 : hi) * t.slope / 113 + cr - t.par + .5 + 1e-7);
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
  // CSV für Spielvorgaben, eine Zeile je Tabellenzeile (Spalten siehe handicapCsv)
  async function handicapCsv(text) {
    const num = v => { const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? null : Number(s); };
    const rows = text.replace(/^﻿/, '').split(/\r?\n/).map((t, i) => ({ i: i + 1, t: t.trim() })).filter(x => x.t && !x.t.startsWith('#'));
    if (!rows.length || !/^abschlag;/i.test(rows[0].t)) throw new Error('Die CSV-Datei braucht die Kopfzeile: abschlag;geschlecht;cr;slope;par;index_von;index_bis;course_handicap');
    const tables = new Map();
    for (const { i, t } of rows.slice(1)) {
      const [name, g = '', cr, slope, par, from, to, ch, ...rest] = t.split(';').map(x => x.trim());
      if (!name || from === undefined || to === undefined || ch === undefined) throw new Error(`CSV Zeile ${i}: Es fehlen Angaben (8 Spalten erwartet).`);
      const row = { hi_from: num(from), hi_to: num(to), ch: num(ch) };
      if ([row.hi_from, row.hi_to, row.ch].some(v => v === null || Number.isNaN(v))) throw new Error(`CSV Zeile ${i}: Index und Course Handicap müssen Zahlen sein.`);
      const gender = /^m/i.test(g) ? 'M' : /^[wf]/i.test(g) ? 'W' : '', key = name.toLowerCase() + '|' + gender;
      if (!tables.has(key)) tables.set(key, { name, gender, cr: num(cr), slope: num(slope), par: num(par), rows: [] });
      tables.get(key).rows.push(row);
    }
    return { tables: [...tables.values()], fixed: [] };
  }

  // CSV für die Scorekarte: Kopfangaben (name, land, einheit, abschlag, geschlecht, cr, optional slope und par),
  // dann die Lochzeilen mit der Kopfzeile loch;par;si;<Abschläge>. Ohne Zahlen bleibt das Feld leer.
  async function scorecardCsv(text) {
    const num = v => { const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? null : Number(s); };
    const rows = text.replace(/^﻿/, '').split(/\r?\n/).map((t, i) => ({ i: i + 1, c: t.trim().split(';').map(x => x.trim()) })).filter(x => x.c[0] && !x.c[0].startsWith('#'));
    const meta = {}; let head = null; const holes = [];
    for (const { i, c } of rows) {
      const key = c[0].toLowerCase();
      if (key === 'loch') { head = c; continue; }
      if (!head) { meta[key] = c.slice(1); continue; }
      const h = { loch: num(c[0]), par: num(c[1]), si: num(c[2]), len: c.slice(3).map(num) };
      if (h.loch === null || h.par === null) throw new Error(`CSV Zeile ${i}: Loch und Par müssen Zahlen sein.`);
      holes.push(h);
    }
    if (!head) throw new Error('Die CSV-Datei braucht die Kopfzeile: loch;par;si;<Abschläge>.');
    const names = head.slice(3), abschl = meta.abschlag || [];
    if (!names.length || names.some((x, k) => x !== abschl[k])) throw new Error('In der CSV stimmen die Abschläge in Kopfzeile und Zeile „abschlag“ nicht überein.');
    const gender = meta.geschlecht || [], cr = meta.cr || [], slope = meta.slope || [], par = meta.par || [];
    const tees = names.map((name, k) => {
      const lengths = holes.map(h => h.len[k]);
      const full = lengths.length && lengths.every(v => v !== null && !Number.isNaN(v));
      return { name, gender: /^m/i.test(gender[k] || '') ? 'M' : /^[wf]/i.test(gender[k] || '') ? 'W' : null,
        cr: num(cr[k]), slope: num(slope[k]), par: num(par[k]) ?? holes.reduce((s, h) => s + (h.par || 0), 0), lengths: full ? lengths : [] };
    });
    const unit = /^yd/i.test((meta.einheit || [''])[0]) ? 'yd' : 'm';
    return { name: (meta.name || [''])[0] || null, country: (meta.land || [''])[0] || null, unit,
      holes: holes.map(h => ({ par: h.par, si: h.si })), tees };
  }

  async function run(kind, file, tees, n, ask, gender, combo = null) {
    if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
      if (kind === 'scorecard') return check(kind, await scorecardCsv(await file.text()), tees, n);
      return check(kind, withGender(await handicapCsv(await file.text()), gender), tees, n);
    }
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    let local = null, why = null, lines = [];
    if (pdf) {
      try {
        lines = await pdfLines(file);
        if (!lines.length) throw new Error('Diese PDF ist ein Scan oder Bild und enthält keinen lesbaren Text. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
        local = check(kind, withGender((kind === 'scorecard' ? (l => scorecard(l, combo)) : handicap)(lines), gender), tees, n);
      } catch (e) { why = e; }
    } else if (!ask) why = new Error('Das ist ein Foto oder Bild. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
    if (local && (!local.notes.length || !ask)) return { ...local, lines };
    if (!ask) throw Object.assign(why, { lines });
    return check(kind, withGender(await ask(file), gender), tees, n);
  }
  // ---------- 27-Loch-Anlagen (3 × 9: A, B, C) ----------
  // Welche Runde beschreibt eine Spielvorgaben-PDF? "Platz A+B", "Platz: A", sonst der Dateiname (…-AB.pdf)
  function combo(lines, file = '') {
    const text = lines.join(' ');
    const two = text.match(/(?:platz|course|parcours|kombination|combinaci[oó]n|loop)\s*:?\s*([ABC])\s*(?:\+|\/|&|und|and|y)\s*([ABC])(?![\p{L}])/iu);
    if (two && two[1].toUpperCase() !== two[2].toUpperCase()) return [two[1], two[2]].map(x => x.toUpperCase()).sort().join('');
    const one = text.match(/(?:platz|course|parcours|loop)\s*:?\s*([ABC])(?![\p{L}+\/&])/iu);
    if (one) return one[1].toUpperCase();
    const f = file.match(/[-_ .]([ABC])\+?([ABC])?\.(?:pdf|jpe?g|png|webp)$/i);
    return f ? [f[1], f[2]].filter(Boolean).map(x => x.toUpperCase()).sort().join('') : null;
  }
  // Scorekarte mit drei Schleifen nebeneinander: Par, Stroke Index je Kombination und Längen je Abschlag
  // Drei vollständige Schleifen (Par für A, B und C) auf einer Karte, gleich ob nebeneinander oder untereinander
  function threeLoops(lines) {
    const b = blocks27(lines);
    return !!b && ['A', 'B', 'C'].every(L => b.par[L]);
  }
  function loops(lines) {
    if (threeLoops(lines)) {
      const b = blocks27(lines);
      const lengths = Object.entries(b.lengths).filter(([label, m]) => teeAlias(label) && ['A', 'B', 'C'].every(L => m[L]))
        .map(([label, m]) => ({ name: teeAlias(label).name, gender: teeAlias(label).gender, A: m.A, B: m.B, C: m.C }));
      return { par: { A: b.par.A, B: b.par.B, C: b.par.C }, si: b.si, lengths };
    }
    const nums = ln =>(ln.match(/\d+(?:\/\d+)?/g) || []).map(t => Number(t.split('/')[0])); // „5/4“ zählt als 5
    const split = v => { // 3 × (9 Löcher + Summe) oder 3 × 9
      if (v.length >= 30 && [0, 1, 2].every(k => v.slice(k * 10, k * 10 + 9).reduce((a, b) => a + b, 0) === v[k * 10 + 9])) return [0, 1, 2].map(k => v.slice(k * 10, k * 10 + 9));
      if (v.length === 27) return [0, 1, 2].map(k => v.slice(k * 9, k * 9 + 9));
      return null;
    };
    const out = { par: null, si: {}, lengths: [] };
    for (const ln of lines) {
      const label = (ln.match(/^[^\d–-]*/) || [''])[0].trim();
      if (/^par\b/i.test(label) && !out.par) { const p = split(nums(ln.slice(label.length))); if (p && p.flat().every(x => x >= 3 && x <= 6)) out.par = { A: p[0], B: p[1], C: p[2] }; continue; }
      const marks = [...ln.matchAll(/(?:(?:hcp|hdcp|handicap|si|stroke\s*index|vorgabe|index)[^\d+]*?)?(?<!\p{L})([ABC])\s*\+\s*([ABC])(?!\p{L})/giu)];
      if (marks.length) {
        marks.forEach((m, k) => {
          const seg = ln.slice(m.index + m[0].length, marks[k + 1]?.index ?? ln.length), v = nums(seg).filter(x => x >= 1 && x <= 18);
          const key = [m[1], m[2]].map(x => x.toUpperCase()).sort().join(''), loop = 'ABC'[k];
          if (v.length === 9 && key.includes(loop)) (out.si[key] ||= {})[loop] = v;
        });
        continue;
      }
      if (!label || /^(loch|hole|hoyo|trou|buca)\b/i.test(label)) continue;
      const v = split(nums(ln.slice(label.length)));
      const alias = teeAlias(label);
      if (alias && v && v.flat().every(x => x >= 40 && x <= 700)) out.lengths.push({ name: alias.name, gender: alias.gender, A: v[0], B: v[1], C: v[2] });
    }
    if (!out.par) throw new Error('Auf dieser Scorekarte wurden keine drei Schleifen mit je 9 Löchern erkannt. Bitte trage Par und Stroke Index von Hand ein.');
    return out;
  }

  // Runde aus dem Namen des Platzes: „… A/C“, „… A+B“ oder „… B“
  function nameCombo(name = '') {
    const two = name.match(/(?:^|[\s(,–-])([ABC])\s*(?:\+|\/|&|und|and|y)\s*([ABC])(?!\p{L})/iu);
    if (two && two[1].toUpperCase() !== two[2].toUpperCase()) return [two[1], two[2]].map(x => x.toUpperCase()).sort().join('');
    const one = name.match(/(?:^|[\s(,–-])([ABC])\)?$/u);
    return one ? one[1] : null;
  }

  return { run, lines: pdfLines, handicap, handicapCsv, scorecardCsv, combo, nameCombo, loops };
})();
