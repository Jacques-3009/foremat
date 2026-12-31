'use strict';
// Startseite, Anmeldung von Organisatoren und Admin, Admin-Ansicht. Nutzt die Helfer aus app.js.
const post = (p, body = {}) => api(p, { method: 'POST', body });
// Formular-Aktion: zeigt Fehler an und sperrt den Knopf, solange die Anfrage läuft
const submit = fn => async f => {
  const b = f.querySelector('button');
  b.disabled = true;
  try { await fn(f); } catch (e) { toast(e.message); }
  b.disabled = false;
};
const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
const enter = (r, hash) => { save('token', r.token); go(hash); };
const passField = (label, name, isNew) => `<label>${label}<input name="${name}" type="password" autocomplete="${isNew ? 'new' : 'current'}-password" required${isNew ? ' minlength="8"' : ''}></label>`;
const privacy = () => ` <a href="${esc($('#privacy').href)}" target="_blank" rel="noopener">Datenschutzerklärung</a>`; // Adresse steht in index.html
const STATE = { draft: 'in Vorbereitung', live: 'läuft', pause: 'nächster Tag folgt', done: 'beendet' };
const liveButton = code => `<a class="livebtn" href="#/live/${esc(code)}"><i></i>Live</a>`;

function home() {
  const adm = me.role === 'admin';
  draw(`<section class="hero"><h1>Jeder Platz. Jedes Spiel.</h1><p>Gib den Code deines Turniers ein oder öffne den Einladungslink, den du bekommen hast.</p>
  <form data-submit="join"><input name="code" aria-label="Code des Turniers" placeholder="Code" autocapitalize="characters" autocomplete="off" required><button>Öffnen</button></form></section>
  ${me.role ? `<div class="row"><a class="btn" href="#/neu">Turnier oder eigene Runde anlegen</a><a class="btn sec" href="#/turniere">${adm ? 'Alle Turniere' : 'Meine Turniere'}</a>${adm ? '<a class="btn sec" href="#/admin">Admin-Ansicht</a>' : ''}</div>`
    : `<h2>Dein eigenes Turnier</h2><p>Registriere dich als Organisator, wähle Golfplatz und Spielform und lade deine Spielpartner per Link ein.</p>
      <div class="row"><a class="btn" href="#/registrieren">Als Organisator registrieren</a><a class="btn sec" href="#/anmelden">Anmelden</a></div>`}
  ${me.role ? '' : '<p class="foot"><a href="#/admin">Als Admin anmelden</a></p>'}`);
  acts.join = f => { const c = f.code.value.trim().toUpperCase(); location.hash = `#/${c.length > 6 ? 'f' : 'live'}/${encodeURIComponent(c)}`; };
}

