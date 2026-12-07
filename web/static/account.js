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
  ${me.role ? `<div class="row"><a class="btn" href="#/neu">Neues Turnier anlegen</a><a class="btn sec" href="#/turniere">${adm ? 'Alle Turniere' : 'Meine Turniere'}</a>${adm ? '<a class="btn sec" href="#/admin">Admin-Ansicht</a>' : ''}</div>`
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
function register() {
  draw(`<h1>Als Organisator registrieren</h1><form data-submit="go" class="card narrow"><label>Name<input name="name" autocomplete="name" maxlength="60" required></label><label>E-Mail-Adresse<input name="email" type="email" autocomplete="username" required></label>${passField('Passwort (mindestens 8 Zeichen)', 'password', true)}
  <label class="check"><input name="consent" type="checkbox" required><span>Ich bin einverstanden, dass mein Name und meine E-Mail-Adresse für mein Konto gespeichert werden. Meinen Namen sehen auch die Spieler, die ich einlade.${privacy()}</span></label><button>Registrieren</button></form>
  <p>Schon registriert? <a href="#/anmelden">Anmelden</a></p>`);
  acts.go = submit(async f => {
    const r = await post('register', { name: f.name.value, email: f.email.value, password: f.password.value, consent: f.consent.checked });
    if (r.token) return enter(r, '#/turniere');
    draw(`<h1>Fast geschafft</h1><p>Wir haben dir eine E-Mail an <strong>${esc(f.email.value)}</strong> geschickt. Öffne den Link darin, um dein Konto zu bestätigen. Schau auch im Spam-Ordner nach.</p>`);
  });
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
function account() {
  if (me.role !== 'org') return home();
  draw(`<h1>Mein Konto</h1><p>${esc(me.name)}, ${esc(me.email)}</p><div class="card sand"><h3>Profilbild</h3><div class="host">${me.photo ? photoImg(me.photo, 'large') : ''}<span>Dein Bild erscheint mit deinem Namen auf der Einladung und in der Rangliste aller deiner Turniere. Jeder mit dem Link kann es sehen.</span></div>
  <div class="row" style="margin-top:12px"><label>${me.photo ? 'Anderes Bild wählen' : 'Bild wählen (freiwillig)'}<input type="file" accept="image/*" data-change="photo"></label>${me.photo ? '<button class="del" data-act="noPhoto">Bild entfernen</button>' : ''}</div></div><div class="grid"><form data-submit="pw" class="card"><h3>Passwort ändern</h3>${passField('Bisheriges Passwort', 'password')}${passField('Neues Passwort', 'neu', true)}<button>Passwort ändern</button></form>
  <form data-submit="del" class="card"><h3>Konto löschen</h3><p>Löscht dein Konto und alle deine Turniere mit Kader und Scores endgültig.</p>${passField('Passwort', 'password')}<button class="del">Konto löschen</button></form></div>`);
  const photo = async png => { try { me.photo = (await post('photo', { png })).photo; account(); toast(png ? 'Profilbild gespeichert.' : 'Profilbild entfernt.'); } catch (e) { toast(e.message); } };
  acts.photo = async el => { try { if (el.files[0]) await photo(await readPhoto(el.files[0])); } catch (e) { toast(e.message); } };
  acts.noPhoto = () => photo(null);
  acts.pw = submit(async f => { await post('account', { password: f.password.value, new: f.neu.value }); f.reset(); toast('Passwort geändert. Andere Geräte wurden abgemeldet.'); });
  acts.del = submit(async f => { if (!confirm('Konto und alle Turniere endgültig löschen?')) return; await post('account', { password: f.password.value, delete: true }); localStorage.removeItem('token'); go('#/'); });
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
  const users = () => d.users.length ? `<div class="scroll"><table><tr><th>Name</th><th>E-Mail</th><th class="n">Turniere</th><th></th></tr>${d.users.map(u => `<tr><td>${esc(u.name)}${+u.blocked ? ' <span class="off-air">gesperrt</span>' : +u.verified ? '' : ' <span class="mute">nicht bestätigt</span>'}</td><td>${esc(u.email)}</td><td class="n">${u.rounds}</td>
    <td class="n"><button class="link" data-act="user" data-id="${u.id}" data-do="${+u.blocked || !+u.verified ? 'unblock' : 'block'}">${+u.blocked ? 'Entsperren' : +u.verified ? 'Sperren' : 'Freischalten'}</button> <button class="link" data-act="reset" data-id="${u.id}">Passwort-Link</button> <button class="link red" data-act="user" data-id="${u.id}" data-do="delete">Löschen</button></td></tr>`).join('')}</table></div>` : '<p>Noch hat sich niemand registriert.</p>';
  app.innerHTML = `<h1>Admin</h1><div class="row"><a class="btn" href="#/platz/neu">Golfplatz anlegen</a><a class="btn sec" href="#/neu">Neues Turnier anlegen</a></div>
  <p style="margin-top:14px"><a href="#/turniere">${count(d.rounds.length, 'Turnier', 'Turniere')}</a> und <a href="#/plaetze">${count(d.courses, 'Golfplatz', 'Golfplätze')}</a> gespeichert.</p>
  <h2>Offene Turniere</h2><div id="open">${live()}</div>
  <h2>Organisatoren</h2><div id="users">${users()}</div>
  <h2>Zugang</h2><div class="grid">
  <div class="card"><h3>PIN ändern</h3>${d.pinInConfig ? '<p>Auf diesem Server steht die PIN in config.php und wird dort geändert.</p>' : `<form data-submit="pin"><label>Bisherige PIN<input name="old" type="password" autocomplete="current-password" required></label><label>Neue PIN<input name="neu" type="password" autocomplete="new-password" minlength="6" required></label><button>PIN ändern</button></form>`}</div>
  <div class="card"><h3>Angemeldete Geräte</h3><p id="devices"></p><button class="sec" data-act="others" data-wait>Andere Geräte abmelden</button></div></div>
  <h2>Daten</h2><div class="grid">
  <div class="card"><h3>Sicherung</h3><p>Plätze, Turniere, Kader und Scores als Datei. Sie enthält Namen, E-Mail-Adressen und Handicaps.</p><button class="sec" data-act="backup" data-wait>Sicherung herunterladen</button></div>
  <div class="card"><h3>Golfplätze übernehmen</h3><p>Liest die Plätze aus einer Sicherung ein, zum Beispiel vom PC auf den Webserver. Vorhandene Plätze bleiben unverändert.</p><label>Sicherung wählen<input type="file" accept=".json,application/json" data-change="restore"></label></div></div>
  <h2>System</h2><p>Datenbank: ${d.mysql ? 'MySQL' : 'lokal auf diesem PC'}. E-Mail-Versand: ${d.mail ? 'eingerichtet' : 'nicht eingerichtet, Konten gelten ohne Bestätigung'}. Scans und Fotos einlesen: ${d.claude ? 'eingerichtet' : 'nicht eingerichtet'}.</p>`;
  // aktualisiert nur die Statusteile, damit Eingaben in den Formularen erhalten bleiben
  const last = {}, put = (id, h) => { if (last[id] !== h) $(id).innerHTML = last[id] = h; };
  const paint = () => { put('#open', live()); put('#users', users()); $('#devices').textContent = d.devices === 1 ? 'Nur dieses Gerät ist als Admin angemeldet.' : `${d.devices} Geräte sind als Admin angemeldet.`; };
  const refresh = async () => { const x = await api('admin'); if (pg !== page) return; d = x; paint(); };
  paint();
  timer = setInterval(() => document.hidden || refresh().catch(() => {}), 8000);
  Object.assign(acts, {
    pin: submit(async f => { await post('pin', { old: f.old.value, new: f.neu.value }); f.reset(); toast('PIN geändert. Andere Geräte wurden abgemeldet.'); await refresh(); }),
    others: async () => { await post('logout-others'); await refresh(); toast('Andere Geräte wurden abgemeldet.'); },
    user: async b => {
      const u = d.users.find(u => u.id === b.dataset.id), what = b.dataset.do;
      if (what === 'delete' && !confirm(`${u.name} mit allen Turnieren endgültig löschen?`)) return;
      if (what === 'block' && !confirm(`${u.name} sperren? Laufende Turniere bleiben erhalten.`)) return;
      await post(`users/${u.id}/${what}`);
      await refresh();
    },
    reset: async b => { const r = await post(`users/${b.dataset.id}/reset`); copy(`${baseUrl()}#/passwort/${r.token}`, 'Link kopiert. Er gilt 48 Stunden. Schick ihn nur an diesen Organisator.'); },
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
