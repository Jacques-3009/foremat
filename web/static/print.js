'use strict';
// Druckansicht: Tageswertungen und Gesamtwertung auf A4, zum Drucken oder Speichern als PDF. Nutzt die Helfer aus app.js.
// Drucken kann nur der Organisator des Turniers (und der Admin): Beide Ansichten laden zuerst rounds/ID, das gibt der Server nur ihnen.
const printHelp = '<p class="mute" style="margin-top:12px">Es öffnet sich der Druckdialog. Wähle dort als Drucker „Als PDF speichern“ oder deinen Drucker. Auf dem iPhone tippst du in der Vorschau auf Teilen und dann auf „In Dateien sichern“.</p><h2>Vorschau</h2>';
// der Seitentitel wird zum vorgeschlagenen Dateinamen
async function printPage(title, orient = 'landscape') {
  document.title = title.replace(/[\\/:*?"<>|]/g, ' ');
  await Promise.all([...app.querySelectorAll('.sheet img')].map(i => i.decode().catch(() => {})));
  // A4 mit 10 mm Rand (quer oder hochkant): alle Blätter auf eine Seite verkleinern, wenn es mindestens 80 % der Breitengröße bleibt
  const land = orient === 'landscape';
  const sheets = [...app.querySelectorAll('.sheet')];
  const W = (land ? 1123 : 794) - 2 * 38, H = (land ? 794 : 1123) - 2 * 38; // CSS-Pixel
  const w = Math.max(0, ...sheets.map(s => s.offsetWidth));
  const h = sheets.reduce((a, s) => a + s.offsetHeight, 0);
  if (w && h) {
    const fitW = W / w, fitOne = Math.min(fitW, H / h);
    const z = fitOne >= 0.8 * fitW ? fitOne : fitW;
    if (z < 1) app.style.zoom = z.toFixed(3);
  }
  // Seitenformat für diesen Ausdruck: die Regel aus style.css (quer) wird durch eine später eingefügte Regel überschrieben
  const pageStyle = document.createElement('style');
  pageStyle.textContent = `@media print{@page{size:A4 ${orient};margin:10mm}}`;
  document.head.append(pageStyle);
  addEventListener('afterprint', () => { app.style.zoom = ''; pageStyle.remove(); }, { once: true });
  window.print();
}

// PDF = Druckvorschau des Browsers: Der Browser druckt sein eigenes Druckbild, also genau das, was du siehst.
// Auf dem Handy speicherst oder teilst du es dort (Safari: Teilen-Symbol, Chrome: „Als PDF speichern“).
// PDF aus dem Bild der angezeigten Blätter (html2canvas + jsPDF, nur bei Bedarf geladen).
// Jedes Blatt wird eine Seite. Die Bibliotheken liegen in static/, nichts wird von fremden Servern geladen.
const libs = {};
function loadLib(name, src) {
  if (!libs[name]) libs[name] = new Promise((ok, no) => {
    const s = Object.assign(document.createElement('script'), { src });
    s.onload = ok;
    s.onerror = () => { delete libs[name]; s.remove(); no(new Error('Die PDF-Bibliothek konnte nicht geladen werden. Bitte Seite neu laden.')); };
    document.head.append(s);
  });
  return libs[name];
}
// Seiten füllen: ganze Abschnitte zusammen, ein zu hoher Abschnitt wird geteilt
function layoutPages(cans, PW, PH, one = false) {
  const GAP = 12; // CSS-Pixel zwischen den Abschnitten
  const Wmax = Math.max(...cans.map(c => c.width / 2));
  const Htot = cans.reduce((a, c) => a + c.height / 2, 0) + GAP * (cans.length - 1);
  const fitW = Math.min(1, PW / Wmax), fitOne = Math.min(fitW, PH / Htot); // nie größer als 100 %
  const scale = one ? fitOne : fitOne >= 0.8 * fitW ? fitOne : fitW; // pt je CSS-Pixel; one: alles auf eine Seite
  const cap = one ? Infinity : PH / scale;
  const pages = []; let page = [], used = 0;
  const newPage = () => { if (page.length) pages.push({ segs: page, h: used }); page = []; used = 0; };
  cans.forEach((c, i) => {
    let sy = 0, rem = c.height / 2;
    while (rem > 0) {
      if (cap - used <= 0) newPage();
      const take = Math.min(rem, cap - used);
      page.push({ c, sy: sy * 2, sh: take * 2, dy: used });
      used += take; sy += take; rem -= take;
      if (rem > 0) newPage();
    }
    if (i < cans.length - 1 && used + GAP <= cap) used += GAP;
  });
  newPage();
  return { Wmax, scale, pages };
}
function pageCanvas(Wmax, pg) {
  const pc = document.createElement("canvas");
  pc.width = Math.round(Wmax * 2); pc.height = Math.round(pg.h * 2);
  const ctx = pc.getContext("2d"); ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, pc.width, pc.height);
  pg.segs.forEach(sg => ctx.drawImage(sg.c, 0, sg.sy, sg.c.width, sg.sh, 0, sg.dy * 2, sg.c.width, sg.sh));
  return pc;
}
async function sheetsPdf(sheets = [...app.querySelectorAll(".sheet")]) {
  await loadLib("h2c", "static/html2canvas.min.js");
  await loadLib("jspdf", "static/jspdf.umd.min.js");
  const { jsPDF } = window.jspdf;
  if (!sheets.length) throw new Error("Bitte mindestens ein Blatt auswählen.");
  // Abschnitte: Ranglisten (hochkant) und Scorekarten (quer) getrennt
  const rank = [], cards = [], all = [];
  // Der Team-Balken ist ein innerer Schatten. Der Bildrenderer malt ihn über die ganze Zelle, deshalb wird er in der Kopie zum linken Rand.
  // Team-Balken (innerer Schatten an den Team-Zellen) werden zum linken Rand. Andere Schatten, etwa die orange Umrandung der Platzierung, entfallen.
  const keepBars = (orig, clone) => {
    const oo = [orig, ...orig.querySelectorAll("*")], cc = [clone, ...clone.querySelectorAll("*")];
    oo.forEach((o, i) => {
      const bs = getComputedStyle(o).boxShadow;
      if (!cc[i] || !/inset/.test(bs)) return;
      cc[i].style.boxShadow = "none";
      const m = bs.match(/rgba?\([^)]*\)/);
      if (m && o.classList.contains("sdcell")) cc[i].style.borderLeft = "5px solid " + m[0];
    });
  };
  const addUnit = async (els) => {
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:absolute;left:-10000px;top:0;width:max-content;background:#fff;padding:16px";
    const art = document.createElement("article");
    art.className = "sheet";
    art.style.cssText = "border:0;box-shadow:none;padding:0;margin:0;overflow:visible;width:" + (els.some(e => e.classList.contains("cardsec")) ? "max-content" : "740px"); // Ranglisten umbrechen auf Hochkant-Breite
    for (const el of els) { const c = el.cloneNode(true); keepBars(el, c); c.querySelectorAll(".scroll").forEach(e => { e.style.overflow = "visible"; }); c.querySelectorAll(".card-table th:first-child").forEach(e => { e.style.position = "static"; }); art.append(c); }
    wrap.append(art);
    document.body.append(wrap);
    try {
      const img = await window.html2canvas(art, { scale: 2, backgroundColor: "#ffffff", logging: false, useCORS: true });
      (els.some(e => e.classList.contains("cardsec")) ? cards : rank).push(img);
      all.push(img);
    } finally { wrap.remove(); }
  };
  for (const s of sheets) {
    let pending = [];
    for (const el of [...s.children]) {
      if (/^H[1-3]$/.test(el.tagName)) { pending.push(el); continue; } // Überschriften am folgenden Abschnitt
      await addUnit([...pending, el]); pending = [];
    }
    if (pending.length) await addUnit(pending);
  }
  // Matchplay (1 gegen 1, ohne Teamzeile): Rangliste und Scorekarten zusammen auf eine Seite
  const onepage = sheets.some(s => s.querySelector(".cardsec") && !s.querySelector("tr.teamrow"));
  const parts = [];
  if (onepage) parts.push({ land: true, ...layoutPages(all, 841.89 - 40, 595.28 - 40, true) });
  else {
  if (rank.length) parts.push({ land: false, ...layoutPages(rank, 595.28 - 40, 841.89 - 40) });
  if (cards.length) parts.push({ land: true, ...layoutPages(cards, 841.89 - 40, 595.28 - 40) });
  }
  let doc = null;
  for (const part of parts) {
    const orient = part.land ? "landscape" : "portrait";
    part.pages.forEach(pg => {
      if (!doc) doc = new jsPDF({ unit: "pt", format: "a4", orientation: orient, compress: true });
      else doc.addPage("a4", orient);
      const PW = part.land ? 841.89 - 40 : 595.28 - 40;
      const w = part.Wmax * part.scale, h = pg.h * part.scale;
      doc.addImage(pageCanvas(part.Wmax, pg).toDataURL("image/jpeg", 0.92), "JPEG", 20 + (PW - w) / 2, 20, w, h);
    });
  }
  return doc;
}

