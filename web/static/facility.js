'use strict';
// 27-Loch-Anlagen (3 × 9: Schleifen A, B, C). Aus Scorekarte und Spielvorgaben-PDFs entstehen die spielbaren Runden
// A+B, A+C, B+C und die einzelnen Schleifen als eigene Golfplätze (group = Name der Anlage, combo = Runde).
// Die Wertung bleibt dadurch unverändert: Ein Turnier spielt immer genau eine dieser Runden.
const COMBOS = ['AB', 'AC', 'BC', 'A', 'B', 'C'];
const comboLabel = k => k.length === 2 ? `${k[0]}+${k[1]}` : k;
// Fotos und Scans gehen an Claude (nur mit Zugang), PDFs werden im Browser gelesen
const isImage = f => f.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(f.name);
const askClaude = (kind, file) => { const f = new FormData(); f.append('file', file); return api('import/' + kind, { method: 'POST', body: f }); };
// Claude-Antwort in die Form von Importer.loops bringen: nur vollständige Schleifen und Zeilen
const fromClaude = d => {
  const full = a => Array.isArray(a) && a.length === 9 && a.every(v => num(v) !== null);
  const par = ['A', 'B', 'C'].every(L => full(d.par?.[L])) ? { A: d.par.A, B: d.par.B, C: d.par.C } : null;
  const si = {};
  for (const k of ['AB', 'AC', 'BC']) { const o = Object.fromEntries([...k].filter(L => full(d.si?.[k]?.[L])).map(L => [L, d.si[k][L]])); if (Object.keys(o).length) si[k] = o; }
  const lengths = (d.lengths || []).filter(r => ['A', 'B', 'C'].every(L => full(r[L]))).map(r => ({ name: r.name || 'Abschlag', A: r.A, B: r.B, C: r.C }));
  return { par, si, lengths };
};

