'use strict';
// Turniere: anlegen, einladen, Kader, Flights, Start. Dazu die Einladungsseite für Spieler. Nutzt die Helfer aus app.js.
const baseUrl = () => me.shareUrl || location.origin + location.pathname;
async function copy(text, done = 'Link kopiert.') { try { await navigator.clipboard.writeText(text); toast(done); } catch { prompt('Link kopieren:', text); } }
const badge = r => r.state === 'live' ? liveButton(r.code) : `<span class="state">${STATE[r.state]}</span>`;
const roundCard = r => `<div class="card row between"><div class="withlogo">${logoImg(r.logo, 'small')}<div><h3>${esc(r.name)}</h3><span class="mute">${fdate(r.date)}, ${esc(r.course)}, ${esc(r.format)}, ${r.players} Spieler${me.role === 'admin' ? `, Organisator: ${esc(r.owner)}` : ''}</span></div></div><div class="row">${badge(r)}<a class="btn sec" href="#/turnier/${r.id}">Verwalten</a></div></div>`;

const cardText = c => !c ? '<span class="mute">Ergebnis noch nicht gespeichert</span>' : c.ok_name === null ? `<span class="off-air">Gespeichert von ${esc(c.by_name)}, Bestätigung fehlt</span>` : `<span class="on-air">✓ Bestätigt von ${esc(c.ok_name)}${+c.ok_org & 2 ? ', vom Organisator korrigiert' : ''}</span>`;

async function rounds(pg) {
  const list = await api('rounds');
  if (pg !== page) return;
  draw(`<h1>${me.role === 'admin' ? 'Alle Turniere' : 'Meine Turniere'}</h1><p><a class="btn" href="#/neu">Neues Turnier anlegen</a></p>${list.map(roundCard).join('') || '<p>Noch keine Turniere.</p>'}`);
}

// Macht aus dem gewählten Bild ein kleines PNG. Helle Logos mit durchsichtigem Grund bekommen einen dunkelblauen Hintergrund.
async function readLogo(file) {
  const img = new Image(), url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode().catch(() => { throw new Error('Dieses Bild kann der Browser nicht öffnen. Bitte nimm PNG, JPG, WebP oder SVG.'); });
    const w = img.naturalWidth || 600, h = img.naturalHeight || 300;
    for (let max = 800; max >= 200; max -= 150) {
      const k = Math.min(max / w, max * .6 / h, file.type.includes('svg') ? 99 : 1), c = document.createElement('canvas'), x = c.getContext('2d');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      x.drawImage(img, 0, 0, c.width, c.height);
      const p = x.getImageData(0, 0, c.width, c.height).data;
      let light = 0, solid = 0;
      for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 128) { solid++; light += p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11; }
      if (!solid) throw new Error('Das Bild ist leer.');
      if (solid < p.length / 4 * .9 && light / solid > 190) {
        const pad = Math.round(c.width * .05), copy = document.createElement('canvas');
        copy.width = c.width; copy.height = c.height; copy.getContext('2d').drawImage(c, 0, 0);
        c.width += pad * 2; c.height += pad * 2;
        x.fillStyle = '#00375d'; x.fillRect(0, 0, c.width, c.height); x.drawImage(copy, pad, pad);
      }
      const data = c.toDataURL('image/png');
      if (data.length < 700000) return data;
    }
    throw new Error('Das Bild ist zu groß. Bitte nimm ein einfacheres Logo.');
  } finally { URL.revokeObjectURL(url); }
}