// Teilt das PDF über das Teilen-Menü des Handys, sonst als Download
async function sharePdf(doc, name) {
  const file = new File([doc.output('blob')], name, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); }
    catch (e) { if (e.name !== 'AbortError') throw new Error('Das PDF konnte nicht geteilt werden. Bitte tippe noch einmal.'); }
    return;
  }
  const u = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: u, download: name });
  document.body.append(a); a.click(); a.remove();
}

async function printView(pg, id) {
  const now = new Date().toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  const total = await api('total/' + (await api('rounds/' + id)).code);
  const days = await Promise.all(total.days.filter(d => d.state !== 'draft').map(async d => ({ ...d, st: await api('live/' + d.code) })));
  if (pg !== page) return;
  const many = total.days.length > 1, pick = new Set([...days.map(d => d.id), ...(many && (total.netto || total.brutto || total.eclectic) ? ['total'] : [])]);
  Theme.apply(total.theme);

  const table = (head, rows) => `<table class="rank"><thead><tr>${head.map(([t, n]) => `<th${n ? ' class="n"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${head[i][1] ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const classes = (title, rows, groups, head, row, pick = () => new Map()) => byClass(rows, groups).map(([t, list, won = pick(list)]) => `<section><h3>${groups && t ? esc(t) : title + (t ? ', ' + esc(t) : '')}</h3>${table(head, list.map(r => row(r, medalIcon(won.get(r)))))}</section>`).join('');
  const sheet = (title, sub, final, host, body) => `<article class="sheet"><header class="sheethead"><div><h1>${esc(total.name)}</h1><h2>${title}</h2><p>${sub}<br>${final ? 'Endstand' : 'Zwischenstand'}, erstellt am ${esc(now)}${host ? `<br>Organisator: ${esc(host.name)}` : ''}</p></div>${logoImg(total.logo)}</header>${body}</article>`;

  function dayBody(st) {
    const b = st.board;
    if (b.type === 'match') return cupBoard(st.cup, st.finished) + holeTable(b, st.cupNames) + table([['Flight'], ['Team / Spieler'], ['Ergebnis'], ['Team / Spieler'], ['Löcher', 1]], b.matches.map(m => { const [x, y] = sideColors(m), name = (n, c, win) => `${sideDot(c)}${win ? `<strong>${esc(n)}</strong>` : esc(n)}`; return [m.flight2 ? `${m.flight} : ${m.flight2}` : m.flight, name(m.a, x, m.leader > 0), `<strong class="chip ${m.leader ? `sd-${esc(m.leader > 0 ? x : y)}` : 'as'}">${m.leader > 0 ? '‹ ' : ''}${esc(m.status)}${m.leader < 0 ? ' ›' : ''}</strong>`, name(m.b, y, m.leader < 0), m.thru]; })) + matchCards(b);
    const side = (key, title) => {
      if (!b[key]) return '';
      const skins = b.type === 'skins', stroke = ((key === 'brutto' && b.grossType) || b.type) === 'stroke';
      return classes(title, skins ? b[key].rows : b[key], key === 'netto' && st.groups,
        [['Pl.'], ['Name'], ['Flight', 1], ...(key === 'netto' || st.string ? [['Vorgabe', 1]] : []), ['Löcher', 1], ...(stroke ? [['zu Par', 1]] : []), [b.label || (stroke ? 'Schläge' : skins ? 'Skins' : 'Punkte'), 1], ...(stroke && key === 'brutto' ? [['Gesamt', 1]] : [])],
        (r, medal) => [place(r), `${medal}${classTag(r.nc)} <strong>${esc(r.name)}</strong> ${(r.cup || []).map(t => cupTag(t, st.cupNames)).filter(Boolean).join(' ')}`, r.flight, ...(key === 'netto' || st.string ? [esc(r.ph)] : []), r.thru || '–', ...(stroke ? [r.thru && !r.nr ? parMark(r.toPar) : '–'] : []), `<strong>${r.show !== undefined ? esc(r.show) : r.nr ? 'gestr.' : !r.thru ? '–' : stroke ? r.total : r.points}</strong>`, ...(stroke && key === 'brutto' ? [`<strong>${r.nr || !r.thru ? '–' : r.points}</strong>`] : [])], !st.single ? undefined : key === 'netto' ? medals : gold);
    };
    const typeOf = k => (k === 'brutto' && b.grossType) || b.type;
    return (st.single ? winners(b, st.groups, st.finished, r => typeOf(b.brutto?.includes(r) ? 'brutto' : 'netto') === 'stroke' ? shots(r.total, r.toPar) : r.points, st.noDouble) : '') + side('brutto', b.title || b.label ? b.title || 'Rangliste' : 'Brutto') + side('netto', b.title || (b.label ? 'Rangliste' : 'Netto')) + (b.note ? `<p class="mute">${esc(b.note)}</p>` : '') + partTables(b.parts, typeOf('netto') === 'stroke', st.cupNames, st.played.length / 2) + cupBoard(st.cup, st.finished) + cupBoard(st.flightCup, st.finished, 'Flight gegen Flight') + tieNote(st.tiebreak);
  }
  function totalBody() {
    const sum = r => shots(Object.values(r.shots).reduce((a, b) => a + b, 0) - (r.dropped ? (r.shots[r.dropped] || 0) : 0), r.sort), isStroke = k => total[k].type === 'stroke';
    const side = (key, title) => {
      const b = total[key];
      if (!b) return '';
      return classes(title, b.rows, key === 'netto' && total.groups, [['Pl.'], ['Name'], ...b.days.map(n => ['Tag ' + n, 1]), ['Gesamt', 1], ...(key === 'brutto' && isStroke(key) ? [['Brutto-Punkte', 1]] : [])],
        (r, medal) => [place(r), `${medal}${classTag(r.nc)} <strong>${esc(r.name)}</strong> ${(r.cup || []).map(t => cupTag(t, total.cupNames)).filter(Boolean).join(' ')}`, ...b.days.map(n => r.days[n] === undefined ? '–' : r.days[n] === null ? 'gestr.' : r.dropped === n ? `<s>${isStroke(key) ? r.shots[n] : r.days[n]}</s>` : isStroke(key) ? r.shots[n] : r.days[n]), `<strong>${!r.thru || r.nr ? '–' : isStroke(key) ? sum(r) : r.sort}</strong>`, ...(key === 'brutto' && isStroke(key) ? [`<strong>${!r.thru || r.nr ? '–' : r.gpts}</strong>`] : [])], key === 'netto' ? medals : gold);
    };
    return eclecticTable(total.eclectic, true) + holeTotal(total.holes, total.cupNames) + winners(total, total.groups, total.state === 'done', r => isStroke(total.brutto?.rows.includes(r) ? 'brutto' : 'netto') ? sum(r) : r.sort, total.noDouble) + side('brutto', 'Brutto gesamt') + side('netto', 'Netto gesamt') + cupBoard(total.cup, total.state === 'done', 'Teamwertung gesamt') + cupBoard(total.flightCup, total.state === 'done', 'Flight gegen Flight gesamt') + tieNote(total.tiebreak);
  }

  const printTitle = () => `${total.name} ${pick.size === 1 && pick.has('total') ? 'Gesamtwertung' : 'Ergebnisse'}`;

  function show() {
    const box = (id, t) => `<label class="check"><input type="checkbox" data-change="pick" data-id="${id}"${pick.has(id) ? ' checked' : ''}><span>${t}</span></label>`;
    draw(`<div class="noprint"><h1>PDF und Drucken</h1>${days.length ? `${many ? `<div class="card sand"><h3>Was soll enthalten sein?</h3>${days.map(d => box(d.id, `Tageswertung Tag ${d.nr}, ${fdate(d.date)}, ${esc(d.course)}`)).join('')}${total.netto || total.brutto || total.eclectic ? box('total', 'Gesamtwertung') : ''}</div>` : ''}
      <div class="row"><button data-act="pdf"${pick.size ? '' : ' disabled'} data-wait>Als PDF teilen</button><button class="sec" data-act="print"${pick.size ? '' : ' disabled'}>Drucken (Computer)</button><a class="btn sec" href="#/turnier/${esc(id)}">Zurück zum Turnier</a></div>${printHelp}` : '<p>Es gibt noch keine Ergebnisse. Sobald das Turnier gestartet ist, kannst du die Ranglisten hier speichern und drucken.</p>'}</div>
    ${pick.has('total') ? sheet('Gesamtwertung', `${fdate(total.days[0].date)} bis ${fdate(total.days.at(-1).date)}, ${total.days.length} Tage`, total.state === 'done', total.host, totalBody()) : ''}
    ${days.filter(d => pick.has(d.id)).map(d => sheet(many ? `Tageswertung Tag ${d.nr}` : 'Ergebnisse', `${fdate(d.date)}, ${esc(d.course)}, ${esc(d.st.format)}`, d.st.finished, d.st.host, dayBody(d.st))).join('')}`);
  }
  Object.assign(acts, {
    pick: el => { pick[el.checked ? 'add' : 'delete'](el.dataset.id); show(); },
    print: () => printPage(printTitle()),
    pdf: async () => { // PDF aus dem Bild der angezeigten Blätter, damit es genauso aussieht wie auf dem Bildschirm
      await sharePdf(await sheetsPdf(), printTitle().replace(/[\\/:*?"<>|]/g, ' ') + '.pdf');
    },
  });
  show();
}

// Startliste eines Turniertages zum Aushängen, nach Startzeit sortiert. Ohne HCPI und E-Mail: Dafür gilt die Einwilligung der Spieler nicht.
// Kaderliste: alle Spieler vom besten zum schlechtesten HCPI, getrennt nach Nettoklassen mit Trennlinie, dazu Wertung und Team
// Hund im Flight: "(Hundename) spielt mit" hinter dem Namen, nur auf Kader- und Startliste (nicht Scorekarte, nicht Ergebnisse)
const dogSuffix = q => q && q.hund ? ` <span class="mute">(🐕 ${q.dog ? esc(q.dog) + ' ' : ''}spielt mit)</span>` : '';
const dogWa = q => q && q.hund ? ` (🐕 ${q.dog ? q.dog + ' ' : ''}spielt mit)` : '';

async function squadList(pg, id) {
  const d = await api('rounds/' + id);
  if (pg !== page) return;
  const r = d.round, many = d.days.length > 1, classes = r.netClasses && d.groups, host = d.squad.find(p => p.host);
  const people = d.squad.filter(p => !(p.host && d.hostOut));
  const sorted = people.filter(p => !p.pending).sort((a, b) => (a.hi ?? 0) - (b.hi ?? 0) || byLast(a).localeCompare(byLast(b), 'de'));
  const open = people.filter(p => p.pending);
  // Abschnitte in der Reihenfolge der Ranglisten: Damen A bis C, Herren A bis C, gemeinsam A bis C
  const parts = classes ? ['WA', 'WB', 'WC', 'MA', 'MB', 'MC', 'A', 'B', 'C', 'N'].map(k => [k, sorted.filter(p => d.groups.map[p.id] === k)]).filter(x => x[1].length) : [['', sorted]];
  const one = v => (v < 0 ? '+' : '') + Math.abs(v).toFixed(1).replace('.', ','); // HCPI immer mit Nachkommastelle
  const how = !classes ? 'Ohne Nettoklassen: alle Spieler in einer Liste.' : r.netLimits ? `Feste HCPI-Grenzen: Netto A bis ${one(r.netLimits[0])}${r.netLimits[1] !== undefined ? `, Netto B bis ${one(r.netLimits[1])}` : ''}, wer genau auf der Grenze liegt, gehört zur besseren Klasse.`
    : (r.netCount || 3) === 1 ? 'Eine Nettoklasse: alle Spieler spielen in Netto A.' : `Automatisch: ${(r.netCount || 3) === 2 ? 'zwei' : 'drei'} etwa gleich große Gruppen nach HCPI, gleicher HCPI immer in derselben Klasse.`;
  let nr = 0;
  const row = p => `<tr><td class="n">${++nr}</td><td><strong>${tIcon(p)}${esc(byLast(p))}</strong>${dogSuffix(p)}${p.host ? ' <small class="mute">Organisator</small>' : ''}</td><td class="n">${p.pending || p.hi == null ? '–' : one(p.hi)}</td><td>${p.pending ? '–' : p.gender === 'W' ? 'Damen' : 'Herren'}</td>${classes ? `<td>${classTag(d.groups.map[p.id]) || '–'}</td>` : ''}${d.cup ? `<td>${cupTag(d.cup.map[p.id], d.cup.names) || '–'}</td>` : ''}</tr>`;
  const cols = 4 + !!classes + !!d.cup;
  const head = `<tr><th class="n">Nr.</th><th>Name</th><th class="n">HCPI</th><th>Wertung</th>${classes ? '<th>Klasse</th>' : ''}${d.cup ? '<th>Team</th>' : ''}</tr>`;
  Theme.apply(r.theme);
  draw(`<div class="noprint"><h1>Kaderliste</h1>${people.length ? '' : '<p>Noch ist niemand im Kader.</p>'}<div class="row">${people.length ? '<button data-act="print">Als PDF speichern oder drucken</button>' : ''}<a class="btn sec" href="#/turnier/${esc(id)}">Zurück zum Turnier</a></div>${people.length ? printHelp : ''}</div>
  ${people.length ? `<article class="sheet"><header class="sheethead"><div><h1>${esc(r.name)}</h1><h2>Kaderliste nach HCPI</h2><p>${many ? `${fdate(d.days[0].date)} bis ${fdate(d.days.at(-1).date)}` : `${fdate(r.date)}, ${esc(r.course.name)}`}<br>${people.length} Spieler${host ? `<br>Organisator: ${esc(host.name)}` : ''}</p></div>${logoImg(r.logo)}</header>
    <p>${how}</p>
    <table class="squadlist"><thead>${head}</thead>${parts.map(([k, list]) => `<tbody class="cls">${k ? `<tr class="clshead"><th colspan="${cols}">${classTag(k)} ${esc(d.groups.labels[k] || '')}, ${list.length} Spieler</th></tr>` : ''}${list.map(row).join('')}</tbody>`).join('')}
    ${open.length ? `<tbody class="cls"><tr class="clshead"><th colspan="${cols}">Noch ohne HCPI, meldet sich per Link an</th></tr>${open.map(row).join('')}</tbody>` : ''}</table>
    ${d.cup ? `<p class="mute" style="margin-top:12px">Teams: ${d.cup.names.map((n, i) => `${cupTag(i, d.cup.names)} ${Object.values(d.cup.map).filter(t => t === i).length} Spieler`).join(', ')}</p>` : ''}</article>` : ''}`);
  acts.print = () => printPage(`${r.name} Kaderliste`);
}

async function startList(pg, id) {
  const d = await api('rounds/' + id);
  if (pg !== page) return;
  const r = d.round, f = me.formats[r.format], many = d.days.length > 1, host = d.squad.find(p => p.host);
  const list = r.flights.map((x, i) => ({ ...x, nr: i + 1, ...d.status[i] })).sort((a, b) => (a.start.time || '99').localeCompare(b.start.time || '99') || a.start.tee - b.start.tee || a.nr - b.nr);
  const timed = list.some(x => x.start.time), teams = f.team && !(r.teamSize >= 3), oneBall = f.kind === 'oneball', tee = p => teeLabel(r.course.tees.find(t => t.id === p.tee)?.name);
  // HCPI je Spieler mit einer Nachkommastelle, wie in der Kaderliste
  const hi1 = v => v == null ? '–' : (v < 0 ? '+' : '') + Math.abs(v).toFixed(1).replace('.', ',');
  // Vorgabe je Spieler, bei einem Ball im Team eine gemeinsame
  const ph = (x, p, j) => {
    if (f.gross) return '';
    if (!oneBall) return `<td class="n">${x.units[j] ? hcp(x.units[j].ph) : '–'}</td>`;
    const mates = x.players.filter(q => q.team === p.team), nr = [...new Set(x.players.map(q => q.team))].indexOf(p.team);
    return mates[0] === p ? `<td class="n" rowspan="${mates.length}">${x.units[nr] ? hcp(x.units[nr].ph) : '–'}</td>` : '';
  };
  const row = (x, p, j) => `<tr>${j ? '' : `${timed ? `<td class="time" rowspan="${x.players.length}">${esc(x.start.time || '–')}</td>` : ''}<td class="time" rowspan="${x.players.length}">${x.start.tee}</td><td class="n" rowspan="${x.players.length}">${x.nr}</td>`}<td>${tIcon(d.squad.find(q => q.id === p.id) || {})}${classes && d.groups.map[p.id] ? classTag(d.groups.map[p.id]) + ' ' : ''}<strong>${esc(byLast(p.last ? p : d.squad.find(q => q.id === p.id) || { last: p.name }))}</strong>${dogSuffix(d.squad.find(q => q.id === p.id))}</td>${d.cup ? `<td>${marks(p) || '–'}</td>` : ''}${teams ? `<td>Team ${p.team}</td>` : ''}<td>${tee(p)}</td><td class="n">${hi1(d.squad.find(q => q.id === p.id)?.hi)}</td>${ph(x, p, j)}</tr>`;
  // Nettoklasse und Team der Teamwertung, mit Erklärung über der Liste
  const classes = r.netClasses && d.groups, marks = p => d.cup ? cupTag(d.cup.map[p.id], d.cup.names) : '';
  const legend = () => classes || d.cup ? `<p class="marks">${classes ? Object.entries(d.groups.labels).filter(([k]) => Object.values(d.groups.map).includes(k)).map(([k, t]) => `<span class="m">${classTag(k)} ${esc(t)}</span>`).join(' ') : ''}${classes && d.cup ? '<br>' : ''}${d.cup ? `Teamwertung: ${d.cup.names.map((n, i) => cupTag(i, d.cup.names)).join(' ')}` : ''}</p>` : '';
  // Startliste als Text für die WhatsApp-Gruppe: Namen, Flights und Startzeiten, wie auf dem Ausdruck ohne Vorgaben
  const full = p => { const q = p.last ? p : d.squad.find(x => x.id === p.id) || { last: p.name }; return tIcon(d.squad.find(x => x.id === p.id) || {}) + waPre(p) +[q.first, q.last].filter(Boolean).join(' ') + dogWa(d.squad.find(x => x.id === p.id)) + waMarks(p); };
  // Kennzeichen im WhatsApp-Text: 🔵 A  Anna Müller · Team Gelb, dann ein Spieler je Zeile
  const DOT = { A: '🔵', B: '🟢', C: '🟠' }, waLines = !!(classes || d.cup);
  const waPre = p => { const k = classes && d.groups.map[p.id]; return k ? `${DOT[k.slice(-1)] || ''} ${k.slice(-1)}  ` : ''; };
  const waMarks = p => { const t = d.cup && d.cup.names[d.cup.map[p.id]]; return t ? ` · ${t.name}` : ''; };
  const waLegend = () => classes ? '\n' + Object.entries(d.groups.labels).filter(([k]) => Object.values(d.groups.map).includes(k)).map(([k, t]) => `${DOT[k.slice(-1)] || ''} ${t}`).join('\n') : '';
  const waText = () => `⛳ *Startliste: ${r.name}*${many ? ` (Tag ${d.nr})` : ''}
📅 ${fdate(r.date)}, ${r.course.name}${waLegend()}

${list.map(x => `*Flight ${x.nr}*${startText(x.start, ', ')}\n${teams ? [...new Set(x.players.map(p => p.team))].map(t => `Team ${t}:${waLines ? '\n' : ' '}${x.players.filter(p => p.team === t).map(full).join(waLines ? '\n' : ', ')}`).join(r.scoring === 'match' ? '\ngegen ' : '\n') : x.players.map(full).join(waLines ? '\n' : ', ')}`).join('\n\n')}

Bitte seid rechtzeitig an eurem Tee. Mit eingeschalteten Benachrichtigungen erinnert euch Foremat eine Stunde und 15 Minuten vor eurem Start:
${shareLink('e', d.invite)}`;
  let wa = false;
  const waBox = () => wa ? `<div class="watext card sand" style="margin-top:16px"><h3>Startliste für WhatsApp</h3><p>${esc(waText())}</p><div class="row"><button data-act="waCopy">Text kopieren</button><a class="btn sec" href="https://wa.me/?text=${encodeURIComponent(waText())}" target="_blank" rel="noopener">In WhatsApp öffnen</a></div></div>` : '';
  Theme.apply(r.theme);
  draw(`<div class="noprint"><h1>Startliste</h1>${list.length ? '' : '<p>Es sind noch keine Flights eingeteilt.</p>'}<div class="row">${list.length ? '<button data-act="print">Als PDF speichern oder drucken</button>' : ''}${list.length ? '<button data-act="pdf" data-wait>Als PDF teilen</button>' : ''}${list.length ? '<button class="sec" data-act="wa">Per WhatsApp teilen</button>' : ''}<a class="btn sec" href="#/turnier/${esc(id)}">Zurück zum Turnier</a></div><div id="wa"></div>${list.length ? printHelp : ''}</div>
  ${list.length ? `<article class="sheet"><header class="sheethead"><div><h1>${esc(r.name)}</h1><h2>Startliste${many ? ` Tag ${d.nr}` : ''}</h2><p>${fdate(r.date)}, ${esc(r.course.name)}<br>${esc(r.formatName || f.name)}${host ? `<br>Organisator: ${esc(host.name)}` : ''}</p></div>${logoImg(r.logo)}</header>
    ${legend()}<table class="starts"><thead><tr>${timed ? '<th>Tee Time</th>' : ''}<th>Tee</th><th class="n">Flight</th><th>Name</th>${d.cup ? '<th>Teamwertung</th>' : ''}${teams ? '<th>Team</th>' : ''}<th>Abschlag</th><th class="n">HCPI</th>${f.gross ? '' : '<th class="n">SpVg</th>'}</tr></thead>${list.map(x => `<tbody>${x.players.map((p, j) => row(x, p, j)).join('')}</tbody>`).join('')}</table></article>` : ''}`);
  acts.print = () => printPage(`${r.name} Startliste${many ? ` Tag ${d.nr}` : ''}`, 'portrait');
  // PDF wie bei den Ergebnissen: aus dem Bild des Blattes, damit es auf dem Handy geteilt werden kann
  acts.pdf = async () => {
    const name = `${r.name} Startliste${many ? ` Tag ${d.nr}` : ''}`.replace(/[\\/:*?"<>|]/g, ' ') + '.pdf';
    await sharePdf(await sheetsPdf(), name);
  };
  acts.wa = () => { wa = !wa; $('#wa').innerHTML = waBox(); $('#wa').scrollIntoView({ block: 'nearest' }); };
  acts.waCopy = () => copy(waText(), 'Startliste kopiert. Jetzt in WhatsApp einfügen.');
}