// ---------- Organisator ----------
function signIn() {
  draw(`<h1>Anmelden</h1><form data-submit="go" class="card narrow"><label>E-Mail-Adresse<input name="email" type="email" autocomplete="username" required></label>${passField('Passwort', 'password')}<button>Anmelden</button></form>
  <p><a href="#/passwort-vergessen">Passwort vergessen?</a></p><p>Noch kein Konto? <a href="#/registrieren">Als Organisator registrieren</a></p>`);
  acts.go = submit(async f => enter(await post('login-user', { email: f.email.value, password: f.password.value }), '#/turniere'));
}
const nameFields = p => `<label>Nachname<input name="last" autocomplete="family-name" maxlength="40" value="${esc(p?.last)}" required></label><label>Vorname<input name="first" autocomplete="given-name" maxlength="40" value="${esc(p?.first)}" required></label>`;
const adsField = on => `<label class="check"><input name="ads" type="checkbox"${on ? ' checked' : ''}><span>${esc(me.adsText)} <span class="mute">(freiwillig)</span></span></label>`;
const termsField = need => `<label class="check"><input name="terms" type="checkbox"${need ? ' required' : ''}><span>Ich stimme den <a href="nutzungsbedingungen/" target="_blank" rel="noopener">Nutzungsbedingungen</a> zu.</span></label>`;
const KIND = { '': 'keine Angabe', privat: 'Privat oder Freundeskreis', club: 'Golfclub', firma: 'Firma', reise: 'Reisegruppe' };
function register() {
  draw(`<h1>Als Organisator registrieren</h1><form data-submit="go" class="card narrow">${nameFields()}<label>E-Mail-Adresse<input name="email" type="email" autocomplete="username" required></label>${passField('Passwort (mindestens 8 Zeichen)', 'password', true)}
  <label class="check"><input name="consent" type="checkbox" required><span>Ich bin einverstanden, dass mein Name und meine E-Mail-Adresse für mein Konto gespeichert werden. Meinen Namen sehen auch die Spieler, die ich einlade.${privacy()}</span></label>${termsField(true)}${adsField(false)}<button>Registrieren</button></form>
  <p>Schon registriert? <a href="#/anmelden">Anmelden</a></p>`);
  acts.go = submit(async f => {
    const r = await post('register', { last: f.last.value, first: f.first.value, email: f.email.value, password: f.password.value, consent: f.consent.checked, terms: f.terms.checked, ads: f.ads.checked });
    if (r.token) return enter(r, '#/turniere');
    draw(`<h1>Fast geschafft</h1><p>Wir haben dir eine E-Mail an <strong>${esc(f.email.value)}</strong> geschickt. Öffne den Link darin, um dein Konto zu bestätigen. Schau auch im Spam-Ordner nach.</p>`);
  });
}
// Organisator mit älterem Konto: einmal zustimmen, danach geht es auf der gewünschten Seite weiter
function askTerms() {
  draw(`<h1>Nutzungsbedingungen</h1><p>Für Foremat gelten jetzt Nutzungsbedingungen. Bitte stimme ihnen einmal zu, dann geht es weiter.</p><form data-submit="go" class="card narrow">${termsField(true)}<button>Weiter</button></form><p class="mute">Deine Turniere und die Eingabe der Scores laufen unverändert weiter. Möchtest du nicht zustimmen, kannst du dein <a href="#/konto">Konto löschen</a>.</p>`);
  acts.go = submit(async f => { await post('terms', { terms: f.terms.checked }); route(); });
}
function confirmAccount(_, token) {
  draw(`<h1>Konto bestätigen</h1><p>Gib das Passwort ein, das du bei der Registrierung gewählt hast.</p><form data-submit="go" class="card narrow">${passField('Passwort', 'password')}<button>Konto bestätigen</button></form>`);
  acts.go = submit(async f => enter(await post('verify', { token, password: f.password.value }), '#/turniere'));
}
function forgot() {
  draw(`<h1>Passwort vergessen</h1>${me.mail ? `<form data-submit="go" class="card narrow"><label>E-Mail-Adresse<input name="email" type="email" autocomplete="username" required></label><button>Link anfordern</button></form>`
    : `<p>Schreib bitte eine E-Mail an <a href="mailto:${esc(me.adminMail)}?subject=${encodeURIComponent('Foremat: Passwort vergessen')}">${esc(me.adminMail)}</a>. Der Admin schickt dir einen Link für ein neues Passwort.</p>`}`);
  acts.go = submit(async f => { await post('forgot', { email: f.email.value }); draw('<h1>E-Mail unterwegs</h1><p>Wenn es ein Konto mit dieser Adresse gibt, bekommst du gleich einen Link für ein neues Passwort.</p>'); });
}
function newPassword(_, token) {
  draw(`<h1>Neues Passwort</h1><form data-submit="go" class="card narrow">${passField('Neues Passwort (mindestens 8 Zeichen)', 'password', true)}<button>Passwort speichern</button></form>`);
  acts.go = submit(async f => { await post('reset', { token, password: f.password.value }); toast('Passwort gespeichert. Bitte melde dich an.'); go('#/anmelden'); });
}
// Scorekarte eines Einzelmatches aus dem Konto: Löcher als Spalten, wie bei der Turnier-Scorekarte
async function einzelCard(pg, id) {
  const d = await api('einzel/' + id);
  if (pg !== page) return;
  const H = d.holes, n = H.length, split = n > 9 ? 9 : 0; // ab 10 Löchern: Out nach dem 9. Loch
  const sum = (hs, f) => hs.reduce((s, h) => s + (+f(h) || 0), 0);
  const has = (hs, k) => hs.some(h => h[k] !== null);
  const mark = (v, par) => v === 0 ? 'str' : v <= par - 2 ? 'eagle' : v < par ? 'birdie' : v === par ? 'par' : v === par + 1 ? 'bogey' : 'double';
  const ticks = k => k ? `<span class="ticks">${'<span class="tk"></span>'.repeat(k)}</span>` : '';
  const cells = (cell, sumOf) => H.slice(0, split || n).map(h => `<td class="n">${cell(h)}</td>`).join('')
    + (split ? `<td class="n out"><strong>${sumOf(H.slice(0, split))}</strong></td>` + H.slice(split).map(h => `<td class="n">${cell(h)}</td>`).join('') : '')
    + `<td class="n${split ? ' in' : ''}"><strong>${sumOf(H)}</strong></td>`;
  const head = `<tr><th>Spieler</th>${H.slice(0, split || n).map(h => `<th class="n">${h.hole}</th>`).join('')}${split ? `<th class="n out">Out</th>${H.slice(split).map(h => `<th class="n">${h.hole}</th>`).join('')}` : ''}<th class="n${split ? ' in' : ''}">${split ? 'In' : 'Summe'}</th></tr>`;
  acts.print = () => { document.body.classList.add('printcard'); addEventListener('afterprint', () => document.body.classList.remove('printcard'), { once: true }); window.print(); };
  const stat = (k, label) => has(H, k) ? `<tr class="putts"><td>${label}</td>${cells(h => h[k] ?? '', hs => has(hs, k) ? sum(hs, h => h[k]) : '')}</tr>` : '';
  draw(`<div class="row between noprint"><p><a class="btn sec" href="#/konto">Zurück zum Konto</a></p><button data-act="print">Drucken / als PDF speichern</button></div>
    <div class="card" id="printcard"><h2 class="ponly">${esc(d.name)}, ${esc(d.course)}</h2><h3>Scorekarte: ${esc(d.round)}</h3><p class="mute">${fdate(d.date)}, ${esc(d.course)}, ${esc(d.format)}</p>
    <div class="scroll"><table class="scard">${head}
    <tr class="parrow"><td>Par</td>${cells(h => h.par, hs => sum(hs, h => h.par))}</tr>
    <tr class="sirow"><td>Index</td>${cells(h => h.si, () => '')}</tr>
    <tr class="vg"><td>Vorgabe</td>${cells(h => ticks(h.shots), hs => sum(hs, h => h.shots) || '')}</tr>
    <tr><td>${esc(d.name)}</td>${cells(h => h.strokes === null ? '' : `<span class="sc ${mark(h.strokes, h.par)}">${h.strokes === 0 ? 'Str.' : h.strokes}</span>`, hs => sum(hs, h => h.strokes))}</tr>
    <tr class="pts"><td>Brutto</td>${cells(h => h.strokes ? h.brutto : '', hs => sum(hs, h => h.brutto))}</tr>
    <tr class="pts"><td>Netto</td>${cells(h => h.strokes ? h.netto : '', hs => sum(hs, h => h.netto))}</tr>
    ${stat('putts', 'Putts')}${stat('bunker', 'Bunker')}${stat('pen', 'Straf')}
    </table></div></div>`);
}