// ---------- Anlegen und Bearbeiten ----------
async function roundForm(pg, id) {
  const [list, old] = await Promise.all([api('courses'), id ? api('rounds/' + id) : null]);
  if (pg !== page) return;
  if (old && !list.some(c => c.id === old.round.course.id)) list.push(old.round.course);
  const F = me.formats, course = () => list.find(c => c.id === S.course);
  if (old) S = { ...old.round, country: old.round.course.country, course: old.round.course.id };
  else {
    const c = list.find(c => !isDemo(c)) || list[0], now = new Date();
    S = { name: '', date: new Date(now - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10), country: c?.country || 'DE', course: c?.id || '', format: 'stableford', scoring: 'stableford', teamSize: null, allowance: 95, holes: 'all' };
  }
  let logo; // undefined = unverändert, null = entfernen, sonst neues Bild
  const ask = `mailto:${me.adminMail}?subject=${encodeURIComponent('Foremat: Golfplatz fehlt')}&body=${encodeURIComponent('Hallo,\n\nbitte legt diesen Golfplatz an:\n\nName:\nLand:\n\nScorekarte und Vorgabentabelle hänge ich an, falls vorhanden.\n\nViele Grüße')}`;
  function show() {
    const c = course(), f = F[S.format], have = COUNTRIES.filter(k => list.some(c => c.country === k)), here = list.filter(c => c.country === S.country);
    draw(`<h1>${id ? 'Turnier bearbeiten' : 'Neues Turnier'}</h1>
    ${old && old.state !== 'draft' ? '<div class="note">Das Turnier läuft schon. Beim Wechsel zu oder von einer Teamform mit einem Ball (Scramble, Foursome, Greensome) gehen eingetragene Scores nicht mit.</div>' : ''}
    <div class="grid"><label>Name des Turniers<input data-b="name" placeholder="z. B. Mallorca Tag 1" maxlength="100" value="${esc(S.name)}"></label><label>Datum<input type="date" data-b="date" value="${esc(S.date)}"></label></div>
    <h2>Logo</h2><div class="card sand"><p>Dein Logo erscheint auf der Einladung, bei der Scoreeingabe und in der Live-Rangliste.</p>${logo ? `<img class="tlogo" src="${logo}" alt="Vorschau des Logos">` : logo === undefined ? logoImg(S.logo) : ''}
    <div class="row"><label>${logo || (logo === undefined && S.logo) ? 'Anderes Logo wählen' : 'Logo wählen (freiwillig)'}<input type="file" accept="image/*" data-change="logo"></label>${logo || (logo === undefined && S.logo) ? '<button class="del" data-act="noLogo">Logo entfernen</button>' : ''}</div></div>
    <h2>Golfplatz</h2><div class="grid">
    <label>Land<select data-change="country">${have.length ? `<optgroup label="Mit Golfplätzen">${have.map(k => opt(k, country(k), S.country)).join('')}</optgroup>` : ''}<optgroup label="Weitere Länder">${COUNTRIES.filter(k => !have.includes(k)).map(k => opt(k, country(k), S.country)).join('')}</optgroup></select></label>
    <label>Golfplatz<select data-change="course"${here.length ? '' : ' disabled'}>${here.map(c => opt(c.id, c.name, S.course)).join('') || '<option>Noch kein Platz</option>'}</select></label>
    ${c?.holes.length === 18 ? `<label>Löcher<select data-b="holes">${opt('all', '1 bis 18', S.holes)}${opt('front', '1 bis 9', S.holes)}${opt('back', '10 bis 18', S.holes)}</select></label>` : ''}</div>
    <p style="margin-top:12px">${me.role === 'admin' ? 'Dein Golfplatz fehlt? <a href="#/platz/neu">Golfplatz anlegen</a>' : `Dein Golfplatz fehlt? Neue Plätze legt der Admin an. Schreib eine E-Mail an <a href="${esc(ask)}">${esc(me.adminMail)}</a>, am besten mit Scorekarte und Vorgabentabelle.`}</p>
    <h2>Spielform</h2><div class="grid">
    <label>Spielform<select data-change="format">${Object.entries(F).filter(([k, v]) => !v.off || k === S.format).map(([k, v]) => opt(k, v.name, S.format)).join('')}</select></label>
    ${f.sizes ? `<label>Teamgröße<select data-change="size">${opt(2, '2er-Team', S.teamSize)}${opt(4, '4er-Team', S.teamSize)}</select></label>` : ''}
    ${Array.isArray(f.scoring) ? `<label>Zählweise<select data-change="scoring">${f.scoring.map(k => opt(k, { stableford: 'Stableford-Punkte', stroke: 'Zählspiel (Schläge)', match: 'Lochspiel' }[k], S.scoring)).join('')}</select></label>` : ''}
    ${f.gross ? '' : `<label>Vorgabenanteil in %<input type="number" min="0" max="100" data-b="allowance" value="${esc(S.allowance)}"></label>`}</div>
    <p class="mute" style="margin-top:12px">${esc(f.info)}${f.kind === 'oneball' ? ' Die Teamvorgabe entsteht automatisch aus den Einzelvorgaben. 100 % ist der empfohlene WHS-Wert.' : ''}${+S.teamSize === 4 ? ' Fehlt jemand, geht es auch zu dritt.' : ''}</p>
    <div class="row" style="margin-top:28px"><button data-act="save" data-wait>${id ? 'Änderungen speichern' : 'Turnier anlegen'}</button><a class="btn sec" href="#/${id ? 'turnier/' + id : 'turniere'}">Abbrechen</a></div>`);
  }
  Object.assign(acts, {
    logo: async el => { try { if (el.files[0]) { const l = await readLogo(el.files[0]); if (pg !== page) return; logo = l; show(); } } catch (e) { toast(e.message); } },
    noLogo: () => { logo = null; show(); },
    country: el => { S.country = el.value; S.course = list.find(c => c.country === S.country)?.id || ''; show(); },
    course: el => { S.course = el.value; show(); },
    format: el => { const f = F[S.format = el.value]; S.scoring = Array.isArray(f.scoring) ? f.scoring[0] : 'stableford'; S.teamSize = f.sizes ? 2 : null; S.allowance = f.allowance; show(); },
    size: el => { S.teamSize = +el.value; S.allowance = F[S.format].sizes[S.teamSize]; show(); },
    scoring: el => { const f = F[S.format]; S.scoring = el.value; if (f.matchAllowance) S.allowance = S.scoring === 'match' ? f.matchAllowance : f.allowance; show(); },
    save: async () => {
      const c = course();
      if (!c) throw new Error('Bitte einen Golfplatz wählen.');
      const body = { name: S.name.trim() || c.name, date: S.date, course: S.course, format: S.format, scoring: S.scoring, teamSize: S.teamSize, allowance: num(S.allowance), holes: c.holes.length === 18 ? S.holes : 'all' };
      const rid = (await api(id ? 'rounds/' + id : 'rounds', { method: id ? 'PUT' : 'POST', body })).id;
      if (logo !== undefined && (logo || S.logo)) await post(`rounds/${rid}/logo`, { png: logo && logo.split(',')[1] }).catch(e => toast(`Das Turnier ist gespeichert, aber das Logo nicht: ${e.message}`));
      location.hash = '#/turnier/' + rid;
    },
  });
  show();
}

