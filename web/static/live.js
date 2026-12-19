'use strict';
// Live-Ansicht: Score-Eingabe im Flight und Rangliste. Nutzt die Helfer aus app.js.
// Eingaben landen zuerst in einer Warteschlange auf dem Handy und überstehen so jedes Funkloch.
const MAX_SCORE = 10; // Schläge für ein gestrichenes Loch, wie MAX_SCORE in lib/rounds.php
// mode "korrigieren": Korrekturmodus des Organisators, auch bei bestätigtem Ergebnis oder beendetem Turnier
// mode "tag": genau dieser Turniertag, sonst springt die Zuschauerseite zum aktuellen Tag
function live(code, pg, mode, gate = false) { // gate: Spielerlink auf den Flight, zuerst eine Startseite
  let fix = mode === 'korrigieren';
  const K = 'live:' + code, Q = view() ? null : 'queue:' + code; // Vorschau des Admins: Eingaben nur auf dieser Seite, nie gespeichert oder später gesendet
  const queue = Q ? load(Q, {}) : {};
  let st = load(K), tab = null, net = null, hole = null, busy = false, err = '', online = true;

  let changed = false, done = false; // Korrektur: etwas geändert / Meldung nach „Fertig“ zeigen
  const fixing = () => fix && !!st.user?.org;
  const closed = () => st.finished || (st.card && st.card.state !== 'open');
  const locked = () => closed() && !fixing();
  const player = () => st?.invite ? load('player:' + st.invite, '') : '';
  // Ist das Ergebnis gespeichert, zählt nur der Stand vom Server, nicht eine ältere Eingabe auf diesem Handy
  const val = (u, h) => { const q = !locked() && queue[u.id + '|' + h]; return q ? q.strokes : u.scores[h] ?? null; };
  const take = d => { if (!d.same) st = d; else if (st) st.user = d.user; save(K, st); if (!d.same) remember(d.manage, d.name); };
  const poll = () => api(`live/${code}?v=${st?.version || 0}&d=${device}`, { player: player() });

  async function sync() {
    if (busy) return;
    busy = true;
    try {
      const batch = Object.entries(queue).slice(0, 200);
      const anon = !st?.invite;
      take(await poll());
      if (anon && player()) { st.version = 0; take(await poll()); } // beim ersten Laden ist erst jetzt bekannt, zu welcher Einladung der Login gehört
      if (batch.length && !locked()) {
        const items = batch.map(([k, q]) => {
          const [unit, h] = k.split('|');
          q.sent = true;
          return { unit, hole: +h, strokes: q.strokes, ...(q.soft ? { soft: true } : {}), ...('base' in q ? { base: q.base } : {}), age: Math.max(0, (Date.now() - q.t) / 1000) };
        });
        const d = await api(`live/${code}/scores`, { method: 'POST', body: { items, correct: closed() }, player: player() });
        batch.forEach(([k, q]) => { if (queue[k] === q) delete queue[k]; });
        Q && save(Q, queue);
        take(d);
      }
      online = true; err = '';
    } catch (e) {
      online = e.status !== 0;
      err = e.status ? e.message : '';
      if (e.status === 404) { localStorage.removeItem(K); st = null; }
    }
    busy = false;
    if (pg !== page) return;
    if (!mode && st?.days && !st.flight && st.shown !== code) return location.replace(`#/live/${st.shown}`);
    show();
    if (online && !err && !locked() && Object.keys(queue).length) setTimeout(sync, 150); // inzwischen Eingetipptes gleich nachsenden
  }

  function set(u, h, v, soft) {
    if (fixing() && closed()) changed = true;
    const k = u.id + '|' + h, prev = queue[k];
    // wird gerade noch die vorige Eingabe gesendet, merken wir uns deren Wert (siehe base in save_scores)
    queue[k] = { strokes: v, t: Date.now(), ...(soft ? { soft } : {}), ...(prev?.sent ? { base: prev.strokes } : prev && 'base' in prev ? { base: prev.base } : {}) };
    Q && save(Q, queue);
    show();
    sync();
  }

  // übernimmt den Par-Vorschlag für alle, bei denen an diesem Loch noch nichts steht
  // Kombinierte Spielform: auf Scramble-Löchern trägt je Team nur der erste Spieler ein, das Ergebnis gilt für alle im Team
  const scr = h => !!st.combo && (st.combo === 'bbFirst' ? h >= 9 : h < 9);
  const active = h => st.units.filter(u => !scr(h) || st.units.findIndex(v => v.flight === u.flight && v.team === u.team) === st.units.indexOf(u));
  const teamName = u => st.units.filter(v => v.flight === u.flight && v.team === u.team).map(v => v.name).join(' / ');
  const fill = h => { if (!locked()) active(h).filter(u => val(u, h) === null).forEach(u => set(u, h, st.points ? 0 : st.course.holes[h].par, true)); };
  const touched = h => active(h).some(u => val(u, h) !== null);
  const full = h => active(h).length && active(h).every(u => val(u, h) !== null);
  const thru = t => t === st.played.length ? 'fertig' : t || '–';

  function board() {
    const b = st.board;
    if (b.type === 'match') return cupBoard(st.cup, st.finished, st.days ? `Teamwertung Tag ${st.nr}` : 'Teamwertung') + holeTable(b, st.cupNames) + (b.holes ? '<h2>Flights</h2>' : '') + b.matches.map(m => `<div class="card vs">
      <div class="side sd-${esc(sideColors(m)[0])}${m.leader > 0 ? ' lead' : ''}">${esc(m.a)}</div>${matchBadge(m)}<div class="side b sd-${esc(sideColors(m)[1])}${m.leader < 0 ? ' lead' : ''}">${esc(m.b)}</div>
      <small class="mute">Flight ${m.flight}${m.flight2 ? ` gegen Flight ${m.flight2}` : ''}, ${st.cards?.[m.flight - 1] === 'confirmed' && (!m.flight2 || st.cards[m.flight2 - 1] === 'confirmed') ? 'bestätigt ✓' : m.done ? 'beendet' : m.thru ? `nach ${m.thru} ${m.thru === 1 ? 'Loch' : 'Löchern'}` : 'noch nicht gestartet'}</small></div>`).join('') + matchCards(b);
    const sk = b.type === 'skins', side = b[net] ? net : b.netto ? 'netto' : 'brutto', typeOf = s => (s === 'brutto' && b.grossType) || b.type, stroke = typeOf(side) === 'stroke', rows = sk ? b[side].rows : b[side];
    const classes = byClass(rows, side === 'netto' && st.groups);
    return `${b.title ? `<h2>${esc(b.title)}</h2>` : ''}${sk ? '' : st.single ? winners(b, st.groups, st.finished, r => typeOf(b.brutto?.includes(r) ? 'brutto' : 'netto') === 'stroke' ? shots(r.total, r.toPar) : r.points, st.noDouble) : ''}${!b.netto || !b.brutto ? '' : `<div class="tabs">${[['brutto', 'Brutto'], ['netto', 'Netto']].map(([k, t]) => `<button data-act="net" data-v="${k}" data-key="net-${k}" aria-pressed="${side === k}">${t}</button>`).join('')}</div>`}
    ${classes.map(([title, rows, won = !st.single ? new Map() : side === 'netto' ? medals(rows) : gold(rows)]) => `${title ? `<h2 class="cls">${title}</h2>` : ''}<table class="rank"><tr><th>Pl.</th><th>Name</th><th class="n">Löcher</th>${stroke ? '<th class="n">zu Par</th>' : ''}<th class="n">${b.label || (stroke ? 'Schläge' : sk ? 'Skins' : 'Punkte')}</th>${stroke && side === 'brutto' ? '<th class="n" title="Bruttopunkte">Gesamt</th>' : ''}</tr>
    ${rows.map(r => `<tr><td>${place(r)}</td><td>${medalIcon(won.get(r))}${classTag(r.nc)} <strong>${esc(r.name)}</strong> ${(r.cup || []).map(t => cupTag(t, st.cupNames)).filter(Boolean).join(' ')}${st.cards?.[r.flight - 1] === 'confirmed' ? ' <span class="okmark" title="Ergebnis bestätigt" aria-label="Ergebnis bestätigt">✓</span>' : ''}<br><small class="mute">Flight ${r.flight}${st.gross ? '' : `, Vorgabe ${esc(r.ph)}`}</small></td><td class="n">${thru(r.thru)}</td>
      ${stroke ? `<td class="n">${r.nr || !r.thru ? '–' : parMark(r.toPar)}</td>` : ''}<td class="n big">${r.show !== undefined ? esc(r.show) : r.nr ? 'gestr.' : !r.thru ? '–' : stroke ? r.total : r.points}</td>${stroke && side === 'brutto' ? `<td class="n">${r.nr || !r.thru ? '–' : r.points}</td>` : ''}</tr>`).join('')}</table>`).join('')}
    ${b.note ? `<p class="mute">${esc(b.note)}</p>` : ''}${statTable(b.stats)}${partTables(b.parts, stroke, st.cupNames, st.played.length / 2)}${sk ? skinLog(b[side]) : ''}${cupBoard(st.cup, st.finished, st.days ? `Teamwertung Tag ${st.nr}` : 'Teamwertung')}${cupBoard(st.flightCup, st.finished, st.days ? `Flight gegen Flight, Tag ${st.nr}` : 'Flight gegen Flight')}`;
  }
  // Einzelmatch: Putts, Bunkerschläge, Strafschläge für dieses Loch. Freiwillig, nach Bestätigung nur der Organisator.
  const statBox = () => !st.einzel ? '' : `<div class="card stats"><h3>Statistik Loch ${hole + 1} <small class="mute">freiwillig</small></h3>${st.units.map(u => { const s = u.stats?.[hole] || {}; return `<div class="statrow"><strong>${esc(u.name)}</strong>${[['putts', 'Putts'], ['bunker', 'Bunker'], ['pen', 'Straf']].map(([k, l]) => `<label>${l}<input type="number" min="0" max="20" inputmode="numeric" value="${s[k] ?? ''}" data-change="stat" data-u="${esc(u.id)}" data-k="${k}" ${closed() && !fixing() ? 'disabled' : ''}></label>`).join('')}</div>`; }).join('')}</div>`;
  const skinLog = s => `<h2>Skins je Loch</h2>${s.pot ? `<p>Im Topf: <strong>${s.pot}</strong></p>` : ''}
    <table>${s.log.map(l => `<tr><td>Loch ${l.hole}</td><td>${l.name ? esc(l.name) : '<span class="mute">geteilt, wandert weiter</span>'}</td><td class="n">${l.name ? l.skins : ''}</td></tr>`).join('')
      || '<tr><td>Ein Skin wird vergeben, sobald alle das Loch eingetragen haben.</td></tr>'}</table>`;

  // Löcher in gespielter Reihenfolge, beim Start an Tee 10 zuerst 10 bis 18
  const order = () => { const k = Math.max(0, st.played.indexOf((st.start?.tee || 1) - 1)); return [...st.played.slice(k), ...st.played.slice(0, k)]; };

  // Matchplay mit Vorgabe: vereinbarte Schläge je Partie, verteilt auf die schwersten Löcher
  const giveBox = () => !st.agreed || !st.give ? '' : `<div class="card sand"><h3>Vereinbarte Vorgabe</h3>${st.give.map((g, k) => `<div class="give row" style="gap:8px;flex-wrap:wrap;align-items:center;margin:6px 0"><span><strong>${esc(g.a)}</strong> gegen <strong>${esc(g.b)}</strong>:</span>
    <select name="to" aria-label="Wer bekommt Schläge" data-change="give" data-k="${k}" ${locked() ? 'disabled' : ''}>${opt(0, `${g.a} bekommt`, g.to)}${opt(1, `${g.b} bekommt`, g.to)}</select>
    <select name="n" aria-label="Anzahl Schläge" data-change="give" data-k="${k}" ${locked() ? 'disabled' : ''}>${Array.from({ length: st.played.length + 1 }, (_, n) => opt(n, n === 0 ? 'keine Schläge' : n === 1 ? '1 Schlag' : `${n} Schläge`, g.n)).join('')}</select></div>`).join('')}
    <p class="mute" style="margin:6px 0 0">Die Schläge gibt es auf den schwersten Löchern (Stroke Index 1, 2, 3 …). Bitte vor dem ersten Loch eintragen.</p></div>`;

  function entry() {
    const i = st.played.indexOf(hole), h = st.course.holes[hole], n = st.played.length;
    const lens = [...new Map(st.units.filter(u => u.lengths[hole]).map(u => [u.tee, u.lengths[hole]]))];
    return `<div class="holes">${order().map(x => `<button data-act="hole" data-h="${x}" data-key="h${x}" aria-label="Loch ${x + 1}, Par ${st.course.holes[x].par}${full(x) ? ', eingetragen' : ''}" ${x === hole ? 'aria-current="true"' : ''} class="${full(x) ? 'full' : ''}"><span>${x + 1}<small>Par ${st.course.holes[x].par}</small></span></button>`).join('')}</div>
    <div class="holehead"><button data-act="hole" data-key="prev" data-h="${st.played[(i + n - 1) % n]}" aria-label="Voriges Loch">‹</button>
      <div><b>Loch ${hole + 1}</b>Par ${h.par}, Stroke Index ${h.si}${lens.length ? '<br>' + lens.map(([t, l]) => `${teeLabel(t)} ${l} ${st.course.unit}`).join(', ') : ''}</div>
      <button data-act="hole" data-key="next" data-h="${st.played[(i + 1) % n]}" aria-label="Nächstes Loch">›</button></div>
    ${giveBox()}${statBox()}${active(hole).map(u => {
      const v = val(u, hole), s = u.shots[i], name = esc(scr(hole) ? teamName(u) : u.name);
      const btn = (act, label, text, cls = '') => `<button ${locked() ? 'disabled' : ''} class="${cls}" data-act="${act}" data-u="${esc(u.id)}" data-key="${act}${esc(u.id)}" aria-label="${name}: ${label}">${text}</button>`;
      const shots = s > 0 ? `, hier <b>${s} ${s > 1 ? 'Schläge' : 'Schlag'} vor</b>` : s < 0 ? `, hier <b>${-s} ${s < -1 ? 'Schläge' : 'Schlag'} zurück</b>` : '';
      if (st.points) return `<div class="entry"><div><strong>${name}</strong><br><span class="mute">${teeLabel(u.tee)}</span></div><div class="step">
        ${btn('dec', 'weniger', '−')}${btn('par', v === null ? 'keine Punkte eintragen' : v + ' Punkte', v === null ? locked() ? '–' : '0<small>Punkte</small>' : v, v !== null ? 'val set' : locked() ? 'val' : 'val hint')}${btn('inc', 'mehr', '+')}${v === null || closed() ? '' : btn('x', 'Eingabe löschen', '⌫', 'x')}</div></div>`;
      return `<div class="entry"><div><strong>${name}</strong><br><span class="mute">${st.gross && !(st.agreed && +u.ph) ? teeLabel(u.tee) : st.string ? `Schnur ${esc(u.ph)} m` : `Vorgabe ${esc(u.ph)}${shots}`}</span></div><div class="step">
        ${btn('dec', 'weniger', '−')}${btn('par', v === null ? 'Par eintragen' : v === 0 ? 'gestrichen' : v + ' Schläge', v === null ? locked() ? '–' : `${h.par}<small>Par</small>` : v === 0 ? `${MAX_SCORE}×` : v, v !== null ? 'val set' : locked() ? 'val' : 'val hint')}${btn('inc', 'mehr', '+')}${btn('x', v === null || closed() ? 'Loch streichen' : 'Eingabe löschen', v === null || closed() ? 'Str.' : '⌫', 'x')}</div></div>`;
    }).join('')}
    ${locked() || fixing() || st.played.every(full) ? '' : `<button class="next" data-act="next" data-key="go">${full(hole) ? 'Weiter' : `Loch ${hole + 1} eintragen`}</button><p class="mute" style="margin-top:12px">${st.points ? `Bingo (erster auf dem Grün), Bango (am nächsten zur Fahne), Bongo (zuerst im Loch): je Loch ${st.points} Punkte im Flight. Passe die Punkte mit + und − an. Wer offen ist, bekommt beim Eintragen 0 Punkte.` : `Par gespielt? Tippe auf die Zahl in der Mitte. Sonst passe die Schläge mit + und − an. Wer noch offen ist, bekommt beim Eintragen des Lochs Par. „Str.“ streicht das Loch: Es zählt ${MAX_SCORE} Schläge, bei Stableford 0 Punkte.`}</p>`}`;
  }

  // im Zählspiel zählt kein Loch mehr als MAX_SCORE, ein gestrichenes genau so viel
  const counted = v => v === null ? 0 : st.cap && v > st.cap ? st.cap : st.points ? v : v === 0 ? MAX_SCORE : st.board?.type === 'stroke' || st.board?.grossType === 'stroke' ? Math.min(v, MAX_SCORE) : v;
  // Farbe und Form je Ergebnis: Kreise unter Par, Ecken über Par
  const mark = (v, par) => st.points ? '' : v === 0 ? 'str' : v <= par - 2 ? 'eagle' : v < par ? 'birdie' : v === par ? 'par' : v === par + 1 ? 'bogey' : 'double';
  // Legende mit Anzahl je Ergebnisart, über alle Spieler des Flights
  const legend = () => {
    const n = { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0, str: 0 };
    st.units.forEach(u => st.played.forEach(h => { const v = val(u, h); if (v !== null) n[mark(v, st.course.holes[h].par)]++; }));
    return `<p class="legend">${[['eagle', 'Eagle'], ['birdie', 'Birdie'], ['par', 'Par'], ['bogey', 'Bogey'], ['double', 'Doppelbogey und mehr'], ['str', 'gestrichen']].map(([k, t]) => `<span><i class="sc ${k} lg"><b>${n[k]}</b></i>${t}</span>`).join('')}</p>`;
  };
  // Rundenstatistik je Spieler: Ergebnisse, Putts, Bunker, Strafen und Anzahl der Ergebnisarten über die gespielten Löcher
  const roundStats = () => {
    const dash = v => v === null ? '–' : v;
    const has = (u, k) => st.played.some(h => u.stats?.[h]?.[k] != null);
    const rows = st.units.map(u => {
      const n = { eagle: 0, birdie: 0, par: 0, bogey: 0, double: 0, str: 0 };
      st.played.forEach(h => { const v = val(u, h); if (v !== null) n[mark(v, st.course.holes[h].par)]++; });
      const brutto = st.played.reduce((s, h) => s + (pts(u, h, false) ?? 0), 0), netto = st.played.reduce((s, h) => s + (pts(u, h, true) ?? 0), 0);
      const sumStat = k => st.played.reduce((s, h) => s + (u.stats?.[h]?.[k] ?? 0), 0);
      const puttHoles = st.played.filter(h => u.stats?.[h]?.putts != null).length;
      const putts = has(u, 'putts') ? sumStat('putts') : null;
      return `<tr><td>${esc(u.name)}</td><td class="n">${brutto}</td><td class="n">${netto}</td><td class="n">${dash(putts)}</td><td class="n">${puttHoles && putts !== null ? (putts / puttHoles).toFixed(1).replace('.', ',') : '–'}</td><td class="n">${has(u, 'bunker') ? sumStat('bunker') : '–'}</td><td class="n">${has(u, 'pen') ? sumStat('pen') : '–'}</td><td class="n">${n.eagle}</td><td class="n">${n.birdie}</td><td class="n">${n.par}</td><td class="n">${n.bogey}</td><td class="n">${n.double}</td><td class="n">${n.str}</td></tr>`;
    }).join('');
    return `<h2>Rundenstatistik</h2><div class="scroll"><table class="scard"><tr><th>Spieler</th><th class="n">Brutto</th><th class="n">Netto</th><th class="n">Putts</th><th class="n">Putts/Loch</th><th class="n">Bunker</th><th class="n">Straf</th><th class="n">Eagle</th><th class="n">Birdie</th><th class="n">Par</th><th class="n">Bogey</th><th class="n">Doppelbogey+</th><th class="n">gestr.</th></tr>${rows}</table></div>`;
  };

  // Scorekarte quer: Löcher als Spalten, je Spieler eine Zeile. Spart Höhe auf dem Handy, Tabelle scrollt seitlich.
  // Stableford-Punkte eines Loches: brutto ohne Vorgabe, netto mit den Vorgabeschlägen dieses Loches. Gestrichen = 0.
  const pts = (u, h, net) => {
    const v = val(u, h);
    if (v === null) return null;
    if (v === 0) return 0;
    const shots = net ? (u.shots[st.played.indexOf(h)] || 0) : 0;
    const capped = st.cap && v > st.cap ? st.cap : v; // Blind-Partner: Höchstwert je Loch, wie in der Auswertung
    return Math.max(0, st.course.holes[h].par + 2 - (capped - shots));
  };
  const card = () => sheet(), sheet = () => {
    const parOf = h => st.course.holes[h].par, n = st.played.length;
    const split = n > 9 ? 9 : 0; // ab 10 Löchern: Out nach dem 9. Loch, am Ende In als Gesamtergebnis
    // Vorgabe-Striche je Spieler: je Loch so viele Striche, wie er dort Schläge bekommt
    const shotsAt = (u, h) => Math.max(0, u.shots[st.played.indexOf(h)] || 0);
    const ticksOf = (u, h) => { const k = shotsAt(u, h); return k ? `<span class="ticks">${'<span class="tk"></span>'.repeat(k)}</span>` : ''; };
    const cells = (cell, sumOf) => st.played.slice(0, split || n).map(h => `<td class="n">${cell(h)}</td>`).join('')
      + (split ? `<td class="n out"><strong>${sumOf(st.played.slice(0, split)) || ''}</strong></td>` + st.played.slice(split).map(h => `<td class="n">${cell(h)}</td>`).join('') : '')
      + `<td class="n${split ? ' in' : ''}"><strong>${sumOf(st.played) || ''}</strong></td>`;
    const head = `<tr><th>Spieler</th>${st.played.slice(0, split || n).map(h => `<th class="n">${h + 1}</th>`).join('')}${split ? `<th class="n out">Out</th>${st.played.slice(split).map(h => `<th class="n">${h + 1}</th>`).join('')}` : ''}<th class="n${split ? ' in' : ''}">${split ? 'In' : 'Summe'}</th></tr>`;
    const sum = (hs, f) => hs.reduce((s, h) => s + f(h), 0);
    const multi = st.einzel || st.units.length > 1; // jeder Spieler hat eine eigene Vorgabe: Par-Zeile mit Strichen unter dem Namen
    return `<div class="scroll"><table class="scard">${head}
    <tr class="parrow"><td>Par</td>${cells(parOf, hs => sum(hs, parOf))}</tr>
    <tr class="sirow"><td>Index</td>${cells(h => st.course.holes[h].si, () => 0)}</tr>
    ${st.units.map(u => `${multi ? `<tr class="vg"><td>Vorgabe</td>${cells(h => ticksOf(u, h), hs => hs.length === st.played.length ? sum(hs, h => shotsAt(u, h)) : '')}</tr>` : `<tr class="vg"><td>Vorgabe</td>${cells(h => ticksOf(u, h), hs => sum(hs, h => shotsAt(u, h)))}</tr>`}<tr><td>${esc(u.name)}</td>${cells(h => { const v = val(u, h); if (v === null) return ''; const c = st.cap && v > st.cap ? st.cap : v; return `<span class="sc ${mark(c, parOf(h))}">${c < v ? `${c} (${v})` : st.points ? v : v === 0 ? `${MAX_SCORE}×` : counted(v) < v ? `${v} (${MAX_SCORE})` : v}</span>`; }, hs => sum(hs, h => counted(val(u, h))))}</tr>${st.einzel ? ['Brutto', 'Netto'].map((label, k) => `<tr class="pts"><td>${label}</td>${cells(h => pts(u, h, k === 1) ?? '', hs => sum(hs, h => pts(u, h, k === 1) ?? 0))}</tr>`).join('') : ''}${st.einzel ? `<tr class="putts"><td>Putts</td>${cells(h => u.stats?.[h]?.putts ?? '', hs => sum(hs, h => u.stats?.[h]?.putts ?? 0))}</tr>` : ''}`).join('')}
    </table></div>${st.points ? '' : legend()}`;
  };

  // Speichern und Bestätigen des Flight-Ergebnisses
  function result() {
    const c = st.card, u = st.user, pending = Object.keys(queue).length, card = () => tab === 'card' ? '' : sheet();
    if (!c) return '';
    const btn = (what, text, cls = '') => `<button class="${cls}" data-act="card" data-do="${what}" data-wait>${text}</button>`;
    const login = `<p>Dafür brauchst du deinen eigenen Login.</p><a class="btn" href="#/einladung/${esc(st.invite)}">Mit E-Mail und HCPI anmelden</a>`;
    const org = u?.org, change = org ? '<button class="sec" data-act="fix">Scores korrigieren</button>' : btn('reopen', 'Korrigieren', 'sec'), note = c.corrected ? ' Vom Organisator korrigiert.' : '';
    if (fixing() && closed()) return `<div class="result"><h3>Scores korrigieren</h3><p>Wähle das Loch und ändere den Wert. Jede Änderung gilt sofort und erscheint in der Rangliste.${c.state === 'confirmed' ? ' Das Ergebnis bleibt bestätigt und bekommt den Vermerk „Vom Organisator korrigiert“.' : ''}</p>${pending ? '<p class="mute">Wird gesendet …</p>' : '<button class="good" data-act="fixed">Fertig</button>'}</div>`;
    if (st.finished && c.state === 'open') return org ? `<div class="result"><p>Die Spieler haben dieses Ergebnis nicht bestätigt.</p>${change}</div>` : '';
    if (c.state === 'confirmed') return `<div class="result ok"><h3><span class="okmark">✓</span> Ergebnis bestätigt</h3><p>Gespeichert von ${esc(c.by)}, bestätigt von ${esc(c.ok)}.${note}</p>${org ? change : ''}</div>`;
    if (c.state === 'saved') return `<div class="result"><h3>Ergebnis gespeichert</h3><p>Gespeichert von ${esc(c.by)}.${note} ${c.canConfirm ? 'Bitte vergleiche die Scorekarte und bestätige das Ergebnis.' : 'Jetzt muss es ein anderer Spieler aus dem Flight mit seinem eigenen Login bestätigen.'}</p>
      ${c.canConfirm ? card() : ''}${st.state !== 'live' ? org ? change : '' : u?.name ? `<div class="row">${c.canConfirm ? btn('confirm', 'Ergebnis bestätigen', 'good') : ''}${change}${org && !c.canConfirm ? btn('override', 'Als Organisator bestätigen', 'sec') : ''}</div>` : login}</div>`;
    if (!c.complete) return '';
    return `<div class="result"><h3>Alle Löcher eingetragen</h3><p>Prüfe die Scorekarte und speichere dann das Ergebnis. Danach bestätigt es ein anderer Spieler aus dem Flight.</p>${card()}${u?.name ? pending ? '<p class="mute">Eingaben werden noch gesendet …</p>' : btn('save', 'Ergebnis speichern', 'good') : login}</div>`;
  }

  function show() {
    const wait = Object.keys(queue).length;
    $('#status').textContent = !online ? `Offline${wait ? `, ${wait} gespeichert` : ''}` : wait && st && locked() ? `${wait} nicht übertragen` : wait ? 'Wird gesendet …' : st ? 'Verbunden' : '';
    if (!st) return draw(`<h1>Turnier</h1><p>${esc(err || (online ? 'Wird geladen …' : 'Keine Verbindung. Foremat versucht es weiter.'))}</p><a class="btn sec" href="#/">Zur Startseite</a>`);
    Theme.apply(st.theme); homeIcon(st.icon, st.name);
    const homeLogo = gate ? `<button type="button" data-act="startHome" aria-label="Zur Startseite" style="background:none;border:0;padding:0;cursor:pointer">${logoImg(st.logo) || '<span>⟵ Startseite</span>'}</button>` : logoImg(st.logo);
    // Startseite: für Organisatoren die Verwaltung, für alle anderen die Gesamtübersicht des Turniers
    const startLink = `<p class="noprint" style="margin:0 0 8px"><a class="btn sec" href="${st.manage ? '#/turnier/' + st.manage : '#/gesamt/' + st.code}">⌂ Startseite</a></p>`;
    const title = `${startLink}${homeLogo}${st.flight ? '' : dayTabs(st.days, st.days?.[st.nr - 1].id, d => `#/live/${d.code}/tag`, `#/gesamt/${st.code}`)}<div class="row between"><h1 style="margin-bottom:4px">${esc(st.name)}</h1>${st.manage ? `<a class="btn sec noprint" href="#/druck/${st.manage}">PDF / Drucken</a>` : ''}${st.state === 'live' ? '<button class="livebtn" data-act="tab" data-v="board" data-key="live"><i></i>Live</button>' : ''}</div><p class="mute">${st.days ? `Tag ${st.nr} von ${st.days.length}, ${fdate(st.date)}, ` : ''}${esc(st.course.name)}, ${esc(st.format)}${st.flight ? `, Flight ${st.flight}${startText(st.start, ', Start ')}` : ''}</p>${st.flight && st.units?.length && !st.gross ? `<p class="mute" style="margin-top:-6px">Vorgabe: ${st.units.map(u => `${esc(u.name)} ${esc(u.ph)} Schläge`).join(', ')}</p>` : ''}`;
    // Spielerlink: vor der Score-Eingabe eine Startseite, erst der Button startet das Scoring
    if (gate && st.flight && !sessionStorage.getItem('start:' + st.code)) return draw(`${title}${st.description || Object.keys(st.docs || {}).length ? `<div class="card">${st.description ? `${descLong(st.description)}` : ''}${Object.keys(st.docs || {}).length ? `<p class="docs">${Object.values(st.docs).map(x => `<a class="btn sec" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)} öffnen (PDF)</a>`).join('')}</p>` : ''}</div>` : ''}<div class="card sand"><h2>Dein Flight</h2><p>Du spielst in <strong>Flight ${st.flight}</strong>${st.units?.length ? ` mit ${esc(st.units.map(u => u.name).join(' / '))}` : ''}.</p><button data-act="startScoring">Scoring starten</button></div>`);
    if (st.state === 'draft') return draw(`${title}${hostLine(st.host)}<div class="note">${st.days ? `Tag ${st.nr}` : 'Das Turnier'} ist noch nicht gestartet. Diese Seite aktualisiert sich von selbst.</div>${st.lineup.map((f, i) => `<div class="card"><h3>Flight ${i + 1}${startText(st.starts?.[i], ': ')}</h3>${f.map(esc).join('<br>')}</div>`).join('')}`);
    tab ||= st.flight ? 'entry' : 'board';
    if (hole === null || !st.played.includes(hole)) hole = order().find(h => !full(h)) ?? order()[0];
    draw(`${title}${st.flight ? '' : hostLine(st.host)}
    ${st.finished ? `<div class="note">${st.days ? `Tag ${st.nr}` : 'Das Turnier'} ist beendet.${st.days ? ` <a href="#/gesamt/${st.code}">Zur Gesamtwertung</a>` : ''}</div>` : err ? `<div class="note">${esc(err)}</div>` : ''}
    ${gate && st.flight ? '<p><button class="sec" data-act="startHome">Zur Startseite</button></p>' : ''}${st.flight ? `<div class="tabs">${[['entry', 'Eingabe'], ...(st.einzel ? [] : [['board', 'Rangliste']]), ['card', 'Scorekarte']].map(([k, t]) => `<button data-act="tab" data-v="${k}" data-key="t-${k}" aria-pressed="${tab === k}">${t}</button>`).join('')}</div>` : ''}
    ${done ? '<div class="result ok" role="status"><h3><span class="okmark">✓</span> Ergebnis erfolgreich geändert</h3></div>' : ''}${tab === 'board' ? '' : result()}${{ entry: () => (st.played.every(full) ? '' : card()) + entry(), board, card: () => `<div class="row between noprint" style="margin-bottom:8px"><h2 style="margin:0">Scorekarte</h2><button data-act="print">Scorekarte drucken</button></div><div id="printcard"><h2 class="ponly">${esc(st.name)}, ${esc(st.course.name)}</h2>${card()}${roundStats()}</div>` }[tab]()}${tab === 'board' && st.board.type !== 'match' ? tieNote(st.tiebreak) : ''}${tab === 'board' ? reportLink(st.code) : ''}`);
  }

  const unit = b => st.units.find(u => u.id === b.dataset.u), par = () => st.course.holes[hole].par;
  Object.assign(acts, {
    tab: b => { tab = b.dataset.v; show(); },
    startScoring: () => { sessionStorage.setItem('start:' + st.code, '1'); show(); },
    startHome: () => { sessionStorage.removeItem('start:' + st.code); show(); },
    print: () => { document.body.classList.add('printcard'); addEventListener('afterprint', () => document.body.classList.remove('printcard'), { once: true }); window.print(); }, // nur die Scorekarte drucken, die übrige Seite nicht
    net: b => { net = b.dataset.v; show(); },
    hole: b => { if (touched(hole)) fill(hole); hole = +b.dataset.h; show(); }, // nur blättern trägt nichts ein
    next: () => {
      fill(hole);
      const i = st.played.indexOf(hole), n = st.played.length;
      hole = Array.from({ length: n }, (_, k) => st.played[(i + 1 + k) % n]).find(h => !full(h)) ?? hole;
      show();
      scrollTo(0, 0);
    },
    inc: b => { const u = unit(b), v = val(u, hole); if (st.points) return set(u, hole, Math.min(st.points, (v ?? 0) + 1)); set(u, hole, v ? Math.min(20, v + 1) : v === 0 ? MAX_SCORE : par() + 1); },
    dec: b => { const u = unit(b), v = val(u, hole); if (st.points) return set(u, hole, Math.max(0, (v ?? 0) - 1)); set(u, hole, v ? Math.max(1, v - 1) : v === 0 ? MAX_SCORE - 1 : par() - 1); },
    par: b => { const u = unit(b); if (st.points ? val(u, hole) === null : !val(u, hole)) set(u, hole, st.points ? 0 : par()); },
    fix: () => { fix = true; changed = done = false; tab = 'entry'; show(); scrollTo(0, 0); },
    fixed: () => { fix = false; done = changed; show(); scrollTo(0, 0); },
    card: async b => {
      const what = b.dataset.do;
      if (what === 'override' && !confirm('Als Organisator bestätigen? Das ist nur gedacht, wenn kein anderer Spieler aus dem Flight einen Login hat.')) return;
      if (what === 'reopen' && !confirm('Ergebnis wieder öffnen? Danach muss es neu gespeichert und bestätigt werden.')) return;
      try { take(await api(`live/${code}/card`, { method: 'POST', body: { do: what, id: st.card.id }, player: player() })); } catch (e) { st.version = 0; sync(); throw e; }
      if (pg !== page) return;
      show();
      scrollTo(0, 0);
    },
    give: async el => {
      const box = el.closest('.give');
      take(await api(`live/${code}/give`, { method: 'POST', body: { match: +el.dataset.k, to: +box.querySelector('[name=to]').value, n: +box.querySelector('[name=n]').value }, player: player() }));
      if (pg === page) show();
    },
    stat: el => { // Einzelmatch: alle drei Werte dieses Spielers für das aktuelle Loch mitschicken, sonst würden die anderen gelöscht
      const item = { unit: el.dataset.u, hole };
      el.closest('.statrow').querySelectorAll('input').forEach(i => { item[i.dataset.k] = i.value.trim() === '' ? null : +i.value; });
      return api(`live/${code}/stats`, { method: 'POST', body: { items: [item] }, player: player() }).then(d => { take(d); if (pg === page) show(); }, e => { toast(e.message); if (pg === page) show(); });
    },
    x: b => { const u = unit(b); set(u, hole, st.points ? closed() ? 0 : null : val(u, hole) === null || closed() ? 0 : null); }, // ein gespeichertes Ergebnis behält keine Lücken
  });
  if (st) st.version = 0; // beim Öffnen immer frisch laden: auf diesem Handy kann sich ein anderer Spieler angemeldet haben
  show();
  sync();
  timer = setInterval(() => document.hidden || sync(), 5000);
}