// Einzelmatch-Ergebnisse aus allen Turnieren, bei denen die E-Mail-Adresse im Kader steht
const EICON = { platz: '📍', r18: '🏌️', r9: '🌗', brutto: '🎯', netto: '🏅', putts: '⛳', bunker: '🏖️', straf: '⚠️' };
// Einzelmatch-Ergebnisse, gruppiert nach Golfplatz: Anzahl 18- und 9-Loch-Runden, je Runde Brutto, Netto, Putts, Bunker, Strafen
// Suche, Jahr und Sortierung wirken auf die Liste; innerhalb eines Golfplatzes stehen die Matches nach Datum
const einzelAccount = (rows, q = '', year = '', desc = true) => {
  const term = q.trim().toLowerCase();
  const list = rows.filter(r => (!year || r.date.slice(0, 4) === year) && (!term || `${r.course.name} ${r.round} ${r.date} ${fdate(r.date)}`.toLowerCase().includes(term)))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) * (desc ? -1 : 1));
  const shown = desc ? list.slice(0, 3) : list; // „Neueste zuerst“: nur die 3 neuesten
  const courses = new Map();
  const visible = new Set(shown); // nur diese Zeilen erscheinen in der Tabelle; Summen und Zählungen beziehen alle Matches ein
  list.forEach(r => { const k = r.course.id; if (!courses.has(k)) courses.set(k, { ...r.course, rounds: [] }); courses.get(k).rounds.push(r); });
  const sum = (list, k) => list.reduce((a, r) => a + (r[k] || 0), 0);
  const block = c => {
    const n9 = c.rounds.filter(r => r.nine).length, n18 = c.rounds.length - n9;
    const stat = (r, k) => r.statHoles ? r[k] : '–';
    return `<div class="card"><div class="row between"><h3>${EICON.platz} ${esc(c.name)}${c.country ? ` <small class="mute">${esc(c.country)}</small>` : ''}</h3><div class="row">${c.rounds.map(r => `<a class="btn sec" href="#/einzelkarte/${r.id}">Scorekarte${c.rounds.length > 1 ? ` ${fdate(r.date)}` : ''}</a> <button class="del" data-act="einzelHide" data-id="${r.id}" data-date="${fdate(r.date)}">Löschen</button>`).join('')}</div></div>
      <p>${EICON.r18} ${n18} × 18 Loch &nbsp; ${EICON.r9} ${n9} × 9 Loch</p><div class="scroll"><table class="rank">
      <tr><th>Datum</th><th>Runde</th><th class="n">Loch</th><th class="n">${EICON.brutto} Brutto</th><th class="n">${EICON.netto} Netto</th><th class="n">${EICON.putts} Putts</th><th class="n">${EICON.bunker} Bunker</th><th class="n">${EICON.straf} Straf</th></tr>
      ${c.rounds.filter(r => visible.has(r)).map(r => `<tr><td>${fdate(r.date)}</td><td>${esc(r.round)}<br><small class="mute">Einzelmatch, ${esc(r.format)}</small></td><td class="n">${r.nine ? EICON.r9 + ' 9' : EICON.r18 + ' 18'}</td><td class="n">${r.brutto}</td><td class="n">${r.netto}</td><td class="n">${stat(r, 'putts')}</td><td class="n">${stat(r, 'bunker')}</td><td class="n">${stat(r, 'pen')}</td></tr>`).join('')}
      <tr><th colspan="3">Summe</th><th class="n">${sum(c.rounds, 'brutto')}</th><th class="n">${sum(c.rounds, 'netto')}</th><th class="n">${sum(c.rounds, 'putts')}</th><th class="n">${sum(c.rounds, 'bunker')}</th><th class="n">${sum(c.rounds, 'pen')}</th></tr></table></div></div>`;
  };
  const more = list.length > shown.length ? `<p class="mute">Es werden die 3 neuesten Matches angezeigt (${list.length} insgesamt). Mit „Älteste zuerst“ siehst du alle.</p>` : '';
  return [...courses.values()].map(block).join('') + more || '<p>Keine Treffer.</p>';
};
// Kopf der Liste mit Suche, Jahr und Sortierung
const einzelBox = rows => {
  const years = [...new Set(rows.map(r => r.date.slice(0, 4)))].sort().reverse();
  return `<h2>Meine Golfplätze</h2><p class="mute">Einzelmatch-Ergebnisse, bleiben gespeichert, solange das Turnier besteht. Brutto und Netto in Stableford-Punkten.</p>
    <div class="row" style="margin-bottom:12px"><input id="einzel-q" type="search" placeholder="Suche: Golfplatz, Turnier, Datum" style="flex:1;min-width:200px">
    <select id="einzel-year"><option value="">Alle Jahre</option>${years.map(y => `<option value="${y}">${y}</option>`).join('')}</select>
    <select id="einzel-sort"><option value="desc">Neueste zuerst</option><option value="asc">Älteste zuerst</option></select></div>
    <div id="einzel-list">${einzelAccount(rows)}</div>`;
};
function account() {
  if (me.role !== 'org') return home();
  draw(`<h1>Mein Konto</h1><p>${esc(me.name)}, ${esc(me.email)}</p><div class="card sand"><h3>Profilbild</h3><div class="host">${me.photo ? photoImg(me.photo, 'large') : ''}<span>Dein Bild erscheint mit deinem Namen auf der Einladung und in der Rangliste aller deiner Turniere. Jeder mit dem Link kann es sehen. Nimm nur Bilder, die du verwenden darfst.</span></div>
  <div class="row" style="margin-top:12px"><label>${me.photo ? 'Anderes Bild wählen' : 'Bild wählen (freiwillig)'}<input type="file" accept="image/*" data-change="photo"></label>${me.photo ? '<button class="del" data-act="noPhoto">Bild entfernen</button>' : ''}</div></div>
  <div id="einzel"></div>
  <form data-submit="profile" class="card"><h3>Meine Angaben</h3><div class="grid">${nameFields(me.profile)}<label>Aktueller HCPI<input name="hi" placeholder="z. B. 18,4" autocomplete="off" value="${hcp(me.profile.hi)}"></label><label>Wertung<select name="gender">${opt('', 'Bitte wählen', me.profile.gender || '')}${opt('M', 'Herren', me.profile.gender)}${opt('W', 'Damen', me.profile.gender)}</select></label><label>Golfclub oder Firma (freiwillig)<input name="club" autocomplete="organization" maxlength="80" value="${esc(me.profile.club)}"></label><label>Telefon (freiwillig)<input name="phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(me.profile.phone)}"></label>
  <label>Ich organisiere als (freiwillig)<select name="kind">${Object.entries(KIND).map(([k, t]) => opt(k, t, me.profile.kind)).join('')}</select></label></div><p class="mute" style="margin-top:10px">Du stehst in deinen Turnieren automatisch an erster Stelle im Kader. Ein neuer HCPI gilt für alle Turniere, die noch nicht gestartet sind. Club, Telefon und Art sieht nur der Admin.${privacy()}</p>${adsField(me.profile.ads)}<button>Angaben speichern</button></form><div class="grid"><form data-submit="pw" class="card"><h3>Passwort ändern</h3>${passField('Bisheriges Passwort', 'password')}${passField('Neues Passwort', 'neu', true)}<button>Passwort ändern</button></form>
  <form data-submit="del" class="card"><h3>Konto löschen</h3><p>Löscht dein Konto und alle deine Turniere mit Kader und Scores endgültig.</p>${passField('Passwort', 'password')}<button class="del">Konto löschen</button></form></div>`);
  const photo = async png => { try { me.photo = (await post('photo', { png })).photo; account(); toast(png ? 'Profilbild gespeichert.' : 'Profilbild entfernt.'); } catch (e) { toast(e.message); } };
  api('einzel').then(d => {
    const el = document.getElementById('einzel'); if (!el || !d.rounds.length) return;
    el.innerHTML = einzelBox(d.rounds);
    const redo = () => { document.getElementById('einzel-list').innerHTML = einzelAccount(d.rounds, document.getElementById('einzel-q').value, document.getElementById('einzel-year').value, document.getElementById('einzel-sort').value === 'desc'); };
    ['einzel-q', 'einzel-year', 'einzel-sort'].forEach(id => document.getElementById(id).addEventListener('input', redo));
  }).catch(() => {}); // Einzelmatch-Statistik über alle Turniere, bei denen die E-Mail-Adresse im Kader steht
  // Nur aus dem eigenen Konto: Turnier, Kader und Scores der anderen bleiben
  acts.einzelHide = async el => {
    if (!confirm(`Dieses Einzelmatch vom ${el.dataset.date} aus deinem Konto entfernen? Du kannst es danach hier nicht mehr sehen.`)) return;
    try { await api('einzel/' + el.dataset.id, { method: 'DELETE' }); toast('Aus deinem Konto entfernt.'); account(); } catch (e) { toast(e.message); }
  };
  acts.photo = async el => { try { if (el.files[0]) await photo(await readPhoto(el.files[0])); } catch (e) { toast(e.message); } };
  acts.noPhoto = () => photo(null);
  acts.profile = submit(async f => { const e = f.elements; me.profile = await post('profile', { last: e.last.value, first: e.first.value, ...(e.hi.value.trim() || e.gender.value ? { hi: num(e.hi.value) ?? '', gender: e.gender.value } : {}), club: e.club.value, phone: e.phone.value, kind: e.kind.value, ads: e.ads.checked }); me.name = me.profile.name; account(); toast('Angaben gespeichert.'); });
  acts.pw = submit(async f => { await post('account', { password: f.password.value, new: f.neu.value }); f.reset(); toast('Passwort geändert. Andere Geräte wurden abgemeldet.'); });
  acts.del = submit(async f => { if (!confirm('Konto und alle Turniere endgültig löschen?')) return; await post('account', { password: f.password.value, delete: true }); localStorage.removeItem('token'); go('#/'); });
}

