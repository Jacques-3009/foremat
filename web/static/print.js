'use strict';
// Druckansicht: Tageswertungen und Gesamtwertung auf A4, zum Drucken oder Speichern als PDF. Nutzt die Helfer aus app.js.
// Drucken kann nur der Organisator des Turniers (und der Admin): Beide Ansichten laden zuerst rounds/ID, das gibt der Server nur ihnen.
const printHelp = '<p class="mute" style="margin-top:12px">Es öffnet sich der Druckdialog. Wähle dort als Drucker „Als PDF speichern“ oder deinen Drucker. Auf dem iPhone tippst du in der Vorschau auf Teilen und dann auf „In Dateien sichern“.</p><h2>Vorschau</h2>';
// der Seitentitel wird zum vorgeschlagenen Dateinamen
async function printPage(title) {
  document.title = title.replace(/[\\/:*?"<>|]/g, ' ');
  await Promise.all([...app.querySelectorAll('.sheet img')].map(i => i.decode().catch(() => {})));
  window.print();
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

  // Das PDF wird schon beim Anzeigen erstellt. Beim Tippen ruft der Button nur noch Teilen auf:
  // iPhone/Safari erlaubt das Teilen-Fenster nur direkt nach dem Tippen, nicht nach einem Server-Aufruf.
  let pdfCache = null; // { html, file: Promise<File> }
  const pdfTitle = () => `${total.name} ${pick.size === 1 && pick.has('total') ? 'Gesamtwertung' : 'Ergebnisse'}`;
  const pdfHtml = () => [...app.querySelectorAll('.sheet')].map(e => e.outerHTML).join('');
  function pdfFile(html) {
    if (pdfCache?.html === html) return pdfCache.file;
    const file = (async () => {
      const r = await fetch(`api.php?p=pdf/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': load('token', '') }, body: JSON.stringify({ html, title: pdfTitle() }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'Das PDF konnte nicht erstellt werden.');
      return new File([await r.blob()], `${total.name}.pdf`.replace(/[\\/:*?"<>|]/g, ' '), { type: 'application/pdf' });
    })();
    file.catch(() => { if (pdfCache?.file === file) pdfCache = null; });
    pdfCache = { html, file };
    return file;
  }

  function show() {
    const box = (id, t) => `<label class="check"><input type="checkbox" data-change="pick" data-id="${id}"${pick.has(id) ? ' checked' : ''}><span>${t}</span></label>`;
    draw(`<div class="noprint"><h1>PDF und Drucken</h1>${days.length ? `${many ? `<div class="card sand"><h3>Was soll enthalten sein?</h3>${days.map(d => box(d.id, `Tageswertung Tag ${d.nr}, ${fdate(d.date)}, ${esc(d.course)}`)).join('')}${total.netto || total.brutto || total.eclectic ? box('total', 'Gesamtwertung') : ''}</div>` : ''}
      <div class="row"><button data-act="pdf"${pick.size ? '' : ' disabled'} data-wait>PDF erstellen und teilen</button><button class="sec" data-act="print"${pick.size ? '' : ' disabled'}>Drucken (Computer)</button><a class="btn sec" href="#/turnier/${esc(id)}">Zurück zum Turnier</a></div>${printHelp}` : '<p>Es gibt noch keine Ergebnisse. Sobald das Turnier gestartet ist, kannst du die Ranglisten hier speichern und drucken.</p>'}</div>
    ${pick.has('total') ? sheet('Gesamtwertung', `${fdate(total.days[0].date)} bis ${fdate(total.days.at(-1).date)}, ${total.days.length} Tage`, total.state === 'done', total.host, totalBody()) : ''}
    ${days.filter(d => pick.has(d.id)).map(d => sheet(many ? `Tageswertung Tag ${d.nr}` : 'Ergebnisse', `${fdate(d.date)}, ${esc(d.course)}, ${esc(d.st.format)}`, d.st.finished, d.st.host, dayBody(d.st))).join('')}`);
    const html = pdfHtml();
    if (html) pdfFile(html).catch(() => {}); // vorbereiten; Fehler zeigt erst der Button
  }
  Object.assign(acts, {
    pick: el => { pick[el.checked ? 'add' : 'delete'](el.dataset.id); show(); },
    print: () => printPage(`${total.name} ${pick.size === 1 && pick.has('total') ? 'Gesamtwertung' : 'Ergebnisse'}`),
    pdf: async () => { // PDF kommt vom Vorrat; Teilen-Fenster direkt nach dem Tippen
      const html = pdfHtml();
      if (!html) throw new Error('Bitte mindestens ein Blatt auswählen.');
      const file = await pdfFile(html);
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: file.name }); }
        catch (e) { if (e.name !== 'AbortError') throw new Error('Das PDF konnte nicht geteilt werden. Bitte tippe noch einmal.'); }
        return;
      }
      const u = URL.createObjectURL(file);
      if (!window.open(u, '_blank')) location.href = u;
    },
  });
  show();
}

// Startliste eines Turniertages zum Aushängen, nach Startzeit sortiert. Ohne HCPI und E-Mail: Dafür gilt die Einwilligung der Spieler nicht.
// Kaderliste: alle Spieler vom besten zum schlechtesten HCPI, getrennt nach Nettoklassen mit Trennlinie, dazu Wertung und Team
// Hund im Flight: "(Hundename) spielt mit" hinter dem Namen, nur auf Kader- und Startliste (nicht Scorekarte, nicht Ergebnisse)
const dogSuffix = q => q && q.dog && q.transport === 'hund' ? ` <span class="mute">(🐕 ${esc(q.dog)} spielt mit)</span>` : '';
const dogWa = q => q && q.dog && q.transport === 'hund' ? ` (🐕 ${q.dog} spielt mit)` : '';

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
  // Vorgabe je Spieler, bei einem Ball im Team eine gemeinsame
  const ph = (x, p, j) => {
    if (f.gross) return '';
    if (!oneBall) return `<td class="n">${x.units[j] ? hcp(x.units[j].ph) : '–'}</td>`;
    const mates = x.players.filter(q => q.team === p.team), nr = [...new Set(x.players.map(q => q.team))].indexOf(p.team);
    return mates[0] === p ? `<td class="n" rowspan="${mates.length}">${x.units[nr] ? hcp(x.units[nr].ph) : '–'}</td>` : '';
  };
  const row = (x, p, j) => `<tr>${j ? '' : `${timed ? `<td class="time" rowspan="${x.players.length}">${esc(x.start.time || '–')}</td>` : ''}<td class="time" rowspan="${x.players.length}">${x.start.tee}</td><td class="n" rowspan="${x.players.length}">${x.nr}</td>`}<td>${tIcon(d.squad.find(q => q.id === p.id) || {})}${classes && d.groups.map[p.id] ? classTag(d.groups.map[p.id]) + ' ' : ''}<strong>${esc(byLast(p.last ? p : d.squad.find(q => q.id === p.id) || { last: p.name }))}</strong>${dogSuffix(d.squad.find(q => q.id === p.id))}</td>${d.cup ? `<td>${marks(p) || '–'}</td>` : ''}${teams ? `<td>Team ${p.team}</td>` : ''}<td>${tee(p)}</td>${ph(x, p, j)}</tr>`;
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
  draw(`<div class="noprint"><h1>Startliste</h1>${list.length ? '' : '<p>Es sind noch keine Flights eingeteilt.</p>'}<div class="row">${list.length ? '<button data-act="print">Als PDF speichern oder drucken</button>' : ''}${list.length ? '<button class="sec" data-act="wa">Per WhatsApp teilen</button>' : ''}<a class="btn sec" href="#/turnier/${esc(id)}">Zurück zum Turnier</a></div><div id="wa"></div>${list.length ? printHelp : ''}</div>
  ${list.length ? `<article class="sheet"><header class="sheethead"><div><h1>${esc(r.name)}</h1><h2>Startliste${many ? ` Tag ${d.nr}` : ''}</h2><p>${fdate(r.date)}, ${esc(r.course.name)}<br>${esc(r.formatName || f.name)}${host ? `<br>Organisator: ${esc(host.name)}` : ''}</p></div>${logoImg(r.logo)}</header>
    ${legend()}<table class="starts"><thead><tr>${timed ? '<th>Tee Time</th>' : ''}<th>Tee</th><th class="n">Flight</th><th>Name</th>${d.cup ? '<th>Teamwertung</th>' : ''}${teams ? '<th>Team</th>' : ''}<th>Abschlag</th>${f.gross ? '' : '<th class="n">Vorgabe</th>'}</tr></thead>${list.map(x => `<tbody>${x.players.map((p, j) => row(x, p, j)).join('')}</tbody>`).join('')}</table></article>` : ''}`);
  acts.print = () => printPage(`${r.name} Startliste${many ? ` Tag ${d.nr}` : ''}`);
  acts.wa = () => { wa = !wa; $('#wa').innerHTML = waBox(); $('#wa').scrollIntoView({ block: 'nearest' }); };
  acts.waCopy = () => copy(waText(), 'Startliste kopiert. Jetzt in WhatsApp einfügen.');
}
