'use strict';
const $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* Speicher gesperrt */ } };
const uid = () => Math.random().toString(36).slice(2, 10);
const device = load('device') || uid() + uid();
save('device', device);
let me = {}, timer = null, S = null, page = 0, acts = {};

// ---------- Hilfen ----------
class ApiError extends Error { constructor(m, status) { super(m); this.status = status; } }
async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'X-Token': load('token', '') }, [p, query] = path.split('?');
  if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  const url = `api.php?p=${encodeURIComponent(p)}${query ? '&' + query : ''}${method === 'GET' || method === 'POST' ? '' : '&m=' + method}`;
  let r;
  try { r = await fetch(url, { method: method === 'GET' ? 'GET' : 'POST', headers, body }); } catch { throw new ApiError('Keine Verbindung zum Server.', 0); }
  const d = await r.json().catch(() => null);
  if (r.ok && d) return d;
  throw new ApiError(d?.detail || 'Der Server antwortet nicht richtig. Bitte noch einmal versuchen.', r.ok ? 500 : r.status);
}
const qrSvg = text => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ scalable: true, margin: 12 }); };
let toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 6000); }
// Plus-Handicaps sind intern negativ: "+1,4" <-> -1.4
const num = v => { const s = String(v ?? '').trim().replace(',', '.').replace('−', '-'); return s === '' ? null : s[0] === '+' ? -Number(s.slice(1)) : Number(s); };
const hcp = v => v == null ? '' : (v < 0 ? '+' + -v : String(v)).replace('.', ',');
const dec = v => v == null ? '' : String(v).replace('.', ',');
const opt = (v, t, cur) => `<option value="${esc(v)}"${String(v) === String(cur ?? '') ? ' selected' : ''}>${esc(t)}</option>`;
const fdate = d => esc((d || '').split('-').reverse().join('.'));
const ISO = 'AD AE AG AL AM AR AT AU AW AZ BA BB BD BE BG BH BM BN BO BR BS BW BY BZ CA CH CI CL CM CN CO CR CU CV CY CZ DE DK DM DO DZ EC EE EG ES ET FI FJ FO FR GA GB GD GE GF GH GI GL GM GP GR GT GU GY HK HN HR HU ID IE IL IN IQ IR IS IT JM JO JP KE KH KN KR KW KY KZ LA LB LC LI LK LS LT LU LV LY MA MC MD ME MG MK MM MN MO MQ MT MU MV MW MX MY MZ NA NC NG NI NL NO NP NZ OM PA PE PF PG PH PK PL PR PT PY QA RE RO RS RU RW SA SC SE SG SI SK SN SV SZ TH TN TR TT TW TZ UA UG US UY UZ VC VE VG VI VN VU ZA ZM ZW'.split(' ');
const regions = new Intl.DisplayNames(['de'], { type: 'region' }), country = c => regions.of(c);
const COUNTRIES = [...ISO].sort((a, b) => country(a).localeCompare(country(b), 'de'));