// ---------- Inhalt melden ----------
const reportLink = code => `<p class="foot"><a href="#/melden/${esc(code)}">Inhalt melden</a></p>`;
function report(_, code) {
  draw(`<h1>Inhalt melden</h1><p>Ist dir ein Logo, ein Bild oder ein Name in diesem Turnier unangenehm aufgefallen? Wir prüfen deine Meldung und entfernen unzulässige Inhalte.</p>
  <form data-submit="go" class="card narrow"><label>Grund<select name="reason" required>${opt('', 'Bitte wählen', '')}${Object.entries(me.reasons).map(([k, t]) => opt(k, t, '')).join('')}</select></label><label>Was genau? (freiwillig)<textarea name="text" rows="4" maxlength="1000"></textarea></label><label>Deine E-Mail für Rückfragen (freiwillig)<input name="email" type="email" autocomplete="email"></label><p class="mute">Der Organisator erfährt nicht, wer gemeldet hat.${privacy()}</p><button>Meldung senden</button></form>`);
  acts.go = submit(async f => { await post('report/' + code, { reason: f.reason.value, text: f.text.value, email: f.email.value }); draw('<h1>Danke für deine Meldung</h1><p>Wir sehen uns den Inhalt an.</p><a class="btn sec" href="#/">Zur Startseite</a>'); });
}