async function facilityForm(pg, group) {
  const isNew = group === 'neu', name = isNew ? '' : decodeURIComponent(group || '');
  const all = await api('courses');
  if (pg !== page) return;
  const accept = me.claude ? 'application/pdf,image/*' : 'application/pdf';
  const mine = isNew ? [] : all.filter(c => c.group === name);
  if (!isNew && !mine.length) throw new Error('Anlage nicht gefunden.');
  const nine = () => Array(9).fill('');
  const rating = () => ({ cr: '', slope: '', par: '', table: [] });
  S = { name, country: mine[0]?.country || 'DE', region: mine[0]?.region || '', unit: mine[0]?.unit || 'm', par: { A: nine(), B: nine(), C: nine() }, si: { AB: {}, AC: {}, BC: {} },
    tees: [], lenRows: [], files: {}, pending: {}, ids: {}, notes: null };
  // bestehende Runden zurück in die Anlage übersetzen
  for (const c of mine) {
    S.ids[c.combo] = c.id;
    [...c.combo].forEach((L, j) => {
      S.par[L] = c.holes.slice(j * 9, j * 9 + 9).map(h => h.par);
      if (c.combo.length === 2) S.si[c.combo][L] = c.holes.slice(j * 9, j * 9 + 9).map(h => h.si);
    });
    for (const t of c.tees) {
      let x = S.tees.find(o => o.name === t.name && o.gender === (t.gender || ''));
      if (!x) S.tees.push(x = { id: uid(), name: t.name, gender: t.gender || '', len: {}, lenFrom: '', r: {} });
      if (t.lengths?.length) [...c.combo].forEach((L, j) => { x.len[L] = t.lengths.slice(j * 9, j * 9 + 9); });
      x.r[c.combo] = { cr: dec(t.cr), slope: t.slope ?? '', par: t.par ?? '', table: t.table || [] };
    }
  }
  S.use = Object.fromEntries(COMBOS.map(k => [k, isNew || !!S.ids[k]]));
  const fill = () => ['AB', 'AC', 'BC'].forEach(k => [...k].forEach(L => { S.si[k][L] ||= nine(); }));
  fill();
  const fix = t => { COMBOS.forEach(k => { t.r[k] ||= rating(); }); return t; };
  S.tees.forEach(fix);

  const parSum = L => S.par[L].reduce((s, p) => s + (+p || 0), 0);
  // Stroke Index einer einzelnen Schleife: Reihenfolge ihrer Löcher in einer Kombination (1 bis 9)
  const siLoop = L => {
    const v = Object.keys(S.si).map(k => S.si[k][L]).find(a => a?.length === 9 && a.every(x => num(x)));
    if (!v) return null;
    const order = [...v.keys()].sort((a, b) => num(v[a]) - num(v[b])), out = Array(9);
    order.forEach((h, r) => { out[h] = r + 1; });
    return out;
  };
  const rated = (t, k) => { const r = t.r[k]; return !!((num(r.cr) && num(r.slope)) || r.table.length); };
  function missing(k) {
    const parts = [...k];
    if (parts.some(L => S.par[L].some(p => !num(p)))) return 'Par fehlt';
    if (k.length === 2 ? parts.some(L => (S.si[k][L] || []).length !== 9 || S.si[k][L].some(x => !num(x))) : !siLoop(k)) return 'Stroke Index fehlt';
    if (k.length === 2 && new Set(parts.flatMap(L => S.si[k][L].map(num))).size !== 18) return 'Stroke Index doppelt';
    if (!S.tees.some(t => rated(t, k))) return 'keine Spielvorgaben';
    return '';
  }
  const fileState = key => { const f = S.files[key]; return f ? `<p class="file ${f.state}" role="status"><b aria-hidden="true">${{ ok: '✓', part: '!', bad: '✗', wait: '…' }[f.state]}</b><span><strong>${{ ok: 'Gelesen', part: 'Teilweise gelesen', bad: 'Nicht gelesen', wait: 'Wird gelesen' }[f.state]}</strong>${f.text ? ': ' + esc(f.text) : ''}<br><small>${esc(f.name)}</small></span></p>` : ''; };
  const holeHead = parts => parts.map(L => Array.from({ length: 9 }, (_, h) => `<th class="n">${L}${h + 1}</th>`).join('')).join('');

  const teeCard = (t, i) => `<div class="card"><div class="grid small">
    <label>Farbe oder Name<input data-b="tees.${i}.name" value="${esc(t.name)}"></label>
    <label>Für<select data-b="tees.${i}.gender">${opt('', 'alle', t.gender)}${opt('M', 'Herren', t.gender)}${opt('W', 'Damen', t.gender)}</select></label>
    <label>Längen aus der Scorekarte<select data-change="fLen" data-i="${i}">${opt('', Object.keys(t.len).length ? (t.lenFrom ? `aus „${t.lenFrom}“` : 'wie bisher') : 'keine Längen', '')}${S.lenRows.map((r, k) => opt(k, r.name, '-')).join('')}${Object.keys(t.len).length ? opt('x', 'Längen entfernen', '-') : ''}</select></label></div>
    <div class="scroll"><table class="edit"><tr><th>Runde</th><th>Course Rating</th><th>Slope</th><th>Par</th><th>Spielvorgaben</th></tr>
    ${COMBOS.map(k => { const r = t.r[k]; return `<tr><td><strong>${comboLabel(k)}</strong></td>
      <td><input aria-label="Course Rating ${comboLabel(k)}" inputmode="decimal" data-b="tees.${i}.r.${k}.cr" value="${esc(r.cr)}"></td>
      <td><input aria-label="Slope ${comboLabel(k)}" inputmode="numeric" data-b="tees.${i}.r.${k}.slope" value="${esc(r.slope)}"></td>
      <td><input aria-label="Par ${comboLabel(k)}" inputmode="numeric" data-b="tees.${i}.r.${k}.par" value="${esc(r.par)}" placeholder="${[...k].reduce((s, L) => s + parSum(L), 0) || ''}"></td>
      <td>${r.table.length ? `${r.table.length} Zeilen <button class="link del" data-act="fClear" data-i="${i}" data-k="${k}">leeren</button>` : '<span class="mute">keine Tabelle</span>'}</td></tr>`; }).join('')}</table></div>
    <button class="del" data-act="fDelTee" data-i="${i}">Abschlag entfernen</button></div>`;

  const show = () => draw(`<h1>${isNew ? '3 × 9-Loch-Anlage anlegen' : esc(S.name)}</h1>
  <p>Für Anlagen mit drei Schleifen A, B und C. Foremat legt daraus die Runden A+B, A+C und B+C sowie die einzelnen Schleifen als eigene Golfplätze an, jeweils mit eigenem Stroke Index, Course Rating, Slope und Spielvorgaben. Im Turnier wählst du dann die gespielte Runde wie einen normalen Golfplatz.</p>
  <div class="grid"><div class="card sand"><h3>1. Scorekarte</h3><p>Par, Stroke Index je Kombination und Längen der drei Schleifen.</p><label>${me.claude ? 'PDF oder Foto wählen' : 'PDF wählen'}<input type="file" data-change="fScore" accept="${accept}"></label>${fileState('score')}</div>
  <div class="card sand"><h3>2. Spielvorgaben</h3><p>Alle PDFs auf einmal, je Runde eine (A+B, A+C, B+C, A, B, C). Die Runde erkennt Foremat am Text oder am Dateinamen.</p><label>${me.claude ? 'PDFs oder Fotos wählen' : 'PDFs wählen'}<input type="file" multiple data-change="fHcp" accept="${accept}"></label>
    ${Object.keys(S.files).filter(k => k !== 'score').map(k => fileState(k) + (S.pending[k] ? `<label>Zu welcher Runde gehört diese Datei?<select data-change="fAssign" data-k="${esc(k)}">${opt('', 'Bitte wählen', '')}${COMBOS.map(c => opt(c, comboLabel(c), '')).join('')}</select></label>` : '')).join('')}</div></div>
  <p class="mute">${me.claude ? 'Scans, Fotos und PDFs ohne markierbaren Text werden zum Auslesen an Claude (Anthropic) übertragen. PDFs, in denen sich der Text markieren lässt, liest Foremat direkt.' : 'Gelesen werden PDFs, in denen sich der Text markieren lässt. Scans trägst du unten von Hand ein.'}</p>
  ${S.notes ? `<div class="note" id="notes" role="status"><strong>${esc(S.notes.title)}</strong>${S.notes.list.length ? `<ul>${S.notes.list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>` : ''}
  <h2>Anlage</h2><div class="grid"><label>Name der Anlage<input data-b="name" value="${esc(S.name)}" placeholder="z. B. Golfpark Biblis-Wattenheim"></label>
  <label>Land<select data-b="country" data-change="fRegions">${COUNTRIES.map(c => opt(c, country(c), S.country)).join('')}</select></label>
  <label>Region<input data-b="region" list="regions" value="${esc(S.region)}" placeholder="z. B. Hessen, Andalusien" autocomplete="off"></label>${regionList(S.country, all)}
  <label>Längen in<select data-b="unit">${opt('m', 'Meter', S.unit)}${opt('yd', 'Yards', S.unit)}</select></label></div>
  <h2>Par je Schleife</h2><div class="scroll"><table class="edit"><tr><th>Schleife</th>${Array.from({ length: 9 }, (_, h) => `<th class="n">${h + 1}</th>`).join('')}<th class="n">Par</th></tr>
  ${'ABC'.split('').map(L => `<tr><td><strong>${L}</strong></td>${S.par[L].map((p, h) => `<td><input aria-label="Par Schleife ${L} Loch ${h + 1}" inputmode="numeric" data-b="par.${L}.${h}" value="${esc(p)}"></td>`).join('')}<td class="n">${parSum(L) || ''}</td></tr>`).join('')}</table></div>
  <h2>Stroke Index je Kombination</h2><p class="mute">Gespielt wird in der Reihenfolge der Kombination, bei A+C also zuerst A, dann C. Für die einzelnen Schleifen ergibt sich der Stroke Index aus der Reihenfolge ihrer Löcher.</p>
  ${['AB', 'AC', 'BC'].map(k => `<h3>${comboLabel(k)}</h3><div class="scroll"><table class="edit"><tr>${holeHead([...k])}</tr><tr>${[...k].map(L => Array.from({ length: 9 }, (_, h) => `<td><input aria-label="Stroke Index ${comboLabel(k)}, ${L}${h + 1}" inputmode="numeric" data-b="si.${k}.${L}.${h}" value="${esc(S.si[k][L]?.[h] ?? '')}"></td>`).join('')).join('')}</tr></table></div>`).join('')}
  <h2>Abschläge und Spielvorgaben</h2>${S.tees.map(teeCard).join('') || '<p class="mute">Noch keine Abschläge. Lade die Spielvorgaben hoch oder lege sie von Hand an.</p>'}<button class="sec" data-act="fAddTee">Abschlag hinzufügen</button>
  <h2>Runden anlegen</h2>${COMBOS.map(k => { const m = missing(k); return `<label class="check"><input type="checkbox" data-change="fUse" data-k="${k}"${S.use[k] ? ' checked' : ''}><span><strong>${comboLabel(k)}</strong> (${k.length === 2 ? '18' : '9'} Löcher)${S.ids[k] ? ', schon angelegt' : ''}: ${m ? `<span class="mute">${m}</span>` : 'vollständig'}</span></label>`; }).join('')}
  <p class="mute">Nicht angehakte Runden werden nicht angelegt. Schon angelegte Runden bleiben dann unverändert.</p>
  <div class="row"><button data-act="fSave" data-wait>Anlage speichern</button><a class="btn sec" href="#/plaetze">Abbrechen</a></div>`);

  const teeFor = (name, gender) => {
    let t = S.tees.find(o => o.name.toLowerCase() === name.toLowerCase() && (!o.gender || !gender || o.gender === gender));
    if (!t) S.tees.push(t = fix({ id: uid(), name, gender: gender || '', len: {}, lenFrom: '', r: {} }));
    if (!t.gender && gender) t.gender = gender;
    return t;
  };
  const apply = (k, d) => d.tables.forEach(x => {
    const t = teeFor(x.name, x.gender);
    t.r[k] = { cr: dec(x.cr), slope: x.slope ?? '', par: x.par ?? '', table: x.rows.map(r => ({ from: r.hi_from, to: r.hi_to, ch: r.ch })) };
  });
  const describe = d => d.tables.map(t => `${teeTitle(t)} (${t.rows.length ? t.rows.length + ' Zeilen' : 'nur CR und Slope'})`).join(', ');

  Object.assign(acts, {
    fRegions: el => { document.getElementById('regions').outerHTML = regionList(el.value, all); },
    fScore: async el => {
      const file = el.files[0];
      if (!file) return;
      S.files.score = { name: file.name, state: 'wait' };
      show();
      try {
        const lines = isImage(file) ? [] : await Importer.lines(file);
        if (!lines.length && !me.claude) throw new Error('Diese Datei enthält keinen lesbaren Text. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
        const d = lines.length ? Importer.loops(lines) : fromClaude(await askClaude('facility', file));
        if (!d.par) throw new Error('Auf dieser Scorekarte wurden keine drei Schleifen mit je 9 Löchern erkannt. Bitte trage Par und Stroke Index von Hand ein.');
        S.par = { A: [...d.par.A], B: [...d.par.B], C: [...d.par.C] };
        for (const k of ['AB', 'AC', 'BC']) if (d.si[k]) S.si[k] = { ...S.si[k], ...d.si[k] };
        fill();
        S.lenRows = d.lengths;
        // Gelb (Herren) und Rot (Damen) gleich den Abschlägen zuordnen; die Längen der Schleifen A, B, C
        d.lengths.forEach(r => {
          const t = teeFor(r.name, r.gender);
          // Rot gilt für Herren und Damen: die Rot-Längen gehen an alle Rot-Abschläge
          const same = r.name === 'Rot' ? S.tees.filter(o => o.name.toLowerCase() === 'rot') : [t];
          same.forEach(o => { o.len = { A: [...r.A], B: [...r.B], C: [...r.C] }; o.lenFrom = r.name; });
        });
        const got = Object.keys(d.si).map(comboLabel);
        S.files.score = { name: file.name, state: got.length === 3 ? 'ok' : 'part', text: `Par für A, B und C, Stroke Index für ${got.join(', ') || 'keine Kombination'}, ${d.lengths.length} Längen-Zeilen` };
        S.notes = { title: 'Scorekarte eingelesen. Bitte prüfe die Werte.', list: d.lengths.length ? ['Gelb (Herren) und Rot (Herren und Damen) aus der Scorekarte wurden übernommen. Andere Abschläge musst du bei Bedarf selbst zuordnen.'] : [] };
      } catch (e) { S.files.score = { name: file.name, state: 'bad', text: e.message }; }
      show();
    },
    fHcp: async el => {
      const files = [...el.files];
      files.forEach(f => { S.files[f.name] = { name: f.name, state: 'wait' }; });
      const fixed = [];
      show();
      for (const f of files) {
        try {
          const lines = isImage(f) ? [] : await Importer.lines(f);
          if (!lines.length && !me.claude) throw new Error('Diese Datei enthält keinen lesbaren Text. Dafür braucht Foremat einen Claude-Zugang. Du kannst die Werte auch von Hand eintragen.');
          const d = lines.length ? Importer.handicap(lines) : await askClaude('handicap', f), k = Importer.combo(lines, f.name);
          S.name ||= (d.name || '').replace(/[\s,]*(?:platz|course|parcours|loop)\s*:?\s*[ABC](?:\s*\+\s*[ABC])?\s*$/i, '').trim(); // ohne „Platz A+B“
          fixed.push(...(d.fixed || []).map(x => `${k ? `Runde ${comboLabel(k)}, ` : ''}${x}`));
          if (k) { apply(k, d); S.files[f.name] = { name: f.name, state: 'ok', text: `Runde ${comboLabel(k)}: ${describe(d)}` }; delete S.pending[f.name]; }
          else { S.pending[f.name] = d; S.files[f.name] = { name: f.name, state: 'part', text: `Runde nicht erkannt: ${describe(d)}` }; }
        } catch (e) { S.files[f.name] = { name: f.name, state: 'bad', text: e.message }; }
      }
      S.notes = { title: 'Spielvorgaben eingelesen. Bitte prüfe die Werte, bevor du speicherst.', list: fixed };
      show();
    },
    fAssign: el => { const k = el.value, d = S.pending[el.dataset.k]; if (!k || !d) return; apply(k, d); delete S.pending[el.dataset.k]; S.files[el.dataset.k] = { ...S.files[el.dataset.k], state: 'ok', text: `Runde ${comboLabel(k)}: ${describe(d)}` }; show(); },
    fLen: el => {
      const t = S.tees[+el.dataset.i];
      if (el.value === 'x') { t.len = {}; t.lenFrom = ''; }
      else if (el.value !== '') { const r = S.lenRows[+el.value]; t.len = { A: [...r.A], B: [...r.B], C: [...r.C] }; t.lenFrom = r.name; }
      show();
    },
    fClear: b => { S.tees[+b.dataset.i].r[b.dataset.k].table = []; show(); },
    fAddTee: () => { S.tees.push(fix({ id: uid(), name: '', gender: '', len: {}, lenFrom: '', r: {} })); show(); },
    fDelTee: b => { S.tees.splice(+b.dataset.i, 1); show(); },
    fUse: el => { S.use[el.dataset.k] = el.checked; },
    fSave: async () => {
      const base = S.name.trim();
      if (!base) throw new Error('Bitte gib den Namen der Anlage ein.');
      if (S.tees.some(t => !t.name.trim())) throw new Error('Jeder Abschlag braucht einen Namen.');
      const list = COMBOS.filter(k => S.use[k]);
      if (!list.length) throw new Error('Bitte mindestens eine Runde anhaken.');
      for (const k of list) { const m = missing(k); if (m) throw new Error(`Runde ${comboLabel(k)}: ${m}.`); }
      for (const k of list) {
        const parts = [...k], loopSi = k.length === 1 ? siLoop(k) : null, old = mine.find(c => c.combo === k);
        const holes = parts.flatMap(L => S.par[L].map((p, h) => ({ par: num(p), si: loopSi ? loopSi[h] : num(S.si[k][L][h]) })));
        const par = holes.reduce((s, h) => s + h.par, 0);
        const tees = S.tees.filter(t => rated(t, k)).map(t => {
          const r = t.r[k], len = parts.map(L => t.len[L]);
          return { id: old?.tees.find(o => o.name === t.name.trim() && (o.gender || '') === t.gender)?.id, name: t.name.trim(), gender: t.gender || null, cr: num(r.cr), slope: num(r.slope), par: num(r.par) ?? par,
            lengths: len.every(x => x?.length === 9 && x.every(v => num(v))) ? len.flat().map(num) : [], table: r.table.map(x => ({ from: num(x.from), to: num(x.to), ch: num(x.ch) })) };
        });
        const body = { name: `${base}, Platz ${comboLabel(k)}`, country: S.country, region: S.region.trim(), unit: S.unit, holes, tees, group: base, combo: k };
        try { await api(S.ids[k] ? 'courses/' + S.ids[k] : 'courses', { method: S.ids[k] ? 'PUT' : 'POST', body }).then(c => { S.ids[k] = c.id; }); }
        catch (e) { throw new Error(`Runde ${comboLabel(k)}: ${e.message}`); }
      }
      toast(`${list.length} ${list.length === 1 ? 'Runde' : 'Runden'} gespeichert.`);
      location.hash = '#/plaetze';
    },
  });
  show();
}