// Felder mit data-b="a.0.b" schreiben direkt in S
app.addEventListener('input', e => {
  if (!e.target.dataset.b) return;
  const p = e.target.dataset.b.split('.'), k = p.pop();
  p.reduce((o, x) => o[x], S)[k] = e.target.value;
});
app.addEventListener('change', e => acts[e.target.dataset.change]?.(e.target));
app.addEventListener('submit', e => { e.preventDefault(); acts[e.target.dataset.submit]?.(e.target); });
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const wait = b.hasAttribute('data-wait');
  if (wait) b.disabled = true;
  try { await acts[b.dataset.act]?.(b); } catch (x) { toast(x.message); } finally { if (wait) b.disabled = false; }
});
function draw(html) {
  if (draw.last === html) return;
  const k = document.activeElement?.dataset?.key;
  app.innerHTML = draw.last = html;
  if (k) app.querySelector(`[data-key="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
}

// ---------- Navigation ----------
function nav() {
  const h = location.hash, link = (to, t, on) => `<a href="${to}"${on.some(x => h.startsWith(x)) ? ' class="on" aria-current="page"' : ''}>${t}</a>`;
  $('#nav').innerHTML = link('#/admin', 'Admin', ['#/admin']) + link('#/runden', 'Runden', ['#/runde', '#/bearbeiten']) + link('#/neu', 'Neue Runde', ['#/neu']) + link('#/plaetze', 'Golfplätze', ['#/pl']) + '<button data-act="logout">Abmelden</button>';
  $('#nav').hidden = !me.organizer;
}
async function route() {
  clearInterval(timer);
  timer = null; S = null; draw.last = null; $('#status').textContent = '';
  acts = { logout: async () => { try { await api('logout', { method: 'POST', body: {} }); } catch { /* Abmelden klappt auch ohne Server */ } localStorage.removeItem('token'); me = {}; if (location.hash === '#/') route(); else location.hash = '#/'; }, again: route };
  const id = ++page, [, a = '', b = ''] = location.hash.split('/');
  scrollTo(0, 0);
  nav();
  if (a === 'f' || a === 'live') return live(decodeURIComponent(b).toUpperCase(), id);
  app.innerHTML = '<p class="mute">Wird geladen …</p>';
  try {
    me = await api('me');
    if (id !== page) return;
    nav();
    if (!a) return home();
    if (!me.organizer) return login();
    await ({ admin, runden: rounds, neu: roundForm, runde: roundView, bearbeiten: roundForm, plaetze: courses, platz: courseForm }[a] || home)(id, b);
  } catch (e) {
    if (id === page) app.innerHTML = `<div class="note">${esc(e.message)}</div><button data-act="again">Erneut versuchen</button>`;
  }
}

function home() {
  draw(`<section class="hero"><h1>Jeder Platz. Jedes Spiel.</h1><p>Gib den Code deiner Runde ein oder scanne den QR-Code deines Flights.</p>
  <form data-submit="join"><input name="code" aria-label="Code der Runde" placeholder="Code" autocapitalize="characters" autocomplete="off" required><button>Öffnen</button></form></section>
  ${me.organizer ? '<div class="row"><a class="btn" href="#/admin">Zur Admin-Ansicht</a><a class="btn sec" href="#/neu">Neue Runde anlegen</a></div>'
    : '<h2>Du organisierst die Runde?</h2><p>Melde dich an, um Golfplätze und Runden anzulegen.</p><a class="btn sec" href="#/admin">Als Admin anmelden</a>'}`);
  acts.join = f => { const c = f.code.value.trim().toUpperCase(); location.hash = `#/${c.length > 6 ? 'f' : 'live'}/${encodeURIComponent(c)}`; };
}
function login() {
  const first = me.canSetup;
  draw(`<h1>${first ? 'Admin-PIN festlegen' : 'Als Admin anmelden'}</h1>
  ${!me.pinSet && !first ? '<div class="note">Es gibt noch keine PIN. Öffne Foremat zuerst an dem Rechner, auf dem es läuft, unter http://localhost:8000.</div>' : `
  <p>${first ? 'Mit dieser PIN verwaltest du Plätze und Runden. Sie braucht mindestens 6 Zeichen.' : 'Gib deine Admin-PIN ein. Einen Benutzernamen brauchst du nicht.'}</p>
  <form data-submit="go" class="card" style="max-width:360px"><label>PIN<input name="pin" type="password" autocomplete="${first ? 'new' : 'current'}-password" required minlength="${first ? 6 : 1}"></label><br><button>${first ? 'PIN speichern' : 'Anmelden'}</button></form>
  ${first ? '' : '<p class="mute">PIN vergessen? Am PC hilft die Datei pin-zuruecksetzen.bat im Foremat-Ordner, auf dem Webserver steht die PIN in config.php.</p>'}`}`);
  acts.go = async f => { try { save('token', (await api(first ? 'setup' : 'login', { method: 'POST', body: { pin: f.pin.value } })).token); route(); } catch (e) { toast(e.message); } };
}

// ---------- Admin ----------
async function admin(pg) {
  let d = await api('admin');
  if (pg !== page) return;
  const phone = k => k ? `<span class="on-air">${k} ${k > 1 ? 'Handys' : 'Handy'}</span>` : '<span class="off-air">kein Handy</span>';
  const open = () => d.open.map(r => `<div class="card"><div class="row between"><div><h3>${esc(r.name)}</h3><span class="mute">${fdate(r.date)}, ${esc(r.course)}, ${esc(r.format)}</span></div>
    <div class="row"><a class="btn sec" href="#/live/${r.code}">Rangliste</a><a class="btn sec" href="#/runde/${r.id}">Verwalten</a></div></div>
    <div class="scroll"><table><tr><th>Flight</th><th>Spieler</th><th>Verbunden</th><th class="n">Löcher</th><th></th></tr>${r.flights.map((f, i) => `<tr><td>${i + 1}</td><td>${esc(f.names.join(', '))}</td><td>${phone(f.phones)}</td><td class="n">${f.done}/${r.holes}</td><td class="n"><a href="#/f/${f.code}">Scores ändern</a></td></tr>`).join('')}</table></div></div>`).join('') || '<p>Gerade ist keine Runde offen.</p>';
  app.innerHTML = `<h1>Admin</h1><div class="row"><a class="btn" href="#/neu">Neue Runde anlegen</a><a class="btn sec" href="#/platz/neu">Golfplatz anlegen</a></div>
  <p style="margin-top:14px"><a href="#/runden">${d.rounds} ${d.rounds === 1 ? 'Runde' : 'Runden'}</a> und <a href="#/plaetze">${d.courses} ${d.courses === 1 ? 'Golfplatz' : 'Golfplätze'}</a> gespeichert.</p>
  <h2>Offene Runden</h2><div id="open">${open()}</div>
  <h2>Zugang</h2><div class="grid">
  <div class="card"><h3>PIN ändern</h3>${d.pinInConfig ? '<p>Auf diesem Server steht die PIN in config.php und wird dort geändert.</p>' : `<form data-submit="pin"><label>Bisherige PIN<input name="old" type="password" autocomplete="current-password" required></label><br><label>Neue PIN<input name="neu" type="password" autocomplete="new-password" minlength="6" required></label><br><button>PIN ändern</button></form>`}</div>
  <div class="card"><h3>Angemeldete Geräte</h3><p id="devices"></p><button class="sec" data-act="others" data-wait>Andere Geräte abmelden</button></div></div>
  <h2>Daten</h2><div class="grid">
  <div class="card"><h3>Sicherung</h3><p>Alle Plätze, Runden und Scores als Datei. Sie enthält Namen und Handicaps.</p><button class="sec" data-act="backup" data-wait>Sicherung herunterladen</button></div>
  <div class="card"><h3>Golfplätze übernehmen</h3><p>Liest die Plätze aus einer Sicherung ein, zum Beispiel vom PC auf den Webserver. Vorhandene Plätze bleiben unverändert.</p><label>Sicherung wählen<input type="file" accept=".json,application/json" data-change="restore"></label></div></div>
  <h2>System</h2><p>Datenbank: ${d.mysql ? 'MySQL' : 'lokal auf diesem PC'}. Scans und Fotos einlesen: ${d.claude ? 'eingerichtet' : 'nicht eingerichtet'}.</p>`;
  const devices = () => { $('#devices').textContent = d.devices === 1 ? 'Nur dieses Gerät ist als Admin angemeldet.' : `${d.devices} Geräte sind als Admin angemeldet.`; };
  devices();
  // aktualisiert nur die Statusteile, damit Eingaben in den Formularen erhalten bleiben
  const refresh = async () => { const x = await api('admin'); if (pg !== page) return; d = x; const h = open(); if (h !== refresh.last) $('#open').innerHTML = refresh.last = h; devices(); };
  refresh.last = open();
  timer = setInterval(() => document.hidden || refresh().catch(() => {}), 8000);
  Object.assign(acts, {
    pin: async f => { try { await api('pin', { method: 'POST', body: { old: f.old.value, new: f.neu.value } }); f.reset(); toast('PIN geändert. Andere Geräte wurden abgemeldet.'); await refresh(); } catch (e) { toast(e.message); } },
    others: async () => { await api('logout-others', { method: 'POST', body: {} }); await refresh(); toast('Andere Geräte wurden abgemeldet.'); },
    backup: async () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(await api('backup'))], { type: 'application/json' }));
      a.download = `foremat-sicherung-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
    restore: async el => {
      try {
        const file = el.files[0];
        if (!file) return;
        const b = await file.text().then(JSON.parse).catch(() => null);
        if (b?.app !== 'Foremat' || !Array.isArray(b.courses)) throw new Error('Das ist keine Foremat-Sicherung.');
        const have = await api('courses'), add = b.courses.filter(c => c.id !== 'demo' && !have.some(h => h.name === c.name && h.country === c.country));
        for (const c of add) await api('courses', { method: 'POST', body: c });
        toast(add.length ? `${add.length} ${add.length === 1 ? 'Golfplatz' : 'Golfplätze'} übernommen.` : 'Alle Plätze aus der Sicherung sind schon vorhanden.');
      } catch (e) { toast(e.message); }
      el.value = '';
    },
  });
}

// ---------- Golfplätze ----------
async function courses(pg) {
  const list = await api('courses');
  if (pg !== page) return;
  draw(`<h1>Golfplätze</h1><p><a class="btn" href="#/platz/neu">Golfplatz anlegen</a></p>` + (COUNTRIES.filter(k => list.some(c => c.country === k)).map(k => `<h2>${esc(country(k))}</h2>` +
    list.filter(c => c.country === k).map(c => `<div class="card row between"><div><h3>${esc(c.name)}</h3><span class="mute">${c.holes.length} Löcher, Par ${c.holes.reduce((s, h) => s + h.par, 0)}, ${c.tees.map(t => esc(teeTitle(t)) + (t.table.length ? ' (mit Tabelle)' : '')).join(', ')}</span></div><a class="btn sec" href="#/platz/${esc(c.id)}">Bearbeiten</a></div>`).join('')).join('') || '<p>Noch keine Plätze.</p>'));
}
const newTee = (n, o = {}) => ({ id: uid(), name: '', gender: '', cr: '', slope: '', par: '', lengths: Array(n).fill(''), table: [], ...o });
const teeState = (t, n) => newTee(n, { id: t.id || uid(), name: t.name, gender: t.gender || '', cr: dec(t.cr), slope: t.slope ?? '', par: t.par ?? '',
  lengths: t.lengths?.length === n ? [...t.lengths] : Array(n).fill(''), table: (t.table || []).map(r => ({ from: hcp(r.from), to: hcp(r.to), ch: hcp(r.ch) })) });
const teeTitle = t => (t.name || 'Abschlag') + (t.gender === 'M' ? ' Herren' : t.gender === 'W' ? ' Damen' : '');

async function courseForm(pg, id) {
  const isNew = id === 'neu';
  if (isNew) S = { name: '', country: 'DE', unit: 'm', holes: Array.from({ length: 18 }, () => ({ par: '', si: '' })), tees: [newTee(18, { name: 'Gelb', gender: 'M' }), newTee(18, { name: 'Rot', gender: 'W' })] };
  else {
    const c = (await api('courses')).find(c => c.id === id);
    if (pg !== page) return;
    if (!c) throw new Error('Platz nicht gefunden.');
    S = { ...c, tees: c.tees.map(t => teeState(t, c.holes.length)) };
  }
  const n = () => S.holes.length, parSum = () => S.holes.reduce((s, h) => s + (+h.par || 0), 0);
  const types = 'application/pdf,image/*', pick = `PDF${me.claude ? ' oder Foto' : ''} wählen`;

  const teeCard = (t, i) => `<div class="card"><div class="grid small">
    <label>Farbe oder Name<input data-b="tees.${i}.name" data-change="title" value="${esc(t.name)}"></label>
    <label>Für<select data-b="tees.${i}.gender" data-change="title">${opt('', 'alle', t.gender)}${opt('M', 'Herren', t.gender)}${opt('W', 'Damen', t.gender)}</select></label>
    <label>Course Rating<input data-b="tees.${i}.cr" inputmode="decimal" placeholder="z. B. 71,2" value="${esc(t.cr)}"></label>
    <label>Slope<input data-b="tees.${i}.slope" inputmode="numeric" placeholder="z. B. 128" value="${esc(t.slope)}"></label>
    <label>Par<input data-b="tees.${i}.par" inputmode="numeric" placeholder="wie Platz" value="${esc(t.par)}"></label></div>
    <details data-i="${i}"${t.open ? ' open' : ''}><summary>Vorgabentabelle: ${t.table.length ? t.table.length + ' Zeilen' : 'keine, es gilt die WHS-Formel'}</summary>
    ${t.table.length ? `<table class="edit" style="max-width:420px"><tr><th>Index von</th><th>bis</th><th>Course Handicap</th><th></th></tr>${t.table.map((r, j) => `<tr>
      ${[['from', 'Index von'], ['to', 'Index bis'], ['ch', 'Course Handicap']].map(([k, l]) => `<td><input aria-label="${l}" data-b="tees.${i}.table.${j}.${k}" value="${esc(r[k])}"></td>`).join('')}
      <td><button class="del" data-act="delRow" data-i="${i}" data-j="${j}" aria-label="Zeile löschen">×</button></td></tr>`).join('')}</table>` : ''}
    <div class="row"><button class="sec" data-act="addRow" data-i="${i}">Zeile hinzufügen</button>${t.table.length ? `<button class="del" data-act="clearRows" data-i="${i}">Tabelle leeren</button>` : ''}</div></details>
    <button class="del" data-act="delTee" data-i="${i}">Abschlag entfernen</button></div>`;

  const show = () => draw(`<h1>${isNew ? 'Golfplatz anlegen' : esc(S.name)}</h1>
  <p>Lade die Unterlagen hoch oder trage alles von Hand ein. Eingelesene Werte kannst du vor dem Speichern prüfen und ändern.</p>
  <div class="grid"><div class="card sand"><h3>1. Scorekarte</h3><p>Löcher, Par, Stroke Index, Längen und Abschläge.</p><label>${pick}<input type="file" data-change="scorecard" accept="${types}"></label></div>
  <div class="card sand"><h3>2. Spielvorgaben</h3><p>Tabelle mit Course Handicap je Index und Abschlag.</p><label>${pick}<input type="file" data-change="handicap" accept="${types}"></label></div></div>
  <p class="mute">${me.claude ? 'Scans, Fotos und schwer lesbare PDFs werden zum Auslesen an Claude (Anthropic) übertragen.' : 'Nach dem Auswählen liest Foremat die Datei sofort und füllt die Felder unten aus. Das klappt mit PDFs, in denen sich der Text markieren lässt. Für Scans und Fotos braucht Foremat einen Claude-Zugang (siehe LIESMICH).'}</p>
  ${S.notes ? `<div class="note" id="notes" role="status"><strong>${esc(S.notes.title)}</strong>${S.notes.list.length ? `<ul>${S.notes.list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${S.notes.lines?.length ? `<details><summary>Erkannter Text aus der Datei</summary><pre>${esc(S.notes.lines.join('\n'))}</pre></details>` : ''}</div>` : ''}
  <h2>Platz</h2><div class="grid"><label>Name<input data-b="name" value="${esc(S.name)}"></label>
  <label>Land<select data-b="country">${COUNTRIES.map(c => opt(c, country(c), S.country)).join('')}</select></label>
  <label>Löcher<select data-change="count">${opt(18, '18', n())}${opt(9, '9', n())}</select></label>
  <label>Längen in<select data-b="unit">${opt('m', 'Meter', S.unit)}${opt('yd', 'Yards', S.unit)}</select></label></div>
  <h2>Abschläge und Spielvorgaben</h2>${S.tees.map(teeCard).join('')}<button class="sec" data-act="addTee">Abschlag hinzufügen</button>
  <h2>Löcher</h2><div class="scroll"><table class="edit"><tr><th>Loch</th><th>Par</th><th>Stroke Index</th>${S.tees.map((t, i) => `<th data-th="${i}">${esc(teeTitle(t))}</th>`).join('')}</tr>
  ${S.holes.map((h, i) => `<tr><td>${i + 1}</td><td><input aria-label="Par Loch ${i + 1}" inputmode="numeric" data-b="holes.${i}.par" value="${esc(h.par)}"></td><td><input aria-label="Stroke Index Loch ${i + 1}" inputmode="numeric" data-b="holes.${i}.si" value="${esc(h.si)}"></td>${S.tees.map((t, k) => `<td><input aria-label="Länge Loch ${i + 1}, ${esc(teeTitle(t))}" inputmode="numeric" data-b="tees.${k}.lengths.${i}" value="${esc(t.lengths[i])}"></td>`).join('')}</tr>`).join('')}</table></div><p class="mute">Längen sind freiwillig.</p>
  <div class="row"><button data-act="save" data-wait>Golfplatz speichern</button><a class="btn sec" href="#/plaetze">Abbrechen</a>${isNew ? '' : '<button class="del" data-act="remove">Golfplatz löschen</button>'}</div>`);
  // merkt sich vor dem Neuzeichnen, welche Tabellen aufgeklappt sind
  const keep = () => app.querySelectorAll('details[data-i]').forEach(d => { if (S.tees[d.dataset.i]) S.tees[d.dataset.i].open = d.open; });
  const edit = fn => b => { keep(); fn(b); show(); };

  async function upload(el, kind, apply) {
    if (!el.files[0]) return;
    const tees = S.tees.map(t => ({ id: t.id, name: t.name, gender: t.gender || null, cr: num(t.cr) || 0, slope: num(t.slope) || 0, par: num(t.par) || parSum() || 72 }));
    const ask = me.claude && (file => { const f = new FormData(); f.append('file', file); return api('import/' + kind, { method: 'POST', body: f }); });
    const name = el.files[0].name;
    keep();
    S.notes = { title: `„${name}“ wird gelesen …`, list: [] };
    const job = Importer.run(kind, el.files[0], tees, n(), ask);
    show();
    $('#notes').scrollIntoView({ block: 'center' });
    app.querySelectorAll('input[type=file]').forEach(x => x.disabled = true);
    try { const d = await job; if (pg !== page) return; keep(); apply(d); S.notes.title = `„${name}“: ${S.notes.title}`; S.notes.lines = d.lines; }
    catch (e) { if (pg !== page) return; keep(); S.notes = { title: `„${name}“ wurde nicht eingelesen. ${e.message}`, list: [], lines: e.lines }; }
    draw.last = null;
    show();
    $('#notes').scrollIntoView({ block: 'center' });
  }

  Object.assign(acts, {
    title: () => app.querySelectorAll('[data-th]').forEach(h => h.textContent = teeTitle(S.tees[h.dataset.th])),
    count: edit(el => { const k = +el.value, fit = (a, v) => Array.from({ length: k }, (_, i) => a[i] ?? v()); S.holes = fit(S.holes, () => ({ par: '', si: '' })); S.tees.forEach(t => t.lengths = fit(t.lengths, () => '')); }),
    addTee: edit(() => S.tees.push(newTee(n()))),
    delTee: edit(b => S.tees.splice(b.dataset.i, 1)),
    addRow: edit(b => S.tees[b.dataset.i].table.push({ from: '', to: '', ch: '' })),
    delRow: edit(b => S.tees[b.dataset.i].table.splice(b.dataset.j, 1)),
    clearRows: edit(b => { S.tees[b.dataset.i].table = []; }),
    scorecard: el => upload(el, 'scorecard', d => {
      const k = d.holes.length === 9 ? 9 : 18, old = S.tees;
      S.name ||= d.name || '';
      if (ISO.includes(d.country)) S.country = d.country;
      if (d.unit === 'yd' || d.unit === 'm') S.unit = d.unit;
      S.holes = Array.from({ length: k }, (_, i) => ({ par: d.holes[i]?.par ?? '', si: d.holes[i]?.si ?? '' }));
      if (d.tees.length) S.tees = d.tees.map(t => {
        const s = teeState(t, k), o = old.find(o => o.name.toLowerCase() === t.name.toLowerCase() && o.gender === (t.gender || ''));
        return o ? { ...s, id: o.id, table: o.table, cr: s.cr || o.cr, slope: s.slope || o.slope } : s;
      });
      else S.tees.forEach(t => t.lengths = Array(k).fill(''));
      S.notes = { title: 'Scorekarte eingelesen. Bitte prüfe die Werte und das Land, bevor du speicherst.', list: d.notes };
    }),
    handicap: el => upload(el, 'handicap', d => {
      const list = [...d.notes], claimed = new Set();
      if (d.name && (!S.name || d.name.includes(S.name))) S.name = d.name;
      d.tables.forEach(x => {
        let t = S.tees.find(t => t.id === x.match);
        // Auf der Scorekarte steht eine Farbe oft nur einmal, in der Tabelle aber für Herren und Damen: dann Abschlag verdoppeln
        if (t && claimed.has(t)) { const twin = { ...t, id: uid(), gender: x.gender || '', lengths: [...t.lengths], table: [] }; S.tees.splice(S.tees.indexOf(t) + 1, 0, twin); t = twin; }
        if (t && !t.gender) t.gender = x.gender || '';
        if (!t) { t = newTee(n(), { name: x.name, gender: x.gender || '' }); S.tees.push(t); list.push(`${x.name}: Es gab keinen passenden Abschlag, deshalb wurde er neu angelegt.`); }
        claimed.add(t);
        if (x.cr) t.cr = dec(x.cr);
        if (x.slope) t.slope = x.slope;
        if (x.par) t.par = x.par;
        if (x.rows.length) t.table = x.rows.map(r => ({ from: hcp(r.hi_from), to: hcp(r.hi_to), ch: hcp(r.ch) }));
      });
      S.notes = { title: `Spielvorgaben für ${d.tables.length} ${d.tables.length === 1 ? 'Abschlag' : 'Abschläge'} eingelesen. Bitte prüfe die Werte, bevor du speicherst.`, list };
    }),
    save: async () => {
      const row = r => { const a = num(r.from), b = num(r.to), ok = a !== null && b !== null; return { from: ok ? Math.min(a, b) : a, to: ok ? Math.max(a, b) : b, ch: num(r.ch) }; };
      const body = { name: S.name.trim(), country: S.country, unit: S.unit, holes: S.holes.map(h => ({ par: num(h.par), si: num(h.si) })),
        tees: S.tees.map(t => ({ id: t.id, name: t.name.trim(), gender: t.gender || null, cr: num(t.cr), slope: num(t.slope), par: num(t.par) ?? parSum(),
          lengths: t.lengths.some(x => x !== '') ? t.lengths.map(num) : [], table: t.table.filter(r => r.from + r.to + r.ch !== '').map(row) })) };
      await api(isNew ? 'courses' : 'courses/' + id, { method: isNew ? 'POST' : 'PUT', body });
      location.hash = '#/plaetze';
    },
    remove: async () => { if (confirm(`„${S.name}“ löschen? Bereits angelegte Runden bleiben erhalten.`)) { await api('courses/' + id, { method: 'DELETE' }); location.hash = '#/plaetze'; } },
  });
  show();
}

// ---------- Runden ----------
async function rounds(pg) {
  const list = await api('rounds');
  if (pg !== page) return;
  draw(`<h1>Runden</h1><p><a class="btn" href="#/neu">Neue Runde anlegen</a></p>` + (list.map(r => `<div class="card row between"><div><h3>${esc(r.name)}</h3><span class="mute">${fdate(r.date)}, ${esc(r.course)}, ${esc(r.format)}, ${r.players} Spieler${r.finished ? ', abgeschlossen' : ''}</span></div><a class="btn sec" href="#/runde/${r.id}">Öffnen</a></div>`).join('') || '<p>Noch keine Runden.</p>'));
}

async function roundForm(pg, id) {
  const [list, old] = await Promise.all([api('courses'), id ? api('rounds/' + id) : null]);
  if (pg !== page) return;
  if (old && !list.some(c => c.id === old.round.course.id)) list.push(old.round.course);
  const F = me.formats, blank = () => ({ name: '', hi: '', gender: 'M', tee: '', team: 1 }), four = () => ({ players: [blank(), blank(), blank(), blank()] });
  const course = () => list.find(c => c.id === S.course);
  const teams = f => { f.players.forEach((p, i) => p.team = +S.teamSize === 4 || i < 2 ? 1 : 2); return f; };
  // passender Abschlag für Damen oder Herren
  const teeFor = p => { const ts = course()?.tees || []; p.tee = (ts.find(t => t.gender === p.gender) || ts.find(t => !t.gender) || ts[0])?.id || ''; };
  const defaults = () => { const f = F[S.format]; S.scoring = Array.isArray(f.scoring) ? f.scoring[0] : 'stableford'; S.teamSize = f.sizes ? 2 : null; S.allowance = f.allowance; S.flights.forEach(teams); };
  if (old) {
    const r = old.round;
    S = { ...r, country: r.course.country, course: r.course.id, flights: r.flights.map(f => ({ id: f.id, players: f.players.map(p => ({ ...p, hi: hcp(p.hi) })) })) };
  } else {
    const c = list.find(c => c.id !== 'demo') || list[0], now = new Date();
    S = { name: '', date: new Date(now - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10), country: c?.country || 'DE', course: c?.id || '', format: 'stableford', scoring: 'stableford', teamSize: null, allowance: 95, holes: 'all', flights: [] };
    S.flights.push(teams(four()));
  }

  function show() {
    const c = course(), f = F[S.format], have = COUNTRIES.filter(k => list.some(c => c.country === k)), here = list.filter(c => c.country === S.country);
    S.flights.forEach(fl => fl.players.forEach(p => { if (!c?.tees.some(t => t.id === p.tee)) teeFor(p); }));
    const pick = f.team && +S.teamSize !== 4;
    const player = (p, i, j) => `<div class="player${pick ? '' : ' noteam'}">
      <label>Name<input data-b="flights.${i}.players.${j}.name" value="${esc(p.name)}" autocomplete="off"></label>
      <label>Index<input data-b="flights.${i}.players.${j}.hi" placeholder="18,4" value="${esc(p.hi)}" autocomplete="off"></label>
      <label class="gender">Wertung<select data-change="gender" data-i="${i}" data-j="${j}">${opt('M', 'Herren', p.gender)}${opt('W', 'Damen', p.gender)}</select></label>
      <label class="tee">Abschlag<select data-b="flights.${i}.players.${j}.tee">${(c?.tees || []).map(t => opt(t.id, teeTitle(t), p.tee)).join('')}</select></label>
      ${pick ? `<label class="team">Team<select data-b="flights.${i}.players.${j}.team">${opt(1, 'Team 1', p.team)}${opt(2, 'Team 2', p.team)}</select></label>` : ''}
      <button class="del" data-act="delP" data-i="${i}" data-j="${j}" aria-label="Spieler ${j + 1} entfernen">×</button></div>`;
    draw(`<h1>${id ? 'Runde bearbeiten' : 'Neue Runde'}</h1>
    ${id ? '<div class="note">Links und Scores bleiben erhalten. Nur beim Wechsel zu oder von einer Teamform mit einem Ball (Scramble, Vierer) gehen eingetragene Scores nicht mit.</div>' : ''}
    <div class="grid"><label>Name der Runde<input data-b="name" placeholder="z. B. Mallorca Tag 1" value="${esc(S.name)}"></label><label>Datum<input type="date" data-b="date" value="${esc(S.date)}"></label></div>
    <h2>Platz und Spielform</h2><div class="grid">
    <label>Land<select data-change="country">${have.length ? `<optgroup label="Mit Golfplätzen">${have.map(k => opt(k, country(k), S.country)).join('')}</optgroup>` : ''}<optgroup label="Weitere Länder">${COUNTRIES.filter(k => !have.includes(k)).map(k => opt(k, country(k), S.country)).join('')}</optgroup></select></label>
    <label>Golfplatz<select data-change="course"${here.length ? '' : ' disabled'}>${here.map(c => opt(c.id, c.name, S.course)).join('') || '<option>Noch kein Platz</option>'}</select></label>
    <label>Spielform<select data-change="format">${Object.entries(F).filter(([k, v]) => !v.off || k === S.format).map(([k, v]) => opt(k, v.name, S.format)).join('')}</select></label>
    ${f.sizes ? `<label>Teamgröße<select data-change="size">${opt(2, '2er-Team', S.teamSize)}${opt(4, '4er-Team', S.teamSize)}</select></label>` : ''}
    ${Array.isArray(f.scoring) ? `<label>Zählweise<select data-change="scoring">${f.scoring.map(k => opt(k, { stableford: 'Stableford-Punkte', stroke: 'Zählspiel (Schläge)', match: 'Lochspiel' }[k], S.scoring)).join('')}</select></label>` : ''}
    ${c?.holes.length === 18 ? `<label>Löcher<select data-b="holes">${opt('all', '1 bis 18', S.holes)}${opt('front', '1 bis 9', S.holes)}${opt('back', '10 bis 18', S.holes)}</select></label>` : ''}
    ${f.gross ? '' : `<label>Vorgabenanteil in %<input type="number" min="0" max="100" data-b="allowance" value="${esc(S.allowance)}"></label>`}</div>
    ${here.length ? '' : `<p style="margin-top:14px">In ${esc(country(S.country))} ist noch kein Platz angelegt. <a href="#/platz/neu">Golfplatz anlegen</a></p>`}
    <p class="mute" style="margin-top:12px">${esc(f.info)}${f.kind === 'oneball' ? ' Die Teamvorgabe entsteht automatisch aus den Einzelvorgaben. 100 % ist der empfohlene WHS-Wert.' : ''}${+S.teamSize === 4 ? ' Fehlt jemand, geht es auch zu dritt.' : ''}</p>
    <h2>Flights</h2><p class="mute">Plus-Handicaps mit + eingeben, zum Beispiel +1,4. Leere Zeilen werden ignoriert.</p>
    ${S.flights.map((fl, i) => `<div class="card"><h3>Flight ${i + 1}</h3>${fl.players.map((p, j) => player(p, i, j)).join('')}
      <div class="row">${fl.players.length < 4 ? `<button class="sec" data-act="addP" data-i="${i}">Spieler hinzufügen</button>` : ''}${S.flights.length > 1 ? `<button class="del" data-act="delF" data-i="${i}">Flight entfernen</button>` : ''}</div></div>`).join('')}
    <button class="sec" data-act="addF">Flight hinzufügen</button>
    <div class="row" style="margin-top:28px"><button data-act="save" data-wait>${id ? 'Änderungen speichern' : 'Runde anlegen'}</button><a class="btn sec" href="#/${id ? 'runde/' + id : 'runden'}">Abbrechen</a></div>`);
  }
  Object.assign(acts, {
    country: el => { S.country = el.value; S.course = list.find(c => c.country === S.country)?.id || ''; show(); },
    course: el => { S.course = el.value; show(); },
    format: el => { S.format = el.value; defaults(); show(); },
    size: el => { S.teamSize = +el.value; S.allowance = F[S.format].sizes[S.teamSize]; S.flights.forEach(teams); show(); },
    scoring: el => { const f = F[S.format]; S.scoring = el.value; if (f.matchAllowance) S.allowance = S.scoring === 'match' ? f.matchAllowance : f.allowance; show(); },
    gender: el => { const p = S.flights[el.dataset.i].players[el.dataset.j]; p.gender = el.value; teeFor(p); show(); },
    addP: b => { const ps = S.flights[b.dataset.i].players; ps.push({ ...blank(), team: +S.teamSize !== 4 && ps.length >= 2 ? 2 : 1 }); show(); },
    delP: b => { const ps = S.flights[b.dataset.i].players; ps.splice(b.dataset.j, 1); if (!ps.length) ps.push(blank()); show(); },
    addF: () => { S.flights.push(teams(four())); show(); },
    delF: b => { if (!S.flights[b.dataset.i].players.some(p => p.name) || confirm(`Flight ${+b.dataset.i + 1} entfernen?`)) { S.flights.splice(b.dataset.i, 1); show(); } },
    save: async () => {
      const c = course();
      if (!c) throw new Error('Bitte einen Golfplatz wählen.');
      const flights = S.flights.map(f => ({ id: f.id, players: f.players.filter(p => p.name.trim() || String(p.hi).trim()).map(p => ({ id: p.id, name: p.name.trim(), hi: num(p.hi), gender: p.gender, tee: p.tee, team: +p.team })) })).filter(f => f.players.length);
      if (!flights.length) throw new Error('Bitte mindestens einen Spieler eintragen.');
      const body = { name: S.name.trim() || c.name, date: S.date, course: S.course, format: S.format, scoring: S.scoring, teamSize: S.teamSize, allowance: num(S.allowance), holes: c.holes.length === 18 ? S.holes : 'all', flights };
      location.hash = '#/runde/' + (await api(id ? 'rounds/' + id : 'rounds', { method: id ? 'PUT' : 'POST', body })).id;
    },
  });
  show();
}

async function roundView(pg, id) {
  const r = await api('rounds/' + id), rd = r.round, base = me.shareUrl || location.origin + location.pathname;
  const link = f => `${base}#/f/${f.code}`, view = `${base}#/live/${r.code}`;
  if (pg !== page) return;
  const qrs = [view, ...rd.flights.map(link)].map(qrSvg);
  draw(`<h1>${esc(rd.name)}</h1><p>${fdate(rd.date)}, ${esc(rd.course.name)}, ${esc(me.formats[rd.format].name)}${rd.teamSize ? ` im ${rd.teamSize}er-Team` : ''}${me.formats[rd.format].gross ? '' : `, ${rd.allowance} % Vorgabenanteil`}</p>
  <div class="row"><a class="btn" href="#/live/${r.code}">Live-Rangliste</a><a class="btn sec" href="#/bearbeiten/${id}">Bearbeiten</a><button class="sec" data-act="finish">${rd.finished ? 'Runde wieder öffnen' : 'Runde abschließen'}</button><button class="del" data-act="remove">Löschen</button></div>
  <h2>Handys verbinden</h2><p>In jedem Flight scannt mindestens eine Person den QR-Code und trägt die Scores ein. Weitere Handys im selben Flight sind möglich.</p>
  ${rd.flights.map((f, i) => `<div class="card flight"><div class="qr">${qrs[i + 1]}</div><div><h3>Flight ${i + 1}</h3><p data-phone="${f.id}"></p>
  <table>${r.units.filter(u => u.flight === i).map(u => `<tr><td>${esc(u.name)}</td><td class="mute">${esc(u.teeName)}${u.source === 'Tabelle' ? ', aus Tabelle' : ''}</td><td class="n">${me.formats[rd.format].gross ? 'Brutto' : `Vorgabe <strong>${hcp(u.ph)}</strong>`}</td></tr>`).join('')}</table>
  <div class="row" style="margin-top:12px"><a class="btn sec" href="#/f/${f.code}">Scores öffnen</a><button class="sec" data-act="copy" data-t="${esc(link(f))}">Link kopieren</button></div></div></div>`).join('')}
  <h2>Zuschauer</h2><div class="card sand flight"><div class="qr">${qrs[0]}</div><div><p>Nur ansehen, ohne Eingabe. Code: <strong class="big">${r.code}</strong></p><button class="sec" data-act="copy" data-t="${esc(view)}">Link kopieren</button></div></div>`);
  const phones = p => app.querySelectorAll('[data-phone]').forEach(e => { const k = p[e.dataset.phone] || 0; e.className = k ? 'on-air' : 'off-air'; e.textContent = k ? `${k} ${k > 1 ? 'Handys' : 'Handy'} verbunden` : 'Kein Handy verbunden'; });
  phones(r.phones);
  timer = setInterval(async () => { try { const x = await api('rounds/' + id); if (pg === page) phones(x.phones); } catch { /* nächster Versuch folgt */ } }, 5000);
  Object.assign(acts, {
    copy: async b => { try { await navigator.clipboard.writeText(b.dataset.t); toast('Link kopiert.'); } catch { prompt('Link kopieren:', b.dataset.t); } },
    finish: async () => { if (rd.finished || confirm('Runde abschließen? Danach sind keine Eingaben mehr möglich, bis du sie wieder öffnest.')) { await api(`rounds/${id}/finish`, { method: 'POST', body: { finished: !rd.finished } }); route(); } },
    remove: async () => { if (confirm(`„${rd.name}“ mit allen Scores endgültig löschen?`)) { await api('rounds/' + id, { method: 'DELETE' }); location.hash = '#/runden'; } },
  });
}

addEventListener('hashchange', route);
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