// ---------- Admin ----------
function pinLogin() {
  const first = me.canSetup;
  draw(`<h1>${first ? 'Admin-PIN festlegen' : 'Als Admin anmelden'}</h1>
  ${!me.pinSet && !first ? '<div class="note">Es gibt noch keine PIN. Öffne Foremat zuerst an dem Rechner, auf dem es läuft, unter http://localhost:8000.</div>' : `
  <p>${first ? 'Mit dieser PIN verwaltest du Golfplätze, Organisatoren und alle Turniere. Sie braucht mindestens 6 Zeichen.' : 'Gib deine Admin-PIN ein. Einen Benutzernamen brauchst du nicht.'}</p>
  <form data-submit="go" class="card narrow"><label>PIN<input name="pin" type="password" autocomplete="${first ? 'new' : 'current'}-password" required minlength="${first ? 6 : 1}"></label><button>${first ? 'PIN speichern' : 'Anmelden'}</button></form>
  ${first ? '' : '<p class="mute">PIN vergessen? Am PC hilft die Datei pin-zuruecksetzen.bat im Foremat-Ordner, auf dem Webserver steht die PIN in config.php.</p>'}`}`);
  acts.go = submit(async f => enter(await post(first ? 'setup' : 'login', { pin: f.pin.value }), '#/admin'));
}