// ---------- Verwalten ----------
async function roundView(pg, id) {
  let d = await api('rounds/' + id), flights = [], dirty = false, edit = null;
  if (pg !== page) return;
  const fmt = () => me.formats[d.round.format], teams = () => fmt().team && d.round.teamSize !== 4;
  const person = pid => d.squad.find(p => p.id === pid);
  const teeFor = p => { const ts = d.round.course.tees; return (ts.find(t => t.gender === p.gender && t.name.toLowerCase() === (p.gender === 'W' ? 'rot' : 'gelb')) || ts.find(t => t.gender === p.gender) || ts.find(t => !t.gender) || ts[0]).id; };
  const reset = () => { flights = d.round.flights.map(f => ({ id: f.id, players: f.players.map(p => ({ id: p.id, tee: p.tee, team: p.team })) })); dirty = false; };
  const free = () => d.squad.filter(p => !flights.some(f => f.players.some(x => x.id === p.id)));
  const place = (pid, f) => f.players.push({ id: pid, tee: teeFor(person(pid)), team: d.round.teamSize === 4 || f.players.length < 2 ? 1 : 2 });
  const move = (pid, label, cur) => `<select aria-label="${label}" data-change="move" data-p="${pid}">${opt('', cur < 0 ? 'Flight wählen' : 'nicht eingeteilt', '')}${flights.map((f, i) => f.players.length < 4 || i === cur ? opt(i, 'Flight ' + (i + 1), cur) : '').join('')}${opt('neu', 'neuer Flight', '')}</select>`;

  const invite = () => {
    const url = `${baseUrl()}#/einladung/${d.invite}`, text = `Du bist eingeladen: ${d.round.name} am ${d.round.date.split('-').reverse().join('.')}, ${d.round.course.name}. Melde dich hier mit E-Mail und HCPI an: ${url}`;
    return `<h2>Spielpartner einladen</h2><div class="card sand flight"><div class="qr">${qrSvg(url)}</div><div><p>Schick diesen Link an deine Mitspieler. Sie melden sich mit E-Mail und aktuellem HCPI an und erscheinen dann im Kader.</p><p class="url">${esc(url)}</p>
    <div class="row"><button data-act="copy" data-t="${esc(url)}">Link kopieren</button><a class="btn sec" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">WhatsApp</a><a class="btn sec" href="mailto:?subject=${encodeURIComponent('Einladung: ' + d.round.name)}&amp;body=${encodeURIComponent(text)}">E-Mail</a></div></div></div>`;
  };
  const squad = () => `<h2>Kader (${d.squad.length})</h2>${d.squad.length ? `<div class="scroll"><table><tr><th>Name</th><th class="n">HCPI</th><th></th><th>E-Mail</th><th></th></tr>${d.squad.map(p => `<tr><td><strong>${esc(p.name)}</strong></td><td class="n">${hcp(p.hi)}</td><td>${p.gender === 'W' ? 'Damen' : 'Herren'}</td><td>${esc(p.email || '–')}</td><td class="n"><button class="link" data-act="edit" data-p="${p.id}">Ändern</button> <button class="link red" data-act="drop" data-p="${p.id}">Entfernen</button></td></tr>`).join('')}</table></div>` : '<p>Noch hat sich niemand angemeldet.</p>'}
    <details id="person"${edit ? ' open' : ''}><summary>${edit ? `${esc(edit.name)} ändern` : 'Spieler selbst eintragen'}</summary><form data-submit="person" class="card"><div class="grid small"><label>Name<input name="name" maxlength="60" value="${esc(edit?.name)}" required></label><label>HCPI<input name="hi" placeholder="18,4" value="${hcp(edit?.hi)}" required></label><label>Wertung<select name="gender">${opt('M', 'Herren', edit?.gender)}${opt('W', 'Damen', edit?.gender)}</select></label><label>E-Mail (freiwillig)<input name="email" type="email" value="${esc(edit?.email)}"></label></div><div class="row" style="margin-top:12px"><button>${edit ? 'Speichern' : 'In den Kader'}</button>${edit ? '<button type="button" class="sec" data-act="cancel">Abbrechen</button>' : ''}</div></form></details>`;
  const lineup = () => {
    const rest = free(), tees = d.round.course.tees;
    return `<h2>Flights</h2>${d.squad.length ? '' : '<p>Sobald Spieler im Kader sind, teilst du sie hier ein.</p>'}
    ${rest.length ? `<div class="card sand"><div class="row between"><h3>Noch nicht eingeteilt (${rest.length})</h3><button class="sec" data-act="auto">Automatisch verteilen</button></div>${rest.map(p => `<div class="assign"><span>${esc(p.name)} <span class="mute">${hcp(p.hi)}</span></span>${move(p.id, `Flight für ${esc(p.name)}`, -1)}</div>`).join('')}</div>` : ''}
    ${flights.map((f, i) => `<div class="card"><h3>Flight ${i + 1}</h3>${f.players.map((x, j) => { const p = person(x.id); return `<div class="assign${teams() ? ' four' : ' three'}"><span><strong>${esc(p.name)}</strong> <span class="mute">${hcp(p.hi)}</span></span>
      <select aria-label="Abschlag für ${esc(p.name)}" data-change="tee" data-i="${i}" data-j="${j}">${tees.map(t => opt(t.id, teeTitle(t), x.tee)).join('')}</select>
      ${teams() ? `<select aria-label="Team für ${esc(p.name)}" data-change="team" data-i="${i}" data-j="${j}">${opt(1, 'Team 1', x.team)}${opt(2, 'Team 2', x.team)}</select>` : ''}${move(p.id, `Flight für ${esc(p.name)}`, i)}</div>`; }).join('')}</div>`).join('')}
    ${dirty ? '<div class="savebar"><span>Einteilung noch nicht gespeichert</span><button data-act="saveFlights" data-wait>Speichern</button><button class="sec" data-act="undo">Verwerfen</button></div>' : ''}`;
  };
  const phones = () => `<h2>Live-Scoring</h2><p>In jedem Flight trägt mindestens ein Handy die Scores ein. Angemeldete Spieler finden die Eingabe über ihren Einladungslink, alle anderen scannen den QR-Code.</p>
    ${d.round.flights.map((f, i) => { const s = d.status[i], url = `${baseUrl()}#/f/${f.code}`; return `<div class="card flight"><div class="qr">${qrSvg(url)}</div><div><h3>Flight ${i + 1}</h3><p><span class="${s.phones ? 'on-air' : 'off-air'}">${s.phones ? `${s.phones} ${s.phones > 1 ? 'Handys' : 'Handy'} verbunden` : 'Kein Handy verbunden'}</span>, ${s.done ?? 0} von ${d.holes} Löchern eingetragen<br>${cardText(s.card)}</p>
    <table>${s.units.map(u => `<tr><td>${esc(u.name)}</td><td class="mute">${esc(u.tee)}</td><td class="n">${fmt().gross ? 'Brutto' : `Vorgabe <strong>${hcp(u.ph)}</strong>`}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:12px"><a class="btn sec" href="#/f/${f.code}${s.card || d.state === 'done' ? '/korrigieren' : ''}">${s.card || d.state === 'done' ? 'Scores korrigieren' : 'Scores öffnen'}</a><button class="sec" data-act="copy" data-t="${esc(url)}">Link kopieren</button></div></div></div>`; }).join('')}`;
  const watch = () => { const url = `${baseUrl()}#/live/${d.code}`; return `<h2>Zuschauer</h2><div class="card sand flight"><div class="qr">${qrSvg(url)}</div><div><p>Nur ansehen, ohne Eingabe. Code: <strong class="big">${d.code}</strong></p><button class="sec" data-act="copy" data-t="${esc(url)}">Link kopieren</button></div></div>`; };

  function show() {
    const r = d.round, st = d.state;
    draw(`${logoImg(r.logo)}<div class="row between"><h1>${esc(r.name)}</h1>${badge(d)}</div><p>${fdate(r.date)}, ${esc(r.course.name)}, ${esc(fmt().name)}${r.teamSize ? ` im ${r.teamSize}er-Team` : ''}${r.scoring === 'match' ? ' als Lochspiel' : ''}${fmt().gross ? '' : `, ${r.allowance} % Vorgabenanteil`}</p>
    <div class="row">${st === 'draft' ? `<button class="start" data-act="start" data-wait${dirty ? ' disabled' : ''}>Turnier starten</button>` : `<a class="btn" href="#/live/${d.code}">Rangliste</a>`}${st === 'live' ? '<button class="sec" data-act="finish" data-wait>Turnier beenden</button>' : st === 'done' ? '<button class="sec" data-act="reopen" data-wait>Wieder öffnen</button>' : ''}<a class="btn sec" href="#/bearbeiten/${id}">Bearbeiten</a><button class="del" data-act="remove">Löschen</button></div>
    ${st === 'draft' && d.problem && d.squad.length ? `<p class="mute" style="margin-top:12px">Vor dem Start: ${esc(d.problem)}</p>` : ''}
    ${st === 'draft' ? invite() + squad() + lineup() + watch() : phones() + watch() + squad() + (st === 'live' ? lineup() : '')}`);
  }
  const load = async force => {
    const x = await api('rounds/' + id);
    if (pg !== page) return;
    // während einer Eingabe nichts neu zeichnen
    const f = app.querySelector('#person form'), busy = dirty || edit || f?.elements.name.value || app.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
    if (busy && !force) return;
    d = x;
    reset();
    const open = app.querySelector('#person')?.open;
    show();
    if (open && !edit) app.querySelector('#person').open = true;
  };
  const step = (what, question) => async () => { if (question && !confirm(question)) return; await post(`rounds/${id}/${what}`); await load(true); scrollTo(0, 0); };
  Object.assign(acts, {
    copy: b => copy(b.dataset.t),
    start: async () => {
      const n = free().length;
      if (confirm(`Turnier jetzt starten? Danach können die Flights Scores eintragen.${n ? ` ${n} Spieler aus dem Kader ${n === 1 ? 'ist' : 'sind'} noch keinem Flight zugeteilt.` : ''}`)) await step('start')();
    },
    finish: async () => {
      await load(true);
      const open = d.status.map((s, i) => s.card && s.card.ok_name !== null ? 0 : i + 1).filter(Boolean);
      if (confirm(`Turnier beenden? Danach sind keine Eingaben mehr möglich, bis du es wieder öffnest.${open.length ? ` Noch nicht bestätigt: Flight ${open.join(', ')}.` : ''}`)) await step('finish')();
    },
    reopen: step('reopen'),
    remove: async () => { if (confirm(`„${d.round.name}“ mit Kader und allen Scores endgültig löschen?`)) { await api('rounds/' + id, { method: 'DELETE' }); location.hash = '#/turniere'; } },
    move: el => {
      const pid = el.dataset.p, v = el.value;
      const target = v === 'neu' ? null : v === '' ? undefined : flights[+v];
      if (target?.players.some(x => x.id === pid)) return;
      flights.forEach(f => { f.players = f.players.filter(x => x.id !== pid); });
      if (target) place(pid, target);
      else if (target === null) { flights.push({ players: [] }); place(pid, flights.at(-1)); }
      flights = flights.filter(f => f.players.length);
      dirty = true;
      show();
    },
    auto: () => { free().forEach(p => { let f = flights.find(f => f.players.length < 4); if (!f) flights.push(f = { players: [] }); place(p.id, f); }); dirty = true; show(); },
    tee: el => { flights[el.dataset.i].players[el.dataset.j].tee = el.value; dirty = true; show(); },
    team: el => { flights[el.dataset.i].players[el.dataset.j].team = +el.value; dirty = true; show(); },
    undo: () => { reset(); show(); },
    saveFlights: async () => { await post(`rounds/${id}/flights`, { flights }); toast('Einteilung gespeichert.'); await load(true); },
    edit: b => { edit = person(b.dataset.p); show(); app.querySelector('#person').scrollIntoView({ block: 'center' }); },
    cancel: () => { edit = null; show(); },
    drop: async b => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      const p = person(b.dataset.p);
      if (confirm(`${p.name} aus dem Kader entfernen?${d.state === 'draft' ? '' : ' Eingetragene Scores gehen verloren.'}`)) { await post(`rounds/${id}/unsquad`, { id: p.id }); await load(true); }
    },
    person: submit(async f => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      const e = f.elements;
      await post(`rounds/${id}/squad`, { id: edit?.id, name: e.name.value, hi: num(e.hi.value), gender: e.gender.value, email: e.email.value });
      edit = null;
      f.reset();
      draw.last = null;
      await load(true);
    }),
  });
  reset();
  show();
  timer = setInterval(() => document.hidden || load().catch(() => {}), 6000);
}