async function admin(pg) {
  if (me.role !== 'admin') return pinLogin();
  let d = await api('admin');
  if (pg !== page) return;
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const live = () => {
    const open = d.rounds.filter(r => r.state !== 'done');
    return open.map(roundCard).join('') || '<p>Gerade gibt es kein offenes Turnier.</p>';
  };
  const users = () => d.users.length ? `<div class="scroll"><table><tr><th>Name</th><th>E-Mail</th><th>Werbung</th><th class="n">Turniere</th><th></th></tr>${d.users.map(u => `<tr><td><strong>${esc(u.name)}</strong>${+u.blocked ? ' <span class="off-air">gesperrt</span>' : +u.verified ? '' : ' <span class="mute">nicht bestätigt</span>'}${u.club || u.kind ? `<br><small class="mute">${[u.club, u.kind && KIND[u.kind]].filter(Boolean).map(esc).join(', ')}</small>` : ''}</td><td>${esc(u.email)}${u.phone ? `<br><small>${esc(u.phone)}</small>` : ''}</td><td>${u.ads ? `<span class="okmark">✓ ja</span> <button class="link" data-act="user" data-id="${u.id}" data-do="noads">Widerruf</button>` : 'nein'}</td><td class="n">${u.rounds}</td>
    <td class="n"><button class="link" data-act="user" data-id="${u.id}" data-do="${+u.blocked || !+u.verified ? 'unblock' : 'block'}">${+u.blocked ? 'Entsperren' : +u.verified ? 'Sperren' : 'Freischalten'}</button> <button class="link" data-act="reset" data-id="${u.id}">Passwort-Link</button> <button class="link red" data-act="user" data-id="${u.id}" data-do="delete">Löschen</button></td></tr>`).join('')}</table></div>` : '<p>Noch hat sich niemand registriert.</p>';
  const reports = () => d.reports.length ? `<h2>Gemeldete Inhalte (${d.reports.length})</h2>${d.reports.map(r => `<div class="card"><h3>${esc(r.reason)}</h3><p>${esc(r.name)}, Organisator: ${esc(r.organizer)}, gemeldet am ${new Date(r.created * 1000).toLocaleString('de-DE')}${r.message ? `<br>„${esc(r.message)}“` : ''}${r.email ? `<br>Rückfragen: <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ''}</p>
    <div class="row">${logoImg(r.logo, 'small')}${photoImg(r.photo, 'large')}</div><div class="row" style="margin-top:12px"><a class="btn sec" href="#/turnier/${esc(r.round_id)}">Turnier ansehen</a>${r.logo ? `<button class="del" data-act="report" data-id="${r.id}" data-do="logo">Logo entfernen</button>` : ''}${r.photo ? `<button class="del" data-act="report" data-id="${r.id}" data-do="photo">Profilbild entfernen</button>` : ''}<button data-act="report" data-id="${r.id}" data-do="done">Erledigt</button></div></div>`).join('')}` : '';
  app.innerHTML = `<h1>Admin</h1><div class="row"><a class="btn" href="#/platz/neu">Golfplatz anlegen</a><a class="btn sec" href="#/neu">Turnier oder eigene Runde anlegen</a><a class="btn sec" href="#/spielformen">Spielformen</a></div>
  <p style="margin-top:14px"><a href="#/turniere">${count(d.rounds.length, 'Turnier', 'Turniere')}</a> und <a href="#/plaetze">${count(d.courses, 'Golfplatz', 'Golfplätze')}</a> gespeichert.</p>
  <div class="card" style="margin-top:14px"><h3>Zähler</h3><ul>
    <li><strong>${d.counts.users}</strong> aktive Nutzer (bestätigt, nicht gesperrt)</li>
    <li><strong>${d.counts.organisers}</strong> aktive Organisatoren (mit mindestens einem eigenen Turnier oder Einzelmatch)</li>
    <li><strong>${d.counts.tournaments}</strong> Turniere angelegt</li>
    <li><strong>${d.counts.singles}</strong> Einzelmatches angelegt</li>
    <li><strong>${d.counts.started}</strong> davon bereits gestartet</li>
  </ul></div>
  <div id="reports"></div><h2>Offene Turniere</h2><div id="open">${live()}</div>
  <h2>Ansichten der Rollen</h2><p>Öffne ein Turnier so, wie es der Organisator, ein Spieler oder ein Zuschauer sieht. In der Vorschau wird nichts gespeichert, oben steht ein Hinweis mit „Vorschau beenden“.</p><div id="views"></div>
  <h2>Organisatoren</h2><div id="users">${users()}</div><p style="margin-top:12px"><button class="sec" data-act="ads" data-wait>Werbe-Einwilligungen herunterladen</button></p><p class="mute">Enthält nur Organisatoren, die zugestimmt und ihre E-Mail-Adresse bestätigt haben, mit Zeitpunkt und Wortlaut. Lade die Liste vor jedem Versand neu, damit Widerrufe berücksichtigt sind.</p>
  <h2>Zugang</h2><div class="grid">
  <div class="card"><h3>PIN ändern</h3>${d.pinInConfig ? '<p>Auf diesem Server steht die PIN in config.php und wird dort geändert.</p>' : `<form data-submit="pin"><label>Bisherige PIN<input name="old" type="password" autocomplete="current-password" required></label><label>Neue PIN<input name="neu" type="password" autocomplete="new-password" minlength="6" required></label><button>PIN ändern</button></form>`}</div>
  <div class="card"><h3>Angemeldete Geräte</h3><p id="devices"></p><button class="sec" data-act="others" data-wait>Andere Geräte abmelden</button></div></div>
  <h2>Daten</h2><div class="grid">
  <div class="card"><h3>Sicherung</h3><p>Plätze, Turniere, Kader und Scores als Datei. Sie enthält Namen, E-Mail-Adressen und Handicaps.</p><button class="sec" data-act="backup" data-wait>Sicherung herunterladen</button> <button class="sec" data-act="coursesExport" data-wait>Markierte Golfplätze herunterladen</button></div>
  <div class="card"><h3>Golfplätze übernehmen</h3><p>Liest die Plätze aus einer Sicherung ein, zum Beispiel vom PC auf den Webserver. Vorhandene Plätze bleiben unverändert.</p><label>Sicherung wählen<input type="file" accept=".json,application/json" data-change="restore"></label></div></div>
  <h2>System</h2><p>Datenbank: ${d.mysql ? 'MySQL' : 'lokal auf diesem PC'}. E-Mail-Versand: ${d.mail ? 'eingerichtet' : 'nicht eingerichtet, Konten gelten ohne Bestätigung'}. Scans und Fotos einlesen: ${d.claude ? 'eingerichtet' : 'nicht eingerichtet'}.</p>`;
  // aktualisiert nur die Statusteile, damit Eingaben in den Formularen erhalten bleiben
  // Ansichten der Rollen: Turnier und Spieler wählen, dann je Rolle öffnen
  let vid = d.rounds.find(r => r.state !== 'done')?.id || d.rounds[0]?.id, vd = null, vp = '';
  const btn = (as, label, to, text) => `<button class="sec" data-act="viewOpen" data-as="${esc(as)}" data-label="${esc(label)}" data-to="${esc(to)}">${text}</button>`;
  const views = () => {
    if (!d.rounds.length) return '<p class="mute">Es gibt noch kein Turnier.</p>';
    const pick = `<label class="narrow">Turnier<select data-change="viewRound">${d.rounds.map(r => opt(r.id, `${r.name} (${r.owner})`, vid)).join('')}</select></label>`;
    if (!vd) return pick + '<p class="mute">Wird geladen …</p>';
    const r = d.rounds.find(x => x.id === vid), many = vd.days.length > 1, people = vd.squad;
    const p = people.find(x => x.id === vp) || people.find(x => !x.host && !x.pending) || people[0], fl = p && vd.round.flights.find(f => f.players.some(x => x.id === p.id));
    const who = x => `${x.name}${x.pending ? ' (noch nicht angemeldet)' : x.host ? ' (Organisator)' : ''}`;
    return `${pick}<div class="grid">
    <div class="card"><h3>Admin</h3><p>Das bist du: alle Turniere, alle Organisatoren, Golfplätze anlegen und ändern, diese Admin-Seite.</p><a class="btn sec" href="#/turnier/${esc(vid)}">Turnier verwalten</a></div>
    <div class="card"><h3>Organisator</h3>${r.ownerId ? `<p>So sieht ${esc(r.owner)} das Turnier: nur die eigenen Turniere, Golfplätze nur zur Auswahl, kein Admin-Bereich.</p><div class="row">${btn('org:' + r.ownerId, `der Organisator ${r.owner}`, '#/turnier/' + vid, 'Turnier ansehen')}${btn('org:' + r.ownerId, `der Organisator ${r.owner}`, '#/turniere', 'Turnierliste')}</div>` : '<p>Dieses Turnier hast du als Admin angelegt. Es gibt keinen Organisator, dessen Ansicht du öffnen kannst.</p>'}</div>
    <div class="card"><h3>Spieler</h3><p>Die Einladung vor der Anmeldung, so wie sie ein neuer Spieler über den Link sieht:</p>${btn('guest', 'ein Spieler vor der Anmeldung', '#/einladung/' + vd.invite, 'Einladung ansehen')}
      ${people.length ? `<p style="margin-top:12px">Nach der Anmeldung, mit Flight, Startzeit und Scorekarte:</p><label>Spieler<select data-change="viewPlayer">${people.map(x => opt(x.id, who(x), p.id)).join('')}</select></label>
      <div class="row">${btn('player:' + p.id, `${p.name} als Spieler`, '#/einladung/' + vd.invite, 'Als Spieler ansehen')}${fl && vd.state !== 'draft' ? btn('player:' + p.id, `${p.name} bei der Scoreeingabe`, '#/f/' + fl.code, `Scorekarte Flight ${vd.round.flights.indexOf(fl) + 1}`) : ''}</div>
      ${p.pending ? '<p class="mute">Dieser Spieler hat sich noch nicht angemeldet. Er sieht die Einladung erst nach seiner Anmeldung so.</p>' : ''}` : '<p class="mute">Noch ist niemand im Kader.</p>'}</div>
    <div class="card"><h3>Zuschauer</h3><p>Ohne Anmeldung, über den Live-Link: nur Ranglisten und Teamwertung, ohne Eingabe.</p><div class="row">${btn('guest', 'ein Zuschauer', '#/live/' + vd.code, 'Live-Rangliste')}${many ? btn('guest', 'ein Zuschauer', '#/gesamt/' + vd.code, 'Gesamtwertung') : ''}</div></div></div>`;
  };
  const viewLoad = async () => { vd = null; put('#views', views()); if (!vid) return; const x = await api('rounds/' + vid); if (pg !== page) return; vd = x; vp = ''; put('#views', views()); };
  const last = {}, put = (id, h) => { if (last[id] !== h) $(id).innerHTML = last[id] = h; };
  const paint = () => { put('#reports', reports()); put('#open', live()); put('#users', users()); $('#devices').textContent = d.devices === 1 ? 'Nur dieses Gerät ist als Admin angemeldet.' : `${d.devices} Geräte sind als Admin angemeldet.`; };
  const refresh = async () => { const x = await api('admin'); if (pg !== page) return; d = x; paint(); };
  paint();
  viewLoad().catch(e => put('#views', `<div class="note">${esc(e.message)}</div>`));
  timer = setInterval(() => document.hidden || refresh().catch(() => {}), 8000);
  Object.assign(acts, {
    viewRound: el => { vid = el.value; viewLoad().catch(e => toast(e.message)); },
    viewPlayer: el => { vp = el.value; put('#views', views()); },
    viewOpen: b => { viewSet({ as: b.dataset.as, label: b.dataset.label, back: '#/admin' }); go(b.dataset.to); },
    pin: submit(async f => { await post('pin', { old: f.old.value, new: f.neu.value }); f.reset(); toast('PIN geändert. Andere Geräte wurden abgemeldet.'); await refresh(); }),
    report: async b => { if (b.dataset.do !== 'done' && !confirm('Bild wirklich entfernen?')) return; await post(`reports/${b.dataset.id}/${b.dataset.do}`); await refresh(); },
    others: async () => { await post('logout-others'); await refresh(); toast('Andere Geräte wurden abgemeldet.'); },
    user: async b => {
      const u = d.users.find(u => u.id === b.dataset.id), what = b.dataset.do;
      if (what === 'delete' && !confirm(`${u.name} mit allen Turnieren endgültig löschen?`)) return;
      if (what === 'noads' && !confirm(`Hat ${u.name} die Werbe-Einwilligung widerrufen? Nur der Organisator selbst kann sie danach wieder erteilen.`)) return;
      if (what === 'block' && !confirm(`${u.name} sperren? Laufende Turniere bleiben erhalten.`)) return;
      await post(`users/${u.id}/${what}`);
      await refresh();
    },
    reset: async b => { const r = await post(`users/${b.dataset.id}/reset`); copy(`${baseUrl()}#/passwort/${r.token}`, 'Link kopiert. Er gilt 48 Stunden. Schick ihn nur an diesen Organisator.'); },
    ads: async () => {
      const list = await api('ads');
      if (!list.length) return toast('Es gibt noch keine gültigen Einwilligungen.');
      const time = t => new Date(t * 1000).toLocaleString('de-DE');
      // Zeichen, die Excel als Formel lesen würde, werden entschärft
      const cell = v => `"${String(v ?? '').replace(/^[=+@\t-]/, "'$&").replace(/"/g, '""')}"`;
      const rows = [['Nachname', 'Vorname', 'E-Mail', 'Golfclub/Firma', 'Art', 'Zugestimmt am', 'E-Mail bestätigt am', 'Wortlaut'], ...list.map(x => [x.last, x.first, x.email, x.club, x.kind && KIND[x.kind], time(x.granted), time(x.confirmed), x.wording])];
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv' }));
      a.download = `foremat-einwilligungen-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
    coursesExport: async () => {
      const data = await api('courses/export');
      if (!data.courses.length) return toast('Keine Golfplätze markiert. Markiere sie unter Golfplätze mit „Für Export markieren“.');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      a.download = `foremat-golfplaetze-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    },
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
        const key = c => c.name.toLowerCase() + c.country, have = (await api('courses')).map(key), add = b.courses.filter(c => !isDemo(c) && !have.includes(key(c)));
        for (const c of add) await post('courses', c);
        toast(add.length ? `${count(add.length, 'Golfplatz', 'Golfplätze')} übernommen.` : 'Alle Plätze aus der Sicherung sind schon vorhanden.');
      } catch (e) { toast(e.message); }
      el.value = '';
    },
  });
}

// ---------- Spielformen (Admin) ----------
// Kategorien zuordnen, an- und abschalten, eigene Spielformen auf Basis einer fest programmierten anlegen
const SCORING_NAMES = { mixed: 'Brutto Schläge, Netto Stableford', stableford: 'Stableford-Punkte', stroke: 'Zählspiel (Schläge)', match: 'Lochspiel' };
async function formatsPage(pg) {
  let st = await api('formats');
  if (pg !== page) return;
  let form = null; // null = zu, sonst die bearbeitete eigene Spielform
  const blank = () => ({ id: null, name: '', cat: 'fun', base: 'both', info: '', allowance: st.base.both.allowance, teamSize: null, scoring: null, off: false });
  const cfg = list => ({ builtin: Object.fromEntries(list.filter(e => !e.custom).map(e => [e.key, { cat: e.cat, off: e.off }])), custom: list.filter(e => e.custom) });
  const store = async list => { st = await post('formats', cfg(list)); show(); };
  const baseName = k => st.base[k]?.name || k;
  const row = e => `<tr><td><strong>${esc(e.name)}</strong>${e.custom ? ` <small class="mute">eigene, rechnet wie ${esc(baseName(e.base))}${e.teamSize ? `, ${e.teamSize}er-Team` : ''}</small>` : ''}</td>
    <td><select aria-label="Kategorie für ${esc(e.name)}" data-change="fcat" data-k="${esc(e.key)}">${Object.entries(st.cats).map(([k, t]) => opt(k, t, e.cat)).join('')}</select></td>
    <td><label class="check" style="margin:0"><input type="checkbox" data-change="fon" data-k="${esc(e.key)}"${e.off ? '' : ' checked'}><span>${e.off ? 'aus' : 'an'}</span></label></td>
    <td class="n">${e.custom ? `<button class="link" data-act="fedit" data-k="${esc(e.key)}">Bearbeiten</button> <button class="link del" data-act="fdel" data-k="${esc(e.key)}">Löschen</button>` : ''}</td></tr>`;
  const editor = () => {
    if (!form) return '<p><button data-act="fnew">Neue Spielform anlegen</button></p>';
    const b = st.base[form.base], sc = Array.isArray(b.scoring) ? b.scoring : null;
    return `<form data-submit="fsave" class="card"><h3>${form.id ? `${esc(form.name)} bearbeiten` : 'Neue Spielform'}</h3><div class="grid">
      <label>Name<input name="name" maxlength="40" required value="${esc(form.name)}" placeholder="z. B. Texas Scramble 3er"></label>
      <label>Kategorie<select name="cat">${Object.entries(st.cats).map(([k, t]) => opt(k, t, form.cat)).join('')}</select></label>
      <label>Rechnet wie<select name="base" data-change="fbase">${Object.entries(st.base).map(([k, f]) => opt(k, f.name, form.base)).join('')}</select></label>
      ${b.gross ? '' : `<label>Vorgabenanteil in %<input name="allowance" type="number" min="0" max="100" value="${esc(form.allowance)}"></label>`}
      ${b.sizes ? `<label>Teamgröße<select name="teamSize">${opt('', 'beim Anlegen wählbar', form.teamSize ?? '')}${Object.keys(b.sizes).map(n => opt(n, `immer ${n}er-Team`, form.teamSize ?? '')).join('')}</select></label>` : ''}</div>
      ${sc && sc.length > 1 ? `<p style="margin:12px 0 4px"><strong>Zählweisen</strong></p>${sc.map(k => `<label class="check"><input type="checkbox" name="sc" value="${k}"${!form.scoring || form.scoring.includes(k) ? ' checked' : ''}><span>${SCORING_NAMES[k]}</span></label>`).join('')}` : ''}
      <label style="margin-top:12px">Beschreibung für Organisatoren und Spieler<textarea name="info" maxlength="300" rows="3" placeholder="${esc(b.info)}">${esc(form.info)}</textarea></label>
      <p class="mute">Ohne Beschreibung erscheint die Beschreibung von „${esc(b.name)}“. Gewertet wird genau wie bei „${esc(b.name)}“.</p>
      <div class="row"><button>Speichern</button><button type="button" class="sec" data-act="fcancel">Abbrechen</button></div></form>`;
  };
  function show() {
    draw(`<h1>Spielformen</h1><p>Im Turnierformular wählen Organisatoren zuerst die Kategorie und dann die Spielform. Hier ordnest du die Spielformen den Kategorien zu, schaltest sie an oder aus und legst eigene an. Ausgeschaltete Spielformen bleiben in bestehenden Turnieren erhalten.</p>
    ${Object.entries(st.cats).map(([k, t]) => { const list = st.list.filter(e => e.cat === k); return `<h2>${esc(t)}</h2>${list.length ? `<div class="scroll"><table><tr><th>Spielform</th><th>Kategorie</th><th>Im Formular</th><th></th></tr>${list.map(row).join('')}</table></div>` : '<p class="mute">Noch keine Spielform in dieser Kategorie. Ohne Spielform erscheint die Kategorie im Formular nicht.</p>'}`; }).join('')}
    <h2>Eigene Spielform</h2><p>Eine eigene Spielform rechnet nach einer vorhandenen Regel, bekommt aber einen eigenen Namen, eine Kategorie und eigene Voreinstellungen. Ganz neue Regeln, zum Beispiel Skins, müssen programmiert werden.</p><div id="feditor">${editor()}</div>`);
  }
  const change = (k, fn) => store(st.list.map(e => e.key === k ? fn({ ...e }) : e));
  Object.assign(acts, {
    fcat: el => change(el.dataset.k, e => ({ ...e, cat: el.value })).catch(x => { toast(x.message); show(); }),
    fon: el => change(el.dataset.k, e => ({ ...e, off: !el.checked })).catch(x => { toast(x.message); show(); }),
    fnew: () => { form = blank(); show(); $('#feditor').scrollIntoView({ block: 'start' }); },
    fcancel: () => { form = null; show(); },
    fedit: b => { form = { ...st.list.find(e => e.key === b.dataset.k) }; show(); $('#feditor').scrollIntoView({ block: 'start' }); },
    fbase: el => { const f = app.querySelector('[data-submit=fsave]'); form = { ...form, name: f.name.value, cat: f.cat.value, info: f.info.value, base: el.value, allowance: st.base[el.value].allowance, teamSize: null, scoring: null }; show(); },
    fdel: async b => { const e = st.list.find(x => x.key === b.dataset.k); if (!confirm(`„${e.name}“ löschen? Turniere, die sie schon nutzen, behalten sie.`)) return; await store(st.list.filter(x => x.key !== e.key)); toast(`„${e.name}“ gelöscht.`); },
    fsave: submit(async f => {
      const sc = [...f.querySelectorAll('[name=sc]')];
      const e = { ...form, custom: true, name: f.name.value.trim(), cat: f.cat.value, base: f.base.value, info: f.info.value.trim(), allowance: f.allowance ? +f.allowance.value : st.base[f.base.value].allowance,
        teamSize: f.teamSize?.value ? +f.teamSize.value : null, scoring: sc.length ? sc.filter(x => x.checked).map(x => x.value) : null };
      await store(form.id ? st.list.map(x => x.key === form.id ? e : x) : [...st.list, e]);
      toast(`„${e.name}“ gespeichert.`); form = null; show();
    }),
  });
  show();
}