// ---------- Einladung (Spieler) ----------
async function invitation(pg, code) {
  code = code.toUpperCase();
  const K = 'player:' + code, get = () => api('join/' + code, { player: load(K, '') });
  let d = await get();
  if (pg !== page) return;
  const head = () => `<section class="hero">${logoImg(d.logo)}<p class="mute">${d.organizer ? `${esc(d.organizer)} lädt dich ein` : 'Einladung zum Turnier'}</p><h1>${esc(d.name)}</h1><p>${fdate(d.date)}, ${esc(d.course)}, ${esc(country(d.country))}<br>${esc(d.format)}: ${esc(d.info)}</p></section>`;
  const form = () => `${d.state === 'draft' ? '' : `<div class="note">Das Turnier ${d.state === 'live' ? 'läuft schon' : 'ist beendet'}. Bist du bereits angemeldet, kommst du mit E-Mail und HCPI wieder hinein.</div>`}
    <h2>${d.state === 'draft' ? 'Jetzt anmelden' : 'Anmelden'}</h2><form data-submit="join" class="card narrow"><label>E-Mail-Adresse<input name="email" type="email" autocomplete="email" required></label><label>Aktueller HCPI<input name="hi" placeholder="z. B. 18,4 oder +1,4" autocomplete="off" required></label>
    ${d.state === 'draft' ? `<label>Name<input name="name" autocomplete="name" maxlength="60"></label><label>Wertung<select name="gender">${opt('M', 'Herren')}${opt('W', 'Damen')}</select></label>
    <label class="check"><input name="consent" type="checkbox"><span>Ich bin einverstanden, dass Name, E-Mail-Adresse und HCPI für dieses Turnier gespeichert werden. Die E-Mail-Adresse sehen nur Organisator und Admin. Name, Vorgabe und Ergebnis sehen alle, die den Link zur Rangliste haben.${privacy()}</span></label>` : ''}<button>Anmelden</button></form>
    ${d.state === 'draft' ? '<p class="mute">Schon angemeldet, aber auf einem anderen Gerät? Dann reichen E-Mail und HCPI.</p>' : ''}`;
  const mine = () => `<div class="row between"><h2>Hallo ${esc(d.me.name)}, du bist dabei</h2>${d.state === 'live' ? liveButton(d.code) : ''}</div>
    ${d.me.flight ? `<p>Du spielst in <strong>Flight ${d.me.flight}</strong> mit: ${esc(d.me.mates.filter(n => n !== d.me.name).join(', ') || 'noch niemandem')}.</p>` : `<p>${d.state === 'draft' ? 'Der Organisator teilt dich noch einem Flight zu.' : 'Du bist keinem Flight zugeteilt. Bitte wende dich an den Organisator.'}</p>`}
    ${d.state === 'draft' ? `<p>Sobald das Turnier gestartet ist, kannst du hier Scores eintragen. Lass die Seite offen oder öffne den Link später noch einmal.</p>
      <form data-submit="hi" class="card narrow"><h3>HCPI aktualisieren</h3><label>Aktueller HCPI<input name="hi" value="${hcp(d.me.hi)}" required></label><button class="sec">Speichern</button></form><button class="del" data-act="leave">Vom Turnier abmelden</button>`
    : `${d.me.card?.canConfirm && d.state === 'live' ? `<div class="result"><h3>Bitte Ergebnis bestätigen</h3><p>${esc(d.me.card.by)} hat das Ergebnis von Flight ${d.me.flight} gespeichert.</p><a class="btn good" href="#/f/${d.me.scorer}">Prüfen und bestätigen</a></div>` : d.me.card?.state === 'confirmed' ? `<div class="result ok"><h3><span class="okmark">✓</span> Ergebnis bestätigt</h3></div>` : ''}<div class="row">${d.me.scorer && d.state === 'live' ? `<a class="btn" href="#/f/${d.me.scorer}">Scores eintragen</a>` : ''}<a class="btn sec" href="#/live/${d.code}">Rangliste</a></div>`}`;
  const show = () => draw(head() + (d.me ? mine() : form()));
  const reload = async () => { const x = await get(); if (pg !== page) return; d = x; show(); };
  Object.assign(acts, {
    join: submit(async f => {
      const e = f.elements;
      const r = await post('join/' + code, { email: e.email.value, hi: num(e.hi.value), name: e.name?.value || '', gender: e.gender?.value, consent: e.consent?.checked });
      save(K, r.secret);
      await reload();
      scrollTo(0, 0);
    }),
    hi: submit(async f => { await api(`join/${code}/me`, { method: 'POST', body: { hi: num(f.elements.hi.value) }, player: load(K, '') }); toast('HCPI gespeichert.'); await reload(); }),
    leave: async () => { if (confirm('Wirklich vom Turnier abmelden?')) { await api(`join/${code}/me`, { method: 'POST', body: { leave: true }, player: load(K, '') }); localStorage.removeItem(K); await reload(); } },
  });
  show();
  // nur angemeldete Spieler warten hier auf Einteilung und Start
  timer = setInterval(() => document.hidden || !d.me || document.activeElement?.tagName === 'INPUT' || reload().catch(() => {}), 6000);
}
