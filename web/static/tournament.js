'use strict';
// Turniere: anlegen, einladen, Kader, Flights, Start. Dazu die Einladungsseite für Spieler. Nutzt die Helfer aus app.js.
const baseUrl = () => me.shareUrl || location.origin + '/';
// Fahrt je Spieler: keine Angabe, Läufer oder Cart (Liste in app.js). Der Hund ist ein eigenes Kästchen.
const transportOpts = cur => opt('', 'keine', cur) + Object.entries(TRANSPORT).map(([k, [e, t]]) => opt(k, `${e} ${t}`, cur)).join('');
// 3-Schläger-Turnier: Liste wie in engine/rounds.php (CLUBS), höchstens 3 je Spieler; die Wahl hat keinen Einfluss auf die Wertung
const CLUB_NAMES = { driver: 'Driver', holz5: '5er Holz', holz3: '3er Holz', holz4: '4er Holz', holz7: '7er Holz', holz9: '9er Holz', hybrid: 'Hybrid', eisen3: '3er Eisen', eisen4: '4er Eisen', eisen5: '5er Eisen', eisen6: '6er Eisen', eisen7: '7er Eisen', eisen8: '8er Eisen', eisen9: '9er Eisen', pitch: 'Pitch', grad50: '50 Grad', grad52: '52 Grad', grad56: '56 Grad', lob: 'Lob Wedge', putter: 'Putter' };
const clubsBox = (cur = []) => `<fieldset class="clubs" style="margin:12px 0;border:0;padding:0"><legend><strong>Deine 3 Schläger</strong></legend><p class="mute" style="margin:4px 0 8px">Wähle höchstens drei aus der Liste. Die Wahl hat keinen Einfluss auf die Wertung.</p><div class="chips">${Object.entries(CLUB_NAMES).map(([k, t]) => `<label class="chip"><input type="checkbox" name="clubs" value="${k}"${cur.includes(k) ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div></fieldset>`;
const clubsPicked = f => [...f.querySelectorAll('[name=clubs]:checked')].map(x => x.value);
const shareLink = (kind, code) => kind === 'e' ? `${baseUrl()}e/${code}` : `${baseUrl()}go/?${kind}=${code}`; // Einladung: foremat.de/e/CODE, das Home-Bildschirm-Symbol behält diese Adresse // e = Einladung, f = Flight, l = Rangliste (siehe go/index.html)
const personalLink = (invite, pid) => `${baseUrl()}e/${invite}#/einladung/${invite}/${pid}`; // persönlicher Link aus der Kaderliste: nur Anmeldung mit E-Mail und Turniercode
// Einladung: Link, QR-Code, E-Mail und WhatsApp. Steht in der Turnieransicht und im Formular „Turnier bearbeiten“.
// WhatsApp-Einladungstext. Platzhalter: {turnier}, {termin}, {link}, {name}. Pro Turnier: Organisator, Mitorganisatoren und Admin können ihn ändern (d.invText, gespeichert je Turnier-ID).
// Nur der Anfang ist änderbar (WA_INTRO). Alles ab dem Turniernamen ist fest (WA_FIXED).
const WA_INTRO = `⛳ *Einladung zum Golfturnier*

Hallo zusammen,

ich lade euch herzlich ein zum Turnier`;
// Startgeld-Hinweis (PayPal), für WhatsApp, Einladungs-Mail und Einladungsseite. Leer, wenn das Turnier kein Startgeld hat.
// Startgeld fürs Speichern. Der unveränderte Vorgabe-Link ohne Namen zählt als kein Link.
const payBody = s => { const link = (s.payLink || '').trim().replace(/^https:\/\/paypal\.me\/?$/i, ''), amount = (s.payAmount || '').trim(); return link || amount ? { link, amount } : null; };
const payNote = pay => !pay ? '' : `\n💶 Startgeld${pay.amount ? `: ${pay.amount}` : ''}${pay.link ? `. Bezahlen per PayPal: ${pay.link} (Verwendungszweck: dein Name)` : ''}`;
const WA_FIXED = `*{turnier}*

{termin}{zahlung}

Anmeldung mit E-Mail und HCPI: {link}
Den Turniercode bekommt ihr per E-Mail. Dort findet ihr auch Hinweise zum Homescreen und zu Benachrichtigungen.

Ich freue mich auf euch und wünsche schönes Spiel!

{signatur}`;
const waFill = (tpl, v) => tpl.replace(/\{(turnier|termin|link|signatur|zahlung)\}/g, (_, k) => v[k] ?? '').replace(/\s+$/, '');
// Hinweise für Homescreen und Benachrichtigungen stehen in der Bestätigungs-Mail und auf der Anmeldeseite, nicht in der WhatsApp-Nachricht.
const APP_TIPS = `<div class="card sand" style="margin-top:20px"><h3>Hinweise</h3><p><strong>Homescreen:</strong> Öffne die Einladung in Safari (iPhone) oder Chrome (Android) und lege sie über Teilen „Zum Home-Bildschirm“ bzw. Menü „Zum Startbildschirm hinzufügen“ ab. Lege das Symbol immer von diesem Link aus an.</p><p><strong>Benachrichtigungen:</strong> Schalte sie nach der Anmeldung ein. Dann erinnert dich Foremat 1 Stunde und 15 Minuten vor deinem Start.</p></div>`;
const waVars = d => {
  const many = d.days.length > 1;
  return { turnier: d.round.name, link: shareLink('e', d.invite), name: me.role === 'org' ? (me.profile?.first || me.name) : '', signatur: (d.invText?.sig || '').trim() || (me.role === 'org' ? (me.profile?.first || me.name) : ''), zahlung: payNote(d.round.pay),
    termin: many ? d.days.map(x => `📅 Tag ${x.nr}: ${fdate(x.date)}${startText(x.start, '\n🕙 Start: ')}\n📍 ${x.course}`).join('\n\n') : `📅 ${fdate(d.round.date)}${startText(d.days[0].start, '\n🕙 Start: ')}\n📍 ${d.round.course.name}\n🏌️ ${d.days[0]?.format || d.round.formatName || ''}` };
};
// Vorschau und Bearbeitung: der Text wird beim Verlassen des Feldes aktualisiert
const waFull = intro => `${intro.trim()}\n\n${WA_FIXED}`;
// Im Bearbeitungsbereich: oberes Feld = Einladungstext, unteres Feld (data-wa-sig) = Signatur. Leer = Vorname.
const waIntro = box => box.querySelector('textarea:not([data-wa-sig])');
const waPreview = el => {
  const box = el.closest('.watext-edit'), intro = waIntro(box), v = JSON.parse(intro.dataset.vars);
  v.signatur = box.querySelector('[data-wa-sig]').value.trim() || v.name || '';
  el.closest('.watext').querySelector('[data-wa-out]').textContent = waFill(waFull(intro.value), v);
};
const waCopy = b => copy(b.closest('.watext').querySelector('[data-wa-out]').textContent, 'Einladungstext kopiert. Jetzt in WhatsApp einfügen.');
async function waSave(b) {
  const box = b.closest('.watext-edit');
  const r = await api('invite-text', { method: 'POST', body: { root: box.dataset.root, waText: waIntro(box).value, waSig: box.querySelector('[data-wa-sig]').value } });
  toast(r.invText?.text || r.invText?.sig ? 'Einladungstext gespeichert.' : 'Standardtext verwendet.');
}
async function waReset(b) {
  const box = b.closest('.watext-edit');
  await api('invite-text', { method: 'POST', body: { root: box.dataset.root, waText: '', waSig: '' } });
  waIntro(box).value = WA_INTRO; box.querySelector('[data-wa-sig]').value = ''; waPreview(waIntro(box)); toast('Standardtext wiederhergestellt.');
}
const inviteBlock = d => {
  const many = d.days.length > 1, url = shareLink('e', d.invite), v = waVars(d), tpl = d.invText?.text || WA_INTRO;
  const text = `Du bist eingeladen: ${d.round.name} ${many ? `vom ${fdate(d.days[0].date)} bis ${fdate(d.days.at(-1).date)}` : `am ${fdate(d.round.date)}, ${d.round.course.name}`}. Melde dich hier mit E-Mail und aktuellem HCPI an: ${url} Den Turniercode bekommst du danach per E-Mail. Tipp: Schalte danach auf der Seite die Benachrichtigungen ein und sende die Test-Benachrichtigung, dann erinnert dich Foremat rechtzeitig vor dem Start.`;
  return `<h2>Spielpartner einladen</h2><div class="card sand flight"><div class="qr">${qrSvg(url)}</div><div><p>Schick diesen Link an deine Mitspieler, die noch nicht im Kader stehen. Sie melden sich mit E-Mail und aktuellem HCPI an und erscheinen dann im Kader. Die Bestätigung mit dem Turniercode kommt automatisch per E-Mail. Spieler, die du schon eingetragen hast, lädst du mit „Einladen“ in der Kaderliste ein.</p><p class="mute">Tipp: Danach den Link auf den Homescreen legen, dann öffnet sich das Turnier direkt.</p><p class="url">${esc(url)}</p>
    <div class="row"><button data-act="copy" data-t="${esc(url)}">Link kopieren</button></div></div><details class="watext"><summary>Einladungstext für WhatsApp</summary><p data-wa-out>${esc(waFill(waFull(tpl), v))}</p><div class="row"><button data-act="copyWa">Text kopieren</button></div>
    <details class="watext-edit" data-root="${esc(d.root)}"><summary>Text bearbeiten</summary><label>Mein Einladungstext<textarea rows="14" data-change="waPreview" data-vars="${esc(JSON.stringify(v))}">${esc(tpl)}</textarea></label>
    <label>Signatur (ganz unten, z. B. dein Name und deine Telefonnummer)<textarea rows="3" data-wa-sig data-change="waPreview" placeholder="Viele Grüße&#10;Jacques">${esc(d.invText?.sig || '')}</textarea></label>
    <p class="mute">Oben schreibst du frei, unten steht deine Signatur. Turniername, Termin, Link und Hinweise bleiben fest. Ohne Signatur steht dort dein Vorname.</p>
    <div class="row"><button data-act="waSave" data-wait>Speichern</button>${d.invText?.text || d.invText?.sig ? '<button class="sec" data-act="waReset">Standardtext verwenden</button>' : ''}</div></details></details></div>`;

};
function copy(text, done = 'Link kopiert.') {
  // Zuerst das alte, synchrone Kopieren: auf dem iPhone ist die Tipp-Erlaubnis nach einem await schon verbraucht
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; ta.style.top = '0';
  document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* ältere Browser */ }
  ta.remove();
  if (ok) return toast(done);
  navigator.clipboard?.writeText(text).then(() => toast(done), () => prompt('Zum Kopieren markieren und kopieren:', text));
  if (!navigator.clipboard) prompt('Zum Kopieren markieren und kopieren:', text);
}
const badge = r => r.state === 'live' ? liveButton(r.code) : `<span class="state">${STATE[r.state]}</span>`;
const roundCard = r => `<div class="card row between"><div class="withlogo">${logoImg(r.logo, 'small')}<div><h3>${esc(r.name)}</h3><span class="mute">${r.days > 1 ? `${r.days} Tage, ${fdate(r.date)} bis ${fdate(r.until)}` : `${fdate(r.date)}, ${esc(r.course)}, ${esc(r.format)}`}, ${r.players} Spieler${me.role === 'admin' ? `, Organisator: ${esc(r.owner)}${r.coHost ? `, 2. Organisator: ${esc(r.coHost)}` : ''}${r.coHost3 ? `, 3. Organisator: ${esc(r.coHost3)}` : ''}` : r.player ? ', du bist im Kader' : r.mine === false ? ', du bist 2. Organisator' : ''}</span></div></div><div class="row">${badge(r)}${r.player ? `<a class="btn sec" href="#/live/${r.code}">Rangliste</a>` : `<a class="btn sec" href="#/turnier/${r.id}">Verwalten</a>`}</div></div>`;

const cardText = c => !c ? '<span class="mute">Ergebnis noch nicht gespeichert</span>' : c.ok_name === null ? `<span class="off-air">Gespeichert von ${esc(c.by_name)}, Bestätigung fehlt</span>` : `<span class="on-air">✓ Bestätigt von ${esc(c.ok_name)}${+c.ok_org & 2 ? ', vom Organisator korrigiert' : ''}</span>`;

// Laufende und vorbereitete Turniere. Abgeschlossene (Status done) stehen im Archiv.
async function rounds(pg) {
  // Einzelmatches gehören ins Konto (Meine Golfplätze), nicht in die Turnierliste; der Admin sieht alles
  const list = (await api('rounds')).filter(r => me.role === 'admin' || !r.einzel);
  if (pg !== page) return;
  const open = list.filter(r => r.state !== 'done'), closed = list.length - open.length;
  draw(`<h1>${me.role === 'admin' ? 'Alle Turniere' : 'Meine Turniere'}</h1><p><a class="btn" href="#/neu">Turnier oder eigene Runde anlegen</a> <a class="btn sec" href="#/archiv">${me.role === 'admin' ? 'Allgemeines Archiv' : 'Mein Archiv'} (${closed})</a></p>${open.map(roundCard).join('') || '<p>Keine laufenden Turniere.</p>'}`);
}

// Archiv: Administrator sieht alle abgeschlossenen Turniere, Organisatoren nur ihre eigenen (inkl. 2. Organisator)
async function archive(pg) {
  // Das Archiv enthält nur echte Turniere; Einzelmatches gehören ins Konto (Meine Golfplätze)
  const list = (await api('rounds')).filter(r => r.state === 'done' && (me.role === 'admin' || !r.einzel));
  if (pg !== page) return;
  draw(`<h1>${me.role === 'admin' ? 'Allgemeines Archiv' : 'Mein Archiv'}</h1><p class="mute">Abgeschlossene Turniere.</p><p><a class="btn sec" href="#/turniere">Zurück zu den Turnieren</a></p>${list.map(r => `${roundCard(r)}${r.player ? '' : `<p style="margin:-8px 0 16px"><a class="btn sec" href="#/kopie/${r.id}">Als neues Turnier kopieren</a></p>`}`).join('') || '<p>Noch kein abgeschlossenes Turnier.</p>'}`);
}

// Macht aus dem gewählten Bild ein kleines PNG und liest die Farben aus. Helle Logos mit durchsichtigem Grund bekommen einen dunklen Hintergrund.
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
      const theme = Theme.fromPixels(p);
      let light = 0, solid = 0;
      for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 128) { solid++; light += p[i] * .3 + p[i + 1] * .59 + p[i + 2] * .11; }
      if (!solid) throw new Error('Das Bild ist leer.');
      if (solid < p.length / 4 * .9 && light / solid > 190) {
        const pad = Math.round(c.width * .05), copy = document.createElement('canvas');
        copy.width = c.width; copy.height = c.height; copy.getContext('2d').drawImage(c, 0, 0);
        c.width += pad * 2; c.height += pad * 2;
        x.fillStyle = theme?.main || '#00375d'; x.fillRect(0, 0, c.width, c.height); x.drawImage(copy, pad, pad);
      }
      const data = c.toDataURL('image/png');
      if (data.length < 700000) return { data, theme };
    }
    throw new Error('Das Bild ist zu groß. Bitte nimm ein einfacheres Logo.');
  } finally { URL.revokeObjectURL(url); }
}

// Profilbild: quadratischer Ausschnitt aus der Bildmitte
async function readPhoto(file) {
  const img = new Image(), url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode().catch(() => { throw new Error('Dieses Bild kann der Browser nicht öffnen. Bitte nimm JPG, PNG oder WebP.'); });
    const s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
    c.width = c.height = Math.min(320, s);
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, c.width, c.height);
    return c.toDataURL('image/png').split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}

// ---------- Anlegen und Bearbeiten ----------
// id: Tag bearbeiten; add: Tag zum Turnier id hinzufügen; sonst neues Turnier
async function roundForm(pg, id, add = false, dup = false) {
  const [list, old] = await Promise.all([api('courses'), id ? api('rounds/' + id) : null]);
  if (pg !== page) return;
  old?.round && !list.some(c => c.id === old.round.course.id) && list.push(old.round.course);
  // Kopie: alle Turniertage mit allen Einstellungen laden (die Übersicht hat nur die Eckdaten)
  const dayRounds = dup && old ? await Promise.all(old.days.map(d => api('rounds/' + d.id))) : null;
  if (pg !== page) return;
  dayRounds?.forEach(x => !list.some(c => c.id === x.round.course.id) && list.push(x.round.course));
  let allDays = false; // Bearbeiten: Vorgabenanteil auch für die anderen Turniertage übernehmen
  const F = me.formats, courseOf = d => list.find(c => c.id === d.course), fresh = !id || dup, edit = id && !add && !dup, multi = () => S.days.length > 1 || (old && (add || old.days.length > 1));
  const plus = date => { const d = new Date(date + 'T12:00'); d.setDate(d.getDate() + 1); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
  const fromRound = r => ({ date: r.date, country: r.course.country, course: r.course.id, format: r.format, choice: r.variant || r.format, formatName: r.formatName, formatInfo: r.formatInfo, scoring: r.scoring, teamSize: r.teamSize, allowance: r.allowance, holes: r.holes, combo: r.combo, counts: r.counts, strike: r.strike, time: r.time || '', gap: r.gap ?? 10, startTee: r.startTee || 1 });
  if (old) {
    S = { name: old.round.name, logo: dup ? null : old.round.logo, netClasses: !!old.round.netClasses, einzel: !!old.round.einzel, netJoint: old.round.netJoint ?? !!old.round.netClasses, netCount: old.round.netCount || 3, teamCup: old.round.teamCup || 0, flightCup: !!old.round.flightCup, teamScore: old.round.teamScore || 'avg', teamColors: old.round.teamColors || ['blau', 'rot', 'gruen'], netLimits: old.round.netLimits?.map(v => (v < 0 ? '+' : '') + Math.abs(v).toFixed(1).replace('.', ',')) || null, grossJoint: !!old.round.grossJoint, noDouble: !!old.round.noDouble, tiebreak: old.round.tiebreak || '', days: dup ? dayRounds.map(x => ({ ...fromRound(x.round), date: '' })) : [fromRound(old.round)] };
    if (add) S.days[0].date = plus(old.days.at(-1).date);
  } else {
    const c = list.find(c => !isDemo(c)) || list[0], now = new Date();
    S = { name: '', netClasses: false, einzel: false, netJoint: false, netCount: 3, netLimits: null, teamCup: 0, flightCup: false, teamScore: 'avg', teamColors: ['blau', 'rot', 'gruen'], grossJoint: false, noDouble: false, tiebreak: 'hard', days: [{ date: new Date(now - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10), country: c?.country || 'DE', course: c?.id || '', format: 'both', choice: 'both', scoring: 'mixed', teamSize: null, allowance: 100, holes: 'all', counts: true, time: '', gap: 10, startTee: 1 }] };
  }
  S.description ??= old?.round.description || '';
  S.payLink ??= old?.round.pay?.link || 'https://paypal.me/'; // Vorgabe: nur noch den PayPal-Namen anhängen
  S.payAmount ??= old?.round.pay?.amount || '';
  S.loginCode ??= dup ? '' : old?.round.loginCode || ''; // Turniercode für die Anmeldung mit E-Mail
  const asHost = fresh && me.role === 'org'; // der Organisator ist immer der erste Spieler im Kader
  if (asHost) Object.assign(S, { plays: true, hi: hcp(me.profile.hi), gender: me.profile.gender || '' });
  let logo; // undefined = unverändert, null = entfernen, sonst neues Bild
  const docPick = {}; // Ausschreibung/Regeln: undefined = unverändert, null = entfernen, sonst {name, pdf}
  const docNow = k => docPick[k] !== undefined ? docPick[k] : (old?.round.docs?.[k] ?? null);
  const docRow = (k, t) => `<div class="row"><label>${docNow(k) ? `${t} ersetzen: ${esc(docNow(k).name)}` : `${t} hochladen (PDF)`}<input type="file" accept="application/pdf" data-change="docUp" data-k="${k}"></label>${docNow(k) ? `<button class="del" data-act="docDel" data-k="${k}">${t} entfernen</button>` : ''}</div>`;
  let theme = dup ? null : old?.round.theme || null, recolor = false; // Farben aus dem Logo, recolor = geändert
  const hasLogo = () => logo || (logo === undefined && S.logo);
  // Logo aus einer älteren Version: Farben nachträglich bestimmen
  if (edit && S.logo && old.round.theme === undefined) {
    try { theme = (await readLogo(new File([await (await fetch('api.php?p=logo/' + S.logo)).blob()], 'logo.png', { type: 'image/png' }))).theme; recolor = !!theme; } catch { /* dann eben Standardfarben */ }
    if (pg !== page) return;
  }
  const ask = `mailto:${me.adminMail}?subject=${encodeURIComponent('Foremat: Golfplatz fehlt')}&body=${encodeURIComponent('Hallo,\n\nbitte legt diesen Golfplatz an:\n\nName:\nLand:\n\nScorekarte und Vorgabentabelle hänge ich an, falls vorhanden.\n\nViele Grüße')}`;
  // Spielformen nach Kategorie; eigene Spielformen des Admins rechnen nach einer festen (base)
  const L = me.formatList, CATS = me.formatCats;
  const entryOf = d => L.find(e => e.key === d.choice) || { key: d.choice, base: d.format, name: d.formatName || F[d.format].name, info: d.formatInfo || F[d.format].info, cat: F[d.format].kind === 'single' ? 'single' : 'team', off: true, custom: true };
  const shown = d => L.filter(e => !e.off || e.key === d.choice);
  const apply = (d, e) => {
    const f = F[e.base], sc = e.scoring || f.scoring;
    Object.assign(d, { choice: e.key, format: e.base, formatName: undefined, formatInfo: undefined, scoring: Array.isArray(sc) ? sc[0] : 'stableford', teamSize: f.sizes ? e.teamSize || +Object.keys(f.sizes)[0] : null });
    d.allowance = !id ? 100 : e.custom ? e.allowance : f.sizes ? f.sizes[d.teamSize] : f.allowance; // neues Turnier: immer 100 %, Änderung von Hand möglich
    d.counts = kind(d) === 'single';
  };
  const kind = d => d.scoring === 'match' || F[d.format].lochspiel ? 'match' : d.scoring === 'holes' ? 'aggregate' : F[d.format].kind, canCount = d => ['single', 'pair', 'oneball'].includes(kind(d));
  const have = COUNTRIES.filter(k => list.some(c => c.country === k));

  function dayFields(d, i) {
    // Tagesnummer und Gesamtzahl der Tage: im Bearbeiten-Modus enthält S.days nur den einen Tag
    const base = add && old ? old.days.length : 0, total = edit && old ? old.days.length : base + S.days.length, no = edit && old ? old.nr : base + i + 1;
    const c = courseOf(d), f = F[d.format], e = entryOf(d), sc = e.scoring || f.scoring, here = list.filter(c => c.country === d.country);
    return `<div class="${fresh && S.days.length > 1 ? 'card' : ''}">${fresh && S.days.length > 1 ? `<div class="row between"><h2 style="margin:0">Tag ${i + 1}</h2>${i ? `<button class="del" data-act="dropDay" data-i="${i}">Tag entfernen</button>` : ''}</div>` : `<h2>${edit && multi() ? `Tag ${old.nr}` : add ? `Tag ${old.days.length + 1}` : 'Platz und Spielform'}</h2>`}
    <div class="grid"><label>Datum<input type="date" data-b="days.${i}.date" value="${esc(d.date)}"></label>
    <label>Land<select data-change="country" data-i="${i}">${have.length ? `<optgroup label="Mit Golfplätzen">${have.map(k => opt(k, country(k), d.country)).join('')}</optgroup>` : ''}<optgroup label="Weitere Länder">${COUNTRIES.filter(k => !have.includes(k)).map(k => opt(k, country(k), d.country)).join('')}</optgroup></select></label>
    <label>Golfplatz<select data-change="course" data-i="${i}"${here.length ? '' : ' disabled'}>${(() => { const regs = byRegion(here); return regs.length === 1 && !regs[0][0] ? here.map(c => opt(c.id, c.name, d.course)).join('') : regs.map(([r, cs]) => `<optgroup label="${esc(r || 'Ohne Region')}">${cs.map(c => opt(c.id, c.name, d.course)).join('')}</optgroup>`).join(''); })() || '<option>Noch kein Platz</option>'}</select></label>
    ${c?.holes.length === 18 ? `<label>Löcher<select data-change="holes" data-i="${i}">${opt('all', '1 bis 18', d.holes)}${opt('front', '1 bis 9', d.holes)}${opt('back', '10 bis 18', d.holes)}</select></label>` : ''}
    ${(e.base || e.key) === 'combo' && c?.holes.length === 18 ? `<label>Reihenfolge<select data-change="combo" data-i="${i}">${opt('bbFirst', 'Best Ball zuerst (Loch 1 bis 9), dann Scramble', d.combo || 'bbFirst')}${opt('scrFirst', 'Scramble zuerst (Loch 1 bis 9), dann Best Ball', d.combo || 'bbFirst')}</select></label>` : ''}
    <label>Kategorie<select data-change="cat" data-i="${i}">${Object.entries(CATS).filter(([k]) => shown(d).some(x => x.cat === k)).map(([k, t]) => opt(k, t, e.cat)).join('')}</select></label>
    <label>Spielform<select data-change="format" data-i="${i}">${shown(d).filter(x => x.cat === e.cat).map(x => opt(x.key, x.name, d.choice)).join('')}</select></label>
    ${f.sizes && !e.teamSize && Object.keys(f.sizes).length > 1 ? `<label>Teamgröße<select data-change="size" data-i="${i}">${Object.keys(f.sizes).map(k => opt(k, `${k}er-Team${+k >= 3 ? ' (Flight)' : ''}`, d.teamSize)).join('')}</select></label>` : ''}
    ${Array.isArray(sc) && sc.length > 1 ? `<label>Zählweise<select data-change="scoring" data-i="${i}">${sc.filter(k => k !== 'holes' || !sc.includes('match') || d.scoring === 'holes').map(k => opt(k, { mixed: 'Brutto Schläge, Netto Stableford', stableford: 'Stableford-Punkte', stroke: 'Zählspiel (Schläge)', match: 'Lochspiel', holes: d.teamSize >= 3 ? 'Lochspiel: Flight gegen Flight' : 'Lochspiel: 2 gegen 2' }[k], d.scoring)).join('')}</select></label>` : ''}
    ${f.gross ? '' : `<label>Vorgabenanteil in %<input type="number" min="0" max="100" data-b="days.${i}.allowance" value="${esc(d.allowance)}"></label>${edit && old?.days?.length > 1 ? `<label class="check"><input type="checkbox" data-change="allDays"${allDays ? ' checked' : ''}><span>Vorgabenanteil für alle Tage übernehmen (beendete Tage bleiben unverändert)</span></label>` : ''}`}
    <label>Startzeit (erster Flight)<input type="time" data-b="days.${i}.time" value="${esc(d.time)}"></label>
    <label>Tee Times<select data-b="days.${i}.gap">${[6, 7, 8, 9, 10, 11, 12, 15, 20].map(n => opt(n, `alle ${n} Minuten ein Flight`, d.gap)).join('')}${opt(0, 'alle Flights gleichzeitig', d.gap)}</select></label>
    ${c?.holes.length === 18 && d.holes === 'all' ? `<label>Start ab<select data-b="days.${i}.startTee">${opt(1, 'Tee 1', d.startTee)}${opt(10, 'Tee 10', d.startTee)}</select></label>` : ''}</div>
    <p class="mute" style="margin-top:12px">${esc(e.info)}${f.kind === 'oneball' ? ' Die Teamvorgabe entsteht automatisch aus den Einzelvorgaben. 100 % ist der empfohlene WHS-Wert.' : ''}${+d.teamSize === 4 ? ' Fehlt jemand, geht es auch zu dritt.' : ''}${d.scoring === 'holes' ? (d.teamSize >= 3 ? ' Lochspiel: Jeder Flight ist ein Team und spielt gegen die anderen Flights, bei mehr als zwei Flights jeder gegen jeden.' : ' Lochspiel: Im Flight spielen zwei 2er-Teams gegeneinander.') + ' Angezeigt werden 1UP, 2UP oder AS; ist der Rückstand nicht mehr aufzuholen, ist die Partie beendet (zum Beispiel 3&1).' : ''}</p>
    ${!multi() ? '' : canCount(d) ? `<label class="check"><input type="checkbox" data-change="counts" data-i="${i}"${d.counts ? ' checked' : ''}><span>Zählt zur Gesamtwertung${kind(d) === 'single' ? '' : ' (jeder Spieler bekommt das Ergebnis seines Teams)'}</span></label>${d.counts ? (no < total ? `<label class="check"><input type="checkbox" data-change="strike" data-i="${i}"${d.strike ? ' checked' : ''}><span>Streicher: das schlechteste Ergebnis dieses Tages darf in der Gesamtwertung gestrichen werden (pro Spieler nur einer)</span></label>` : '<p class="mute">Der letzte Tag zählt immer voll und kann nicht gestrichen werden.</p>') : ''}` : '<p class="mute">Diese Spielform zählt nur für die Tageswertung.</p>'}</div>`;
  }
  function show() {
    const has = (...k) => S.days.some(d => k.includes(d.format)) || old?.days.some(d => k.includes(d.formatBase)), net = has('both', 'stableford'), gross = has('both', 'brutto');
    const joint = (key, title) => `<label>${title}: Damen und Herren<select data-change="joint" data-k="${key}">${opt('', 'getrennt werten', S[key] ? '1' : '')}${opt('1', 'gemeinsam werten (Gesamt)', S[key] ? '1' : '')}</select></label>`;
    draw(`<h1>${add ? 'Turniertag hinzufügen' : edit ? 'Turnier bearbeiten' : dup ? 'Turnier kopieren' : 'Turnier oder eigene Runde/Einzelmatch anlegen'}</h1>
    ${edit && old.state !== 'draft' ? '<div class="note">Dieser Tag hat schon begonnen. Beim Wechsel zu oder von einer Teamform mit einem Ball (Scramble, Foursome, Greensome) gehen eingetragene Scores nicht mit.</div>' : ''}
    ${edit && old?.invite ? `<h2>Einladung</h2>${inviteBlock(old)}` : ''}
    ${add ? `<p>${esc(S.name)}: Kader, Einladung und Logo gelten auch für den neuen Tag.</p>` : `<div class="grid"><label>Einzelmatch<select data-change="einzel">${opt(0, 'Nein', S.einzel ? 1 : 0)}${opt(1, 'Ja', S.einzel ? 1 : 0)}</select></label><label>${S.einzel ? 'Name des Einzelmatches' : 'Name des Turniers'}<input data-b="name" placeholder="${S.einzel ? 'z. B. Einzel mit Peter' : 'z. B. Mallorca 2027'}" maxlength="100" value="${esc(S.name)}"></label><label>Turniercode<input data-b="loginCode" placeholder="z. B. GFRM2027" maxlength="20" autocapitalize="characters" value="${esc(S.loginCode || '')}"><small class="mute">Spieler melden sich mit ihrer E-Mail-Adresse und diesem Code an. Leer lassen = automatisch erzeugt.</small></label>
    ${fresh ? `<label>Anzahl Turniertage<select data-change="count">${Array.from({ length: 14 }, (_, i) => opt(i + 1, i ? `${i + 1} Tage` : '1 Tag', S.days.length)).join('')}</select></label>` : ''}</div>
    ${fresh && S.days.length > 1 ? '<p style="margin-top:12px">Jeder Tag bekommt eine eigene Tageswertung. Dazu gibt es eine Gesamtwertung über alle Tage. Platz und Spielform kannst du für jeden Tag einzeln wählen.</p>' : ''}
    ${asHost ? `<h2>Organisator</h2><p>Du stehst automatisch an erster Stelle im Kader.</p><label class="check"><input type="checkbox" data-change="plays"${S.plays ? ' checked' : ''}><span><strong>Ich spiele mit</strong></span></label>${S.plays ? `<div class="grid"><label>Dein aktueller HCPI<input data-b="hi" placeholder="z. B. 18,4" autocomplete="off" value="${esc(S.hi)}"></label><label>Deine Wertung<select data-b="gender">${opt('', 'Bitte wählen', S.gender || '')}${opt('M', 'Herren', S.gender)}${opt('W', 'Damen', S.gender)}</select></label></div>` : '<p class="mute">Du bleibst im Kader, wirst aber keinem Flight zugeteilt.</p>'}` : ''}
    ${S.einzel ? '' : `
    <h2>Logo</h2><div class="card sand"><p>Dein Logo erscheint auf der Einladung, bei der Scoreeingabe und in der Live-Rangliste. Foremat passt die Farben deines Turniers automatisch an das Logo an. Nimm nur Bilder, die du verwenden darfst.${me.role === 'org' ? ` Dein Profilbild ${me.photo ? 'änderst' : 'ergänzt'} du im <a href="#/konto">Konto</a>.` : ''}</p>${logo ? `<img class="tlogo" src="${logo}" alt="Vorschau des Logos">` : logo === undefined ? logoImg(S.logo) : ''}
    <div class="row"><label>${logo || (logo === undefined && S.logo) ? 'Anderes Logo wählen' : 'Logo wählen (freiwillig)'}<input type="file" accept="image/*" data-change="logo"></label>${logo || (logo === undefined && S.logo) ? '<button class="del" data-act="noLogo">Logo entfernen</button>' : ''}</div>
    ${hasLogo() ? `<div class="row" style="align-items:flex-end">${theme ? `<label>Hauptfarbe<input type="color" data-change="color" data-k="main" value="${esc(theme.main)}"></label><label>Helle Flächen<input type="color" data-change="color" data-k="soft" value="${esc(theme.soft)}"></label>` : ''}<button class="sec" data-act="${theme ? 'plain' : 'colorful'}">${theme ? 'Standardfarben verwenden' : 'Eigene Farben wählen'}</button></div>
    ${theme ? `<div class="themebox" style="--navy:${Theme.readable(theme.main)};--sand:${Theme.tint(theme.soft, .89)}"><b>${esc(S.name || 'Dein Turnier')}</b><span>So sehen die Farben aus</span></div>` : ''}` : ''}</div>
    <h2>Beschreibung und Dokumente</h2><div class="card sand"><p>Die Beschreibung und die Dokumente sehen die Teilnehmer in der Live-Ansicht ihres Turniers. Jedes Dokument öffnet sich in einem neuen Tab. Nur PDF, höchstens 4 MB.</p>
    <label>Turnierbeschreibung<textarea data-b="description" rows="4" maxlength="3000" placeholder="z. B. Start ab 9 Uhr, Greenfee inklusive, Anmeldung bis …">${esc(S.description || '')}</textarea></label>
    <h2>Startgeld per PayPal (optional)</h2><div class="card sand"><p>Die Teilnehmer bekommen den Link in ihrer Einladung. Du gibst den Zahlungseingang im Kader selbst frei. Lässt du beides leer, gibt es kein Startgeld.</p>
    <div class="grid"><label>PayPal-Link<input data-b="payLink" inputmode="url" placeholder="https://paypal.me/Name" value="${esc(S.payLink || '')}"></label><label>Betrag<input data-b="payAmount" placeholder="z. B. 30 €" value="${esc(S.payAmount || '')}"></label></div></div>
    ${docRow('ausschreibung', 'Ausschreibung')}${docRow('regeln', 'Regeln')}</div>
    `}
    ${S.days.map(dayFields).join('')}
    <h2>Wertung</h2><div class="grid">${gross ? joint('grossJoint', 'Brutto') : ''}${net ? joint('netJoint', 'Netto') : ''}<label>Bei Gleichstand<select data-b="tiebreak">${opt('hard', 'Stechen: schwerste Löcher (9, 6, 3, 1)', S.tiebreak)}${opt('last', 'Stechen: letzte Löcher (9, 6, 3, 1)', S.tiebreak)}${opt('', 'kein Stechen, Platz wird geteilt', S.tiebreak)}</select></label></div>${net ? `<label class="check" style="margin-top:12px"><input type="checkbox" data-change="net"${S.netClasses ? ' checked' : ''}><span>In <strong>Nettoklassen</strong> aufteilen. Foremat teilt die Spieler nach ihrem gemeldeten HCPI ein${S.netJoint ? ', Damen und Herren gemeinsam' : ', für Damen und Herren jeweils einzeln'}. Das gilt nur für die Auswertung${multi() ? ', für jeden Tag und die Gesamtwertung gleich' : ''}.</span></label>${S.netClasses ? netBox() : ''}` : ''}${net && gross ? `<label class="check"><input type="checkbox" data-change="noDouble"${S.noDouble ? ' checked' : ''}><span><strong>Brutto vor Netto:</strong> Wer Brutto gewinnt, bekommt keinen Nettopreis. In der Siegerübersicht rückt der Nächste nach.</span></label>` : ''}${cupBox()}`}
    <p style="margin-top:12px">${me.role === 'admin' ? 'Ein Golfplatz fehlt? <a href="#/platz/neu">Golfplatz anlegen</a>' : `Ein Golfplatz fehlt? Neue Plätze legt der Admin an. Schreib eine E-Mail an <a href="${esc(ask)}">${esc(me.adminMail)}</a>, am besten mit Scorekarte und Vorgabentabelle.`}</p>
    <div class="row" style="margin-top:28px"><button data-act="save" data-wait>${add ? 'Tag hinzufügen' : edit ? 'Änderungen speichern' : 'Turnier anlegen'}</button><a class="btn sec" href="#/${id ? 'turnier/' + id : 'turniere'}">Abbrechen</a></div>`);
  }
  // Nettoklassen: Anzahl und wahlweise feste HCPI-Grenzen
  const netBox = () => `<div class="card sand"><div class="grid small"><label>Anzahl der Klassen<select data-change="netCount">${opt(1, 'nur Netto A', S.netCount)}${opt(2, 'Netto A und B', S.netCount)}${opt(3, 'Netto A, B und C', S.netCount)}</select></label>
    ${S.netCount > 1 ? `<label>Einteilung<select data-change="netMode">${opt('', 'automatisch, gleich große Gruppen', S.netLimits ? '1' : '')}${opt('1', 'feste HCPI-Grenzen', S.netLimits ? '1' : '')}</select></label>` : ''}
    ${S.netLimits ? S.netLimits.map((v, i) => `<label>Netto ${'AB'[i]} bis HCPI<input data-change="netLimit" data-i="${i}" placeholder="${['z. B. 12,0', 'z. B. 24,0'][i]}" value="${esc(v)}" autocomplete="off"></label>`).join('') : ''}</div>
    <p class="mute" style="margin-top:8px">${S.netCount === 1 ? 'Alle Spieler spielen in einer Nettoklasse, sinnvoll bei wenigen Teilnehmern.' : S.netLimits ? `Wer genau auf der Grenze liegt, gehört zur besseren Klasse. Beispiel: Netto A bis 12,0, dann spielt HCPI 12,0 in A und 12,1 in B.${S.netJoint ? '' : ' Die Grenzen gelten für Damen und Herren.'}` : `Foremat bildet ${S.netCount === 2 ? 'zwei' : 'drei'} etwa gleich große Gruppen. Spieler mit gleichem HCPI kommen immer in dieselbe Klasse.`}</p></div>`;
  // Teamwertung: alle Teilnehmer in 2 oder 3 Teams, benannt nach ihrer Farbe
  const TEAMCOL = [['blau', 'Blau'], ['rot', 'Rot'], ['gruen', 'Grün'], ['gelb', 'Gelb'], ['orange', 'Orange'], ['lila', 'Lila'], ['schwarz', 'Schwarz'], ['weiss', 'Weiß'], ['tuerkis', 'Türkis'], ['pink', 'Pink']];
  // Flight gegen Flight: nur sinnvoll, wenn mindestens ein Tag eine Team- oder Zweierform ohne Lochspiel hat
  const flightOk = () => S.days.some(d => entryOf(d).cat === 'team' && !['match', 'fun', 'skins'].includes(F[d.format].kind) && d.scoring !== 'match' && !F[d.format].lochspiel && !(d.scoring === 'holes' && d.teamSize >= 3));
  const cupBox = () => `<h3 style="margin-top:20px">Teamwertung</h3><div class="grid small"><label>Teams<select data-change="teamCup">${opt(0, 'keine Teamwertung', S.flightCup ? 'f' : S.teamCup)}${opt(2, '2 Teams aus allen Teilnehmern', S.flightCup ? 'f' : S.teamCup)}${opt(3, '3 Teams aus allen Teilnehmern', S.flightCup ? 'f' : S.teamCup)}${flightOk() || S.flightCup ? opt('f', 'Flight gegen Flight: jeder Flight ist ein Team', S.flightCup ? 'f' : S.teamCup) : ''}</select></label>
    ${S.flightCup ? `<label>Ergebnis eines Flights<select data-change="teamScore">${opt('avg', 'Durchschnitt (Standard)', S.teamScore)}${opt('sum', 'Summe aller Ergebnisse', S.teamScore)}${opt('drop', 'Summe ohne schlechtestes Ergebnis', S.teamScore)}</select></label>` : ''}
    ${S.teamCup ? `<label>Ergebnis eines Teams<select data-change="teamScore">${opt('avg', 'Durchschnitt (Standard)', S.teamScore)}${opt('sum', 'Summe aller Ergebnisse', S.teamScore)}${opt('drop', 'Summe ohne schlechtestes Ergebnis', S.teamScore)}</select></label>
    ${Array.from({ length: S.teamCup }, (_, i) => `<label>${i + 1}. Team<select data-change="teamColor" data-i="${i}">${TEAMCOL.map(([k, n]) => opt(k, 'Team ' + n, S.teamColors[i])).join('')}</select></label>`).join('')}` : ''}</div>
    ${S.teamCup ? `<p style="margin-top:8px">${S.teamColors.slice(0, S.teamCup).map((c, i) => cupTag(i, S.teamColors.map(k => ({ color: k, name: 'Team ' + TEAMCOL.find(x => x[0] === k)[1] })))).join(' ')}</p>` : ''}
    ${S.flightCup ? `<p class="mute" style="margin-top:8px">Jeder Flight bildet ein Team, alle Flights spielen gegeneinander. Gewertet wird das Ergebnis jedes Teams bzw. Spielers im Flight, netto (bei Bruttoformen brutto), im Zählspiel zu Par, sonst Stableford-Punkte. Bei 2er-Teams zählen beide Teams des Flights. ${S.teamScore === 'avg' ? 'Der Durchschnitt ist fair, auch wenn Flights unterschiedlich groß sind.' : S.teamScore === 'drop' ? 'Je Flight fällt das schlechteste Ergebnis automatisch weg.' : 'Bei ungleich großen Flights hat der größere Flight einen Vorteil.'}${multi() ? ' Die Flights des ersten Tags bilden die Teams; über mehrere Tage werden die Tageswerte addiert.' : ''}${S.days.some(d => F[d.format].kind === 'match' || d.scoring === 'match') ? ' An Tagen mit Lochspiel gibt es keine Flightwertung.' : ''}</p>` : ''}
    ${S.teamCup && S.days.some(d => ['match', 'aggregate'].includes(F[d.format].kind) || d.scoring === 'match') ? `<p class="note" style="margin-top:8px"><strong>Ryder Cup:</strong> An Tagen mit Lochspiel zählt jede Partie: Sieg 1 Punkt für das Team, geteilt je ½. Teile die Flights so ein, dass in jeder Partie ${S.teamCup === 2 ? 'ein Team gegen das andere' : 'zwei verschiedene Teams gegeneinander'} spielt${S.days.some(d => F[d.format].kind !== 'match' && d.scoring === 'match' || F[d.format].kind === 'aggregate') ? ' (bei Vierball: 2 Spieler eines Teams gegen 2 des anderen)' : ''}. Die Farben der Teams siehst du in der Flight-Einteilung.</p>` : ''}
    ${S.teamCup ? `<p class="mute" style="margin-top:8px">Foremat verteilt die Spieler nach HCPI hin und zurück: die ${S.teamCup} besten an Team 1${S.teamCup === 3 ? ', 2 und 3' : ' und 2'}, die nächsten in umgekehrter Reihenfolge und so weiter. So werden die Teams gleich stark. Gewertet wird das Nettoergebnis jedes Spielers${multi() ? ', in der Gesamtwertung über alle Tage' : ''}. ${S.teamScore === 'avg' ? 'Der Durchschnitt ist fair, auch wenn ein Team einen Spieler mehr hat.' : S.teamScore === 'drop' ? 'Je Team fällt das schlechteste Ergebnis automatisch weg.' : 'Bei ungleich großen Teams hat das größere Team einen Vorteil.'}</p>` : ''}`;
  const netLimits = () => {
    if (!S.netClasses || !S.netLimits) return null;
    const v = S.netLimits.map(num);
    if (v.some(x => x === null || Number.isNaN(x))) throw new Error('Bitte trag die HCPI-Grenzen der Nettoklassen ein.');
    return v;
  };
  const on = fn => el => { const d = S.days[el.dataset.i]; fn(d, el.value, el); show(); };
  Object.assign(acts, {
    docUp: async el => { const f = el.files[0]; if (!f) return; if (f.size > 4 * 1024 * 1024 || !/\.pdf$/i.test(f.name)) return toast('Bitte eine PDF-Datei mit höchstens 4 MB wählen.'); const pdf = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(f); }); if (pg !== page) return; docPick[el.dataset.k] = { name: f.name, pdf }; show(); },
    docDel: el => { docPick[el.dataset.k] = null; show(); },
    copy: b => copy(b.dataset.t), // Einladungslink und -text (Spielpartner einladen)
    copyWa: waCopy, waSave, waReset, waPreview,
    logo: async el => { try { if (el.files[0]) { const l = await readLogo(el.files[0]); if (pg !== page) return; logo = l.data; theme = l.theme; recolor = true; show(); } } catch (e) { toast(e.message); } },
    noLogo: () => { logo = null; show(); },
    color: el => { theme = { ...theme, [el.dataset.k]: el.value }; recolor = true; show(); },
    plain: () => { theme = null; recolor = true; show(); },
    colorful: () => { theme = { main: '#00375d', soft: '#eae1c8' }; recolor = true; show(); },
    plays: el => { S.plays = el.checked; show(); },
    net: el => { S.netClasses = el.checked; show(); },
    teamCup: el => { S.flightCup = el.value === 'f'; S.teamCup = S.flightCup ? 0 : +el.value; show(); },
    einzel: el => { S.einzel = el.value === '1'; if (S.einzel) { const e = L.find(x => x.key === 'both'); S.days.forEach(d => apply(d, e)); } show(); },
    teamScore: el => { S.teamScore = el.value; show(); },
    teamColor: el => { const i = +el.dataset.i, j = S.teamColors.indexOf(el.value); if (j >= 0 && j !== i) S.teamColors[j] = S.teamColors[i]; S.teamColors[i] = el.value; show(); }, // schon vergebene Farbe: die beiden Teams tauschen
    netCount: el => { S.netCount = +el.value; if (S.netLimits) S.netLimits = S.netLimits.concat(['', '']).slice(0, S.netCount - 1); if (S.netCount === 1) S.netLimits = null; show(); },
    netMode: el => { S.netLimits = el.value ? Array(S.netCount - 1).fill('') : null; show(); },
    netLimit: el => { S.netLimits[el.dataset.i] = el.value; },
    noDouble: el => { S.noDouble = el.checked; },
    allDays: el => { allDays = el.checked; },
    joint: el => { S[el.dataset.k] = !!el.value; show(); },
    count: el => { const n = +el.value; while (S.days.length < n) { const last = S.days.at(-1); S.days.push({ ...last, date: plus(last.date) }); } S.days.length = n; show(); },
    dropDay: b => { S.days.splice(b.dataset.i, 1); show(); },
    counts: on((d, _, el) => { d.counts = el.checked; }),
    strike: on((d, _, el) => { d.strike = el.checked; }),
    country: on((d, v) => { d.country = v; d.course = list.find(c => c.country === v)?.id || ''; }),
    course: on((d, v) => { d.course = v; }),
    holes: on((d, v) => { d.holes = v; }),
    combo: on((d, v) => { d.combo = v; }),
    format: on((d, v) => { const e = L.find(x => x.key === v); if (e) { apply(d, e); if (S.einzel && e.base !== 'both') S.einzel = false; } }),
    cat: on((d, v) => { const e = L.find(x => x.cat === v && !x.off); if (e) apply(d, e); }),
    size: on((d, v) => { d.teamSize = +v; d.allowance = !id ? 100 : F[d.format].sizes[v]; }),
    scoring: on((d, v) => { const f = F[d.format]; d.scoring = v; if (f.matchAllowance && id) d.allowance = v === 'match' ? f.matchAllowance : f.allowance; }),
    save: async () => {
      const name = S.name.trim() || courseOf(S.days[0])?.name || '';
      const days = S.days.map((d, i) => {
        const c = courseOf(d);
        if (!c) throw new Error(`Bitte einen Golfplatz wählen${S.days.length > 1 ? ` (Tag ${i + 1})` : ''}.`);
        return { date: d.date, course: d.course, format: d.choice || d.format, scoring: d.scoring, teamSize: d.teamSize, allowance: num(d.allowance), holes: c.holes.length === 18 ? d.holes : 'all', combo: d.combo || 'bbFirst', counts: !!d.counts, strike: !!d.strike, time: d.time, gap: +d.gap, startTee: +d.startTee };
      });
      const grossAll = S.days.every(x => { const e = L.find(y => y.key === (x.choice || x.format)); return !!e && !!F[e.base || e.key]?.gross; }); // reine Zählspiele brauchen keinen HCPI
      if (asHost && S.plays && !grossAll && (num(S.hi) === null || !S.gender)) throw new Error('Bitte gib deinen HCPI und deine Wertung ein.');
      const rid = (await (fresh ? post('rounds', { ...(asHost ? { me: S.plays ? { hi: num(S.hi), gender: S.gender } : { plays: false } } : {}), name, description: S.description ?? '', pay: payBody(S), loginCode: S.loginCode || undefined, netClasses: S.netClasses, netJoint: S.netJoint, netCount: S.netCount, netLimits: netLimits(), teamCup: S.teamCup, flightCup: S.flightCup, einzel: !!S.einzel, teamScore: S.teamScore, teamColors: S.teamColors.slice(0, S.teamCup), grossJoint: S.grossJoint, noDouble: S.noDouble, tiebreak: S.tiebreak, days }) : add ? post(`rounds/${id}/day`, days[0]) : api('rounds/' + id, { method: 'PUT', body: { name, description: S.description ?? '', pay: payBody(S), loginCode: S.loginCode || undefined, netClasses: S.netClasses, netJoint: S.netJoint, netCount: S.netCount, netLimits: netLimits(), teamCup: S.teamCup, flightCup: S.flightCup, einzel: !!S.einzel, teamScore: S.teamScore, teamColors: S.teamColors.slice(0, S.teamCup), grossJoint: S.grossJoint, noDouble: S.noDouble, tiebreak: S.tiebreak, ...days[0], allDays: !!(edit && allDays) } }))).id;
      if (dup && old.squad) for (const p of old.squad.filter(p => !p.host)) await post(`rounds/${rid}/squad`, { first: p.first, last: p.last, hi: p.pending ? '' : p.hi, gender: p.gender || 'M', email: p.email || undefined }).catch(e => toast(`${p.first} ${p.last}: ${e.message}`));
      for (const k of Object.keys(docPick)) await post(`rounds/${rid}/doc`, { kind: k, name: docPick[k]?.name, pdf: docPick[k]?.pdf ?? null }).catch(e => toast(`Dokument nicht gespeichert: ${e.message}`));
      if (logo !== undefined ? logo || S.logo : recolor && S.logo) await post(`rounds/${rid}/logo`, { ...(logo === undefined ? {} : { png: logo && logo.split(',')[1], icon: logo ? await makeIcon(logo, theme?.main).catch(() => null) : null }), theme }).catch(e => toast(`Das Turnier ist gespeichert, aber das Logo nicht: ${e.message}`));
      location.hash = '#/turnier/' + rid;
    },
  });
  show();
}

// ---------- Verwalten ----------
async function roundView(pg, id) {
  let d = await api('rounds/' + id), flights = [], dirty = false, edit = null, swapPick = null, teamsOpen = false, inviting = null;
  if (pg !== page) return;
  remember(id, d.round.name); // für HOME und das Foremat-Logo
  const fmt = () => me.formats[d.round.format], teams = () => fmt().team && !(d.round.teamSize >= 3);
  const person = pid => d.squad.find(p => p.id === pid);
  const pTags = p => [classTag(d.round.netClasses && d.groups?.map[p.id]), cupTag(d.cup?.map[p.id], d.cup?.names)].filter(Boolean).join(' ');
  const teeFor = p => { const ts = d.round.course.tees; return (ts.find(t => t.gender === p.gender && t.name.toLowerCase() === (p.gender === 'W' ? 'rot' : 'gelb')) || ts.find(t => t.gender === p.gender) || ts.find(t => !t.gender) || ts[0]).id; };
  const reset = () => { flights = d.round.flights.map(f => ({ id: f.id, time: f.time, start: f.start, ...(f.give ? { give: f.give.map(g => [...g]) } : {}), players: f.players.map(p => ({ id: p.id, tee: p.tee, team: p.team, ...(p.pair ? { pair: p.pair } : {}) })) })); dirty = false; };
  const free = () => d.squad.filter(p => !(p.host && d.hostOut) && !flights.some(f => f.players.some(x => x.id === p.id)));
  // Verteilt die Spieler auf die freien Plätze (slots: freie Plätze je Flight) so, dass sich möglichst wenige schon an anderen Tagen im selben Flight trafen.
  // Ohne andere Tage bleibt die bisherige Reihenfolge. Ergebnis: neue Spieler je Flight und die Zahl der Paarungen, die sich wiederholen.
  const mix = (rest, slots) => {
    const met = new Map(), key = (a, b) => a < b ? a + ' ' + b : b + ' ' + a, seen = (a, b) => met.get(key(a, b)) || 0;
    for (const f of d.met || []) for (const a of f) for (const b of f) if (a < b) met.set(key(a, b), seen(a, b) + 1);
    const fixed = flights.map(f => f.players.map(x => x.id)).concat(slots.slice(flights.length).map(() => []));
    // Wiederholungen in Flight i mit den neuen Spielern g: jedes Paar, an dem ein neuer Spieler beteiligt ist; mehrfache Treffen zählen stärker
    const cost = (g, i, f = x => x ** 2) => { const all = fixed[i].concat(g); let s = 0; all.forEach((a, x) => all.slice(x + 1).forEach(b => { if (x >= fixed[i].length || all.indexOf(b) >= fixed[i].length) s += f(seen(a, b)); })); return s; };
    const total = (gs, f) => gs.reduce((s, g, i) => s + cost(g, i, f), 0);
    const build = order => {
      const gs = slots.map(() => []);
      for (const p of order) {
        let best = -1, bc = Infinity;
        slots.forEach((n, i) => { if (gs[i].length >= n) return; const c = fixed[i].concat(gs[i]).reduce((s, b) => s + seen(p, b) ** 2, 0); if (c < bc) { bc = c; best = i; } });
        gs[best].push(p);
      }
      for (let better = true; better;) { // tauschen, solange es Wiederholungen spart
        better = false;
        for (let i = 0; i < gs.length; i++) for (let j = i + 1; j < gs.length; j++) for (let x = 0; x < gs[i].length; x++) for (let y = 0; y < gs[j].length; y++) {
          const a = gs[i][x], b = gs[j][y], gi = gs[i].map(v => v === a ? b : v), gj = gs[j].map(v => v === b ? a : v);
          if (cost(gi, i) + cost(gj, j) < cost(gs[i], i) + cost(gs[j], j)) { gs[i] = gi; gs[j] = gj; better = true; }
        }
      }
      return gs;
    };
    let groups = build(rest), score = total(groups);
    for (let k = 0; k < 30 && score > 0; k++) { // mehrere Anläufe in zufälliger Reihenfolge, der beste gewinnt
      const order = rest.slice().sort(() => Math.random() - .5), gs = build(order), s = total(gs);
      if (s < score) { groups = gs; score = s; }
    }
    return { groups, repeats: total(groups, x => x ? 1 : 0) };
  };
  const place = (pid, f) => f.players.push({ id: pid, tee: teeFor(person(pid)), team: d.round.teamSize >= 3 || f.players.length < 2 ? 1 : 2 });
  const move = (pid, label, cur) => `<select aria-label="${label}" data-change="move" data-p="${pid}">${opt('', cur < 0 ? 'Flight wählen' : 'nicht eingeteilt', '')}${flights.map((f, i) => f.players.length < 4 || i === cur ? opt(i, 'Flight ' + (i + 1), cur) : '').join('')}${opt('neu', 'neuer Flight', '')}</select>`;

  // Start eines Flights nach dem Plan des Tages, wie start_of() in lib/engine.php; eigene Angaben (f.time, f.start) gehen vor
  const both = () => d.holes === 18;
  const plan = i => { const r = d.round, m = r.time && (+r.time.slice(0, 2) * 60 + +r.time.slice(3) + i * (r.gap || 0)) % 1440; return { time: r.time ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` : '', tee: both() ? r.startTee || 1 : d.days[d.nr - 1].start.tee }; };
  const many = () => d.days.length > 1, dayName = () => many() ? `Tag ${d.nr}` : 'Turnier';
  const invite = () => inviteBlock(d);
  let askHost = false; // Organisator will doch mitspielen, sein HCPI fehlt noch
  const out = p => p.host && d.hostOut;
  const needHost = () => d.needHost || askHost ? `<form data-submit="golf" class="card sand"><h3>Spielst du mit?</h3><p>Als Organisator stehst du immer an erster Stelle im Kader. Zum Mitspielen braucht Foremat einmal deinen HCPI.</p><div class="grid small"><label>Dein aktueller HCPI<input name="hi" placeholder="z. B. 18,4" autocomplete="off" value="${hcp(me.profile?.hi)}" required></label><label>Deine Wertung<select name="gender" required>${opt('', 'Bitte wählen', me.profile?.gender || '')}${opt('M', 'Herren', me.profile?.gender)}${opt('W', 'Damen', me.profile?.gender)}</select></label></div><div class="row" style="margin-top:12px"><button>Ich spiele mit</button><button type="button" class="sec" data-act="hostOut">Ich spiele nicht mit</button></div></form>` : '';
  const hostOn = () => d.organizer?.admin ? !!d.organizer.plays : !d.hostOut; // Admin-Turnier: Kader-Eintrag des Admins vorhanden und nicht ausgeschaltet
  const adminHostForm = () => askHost && d.organizer?.admin ? `<form data-submit="hostAdmin" class="card sand"><h3>Spielst du mit?</h3><p>Dieses Turnier hat der Admin angelegt. Zum Mitspielen braucht Foremat einmal HCPI und Wertung.</p><div class="grid small"><label>HCPI<input name="hi" placeholder="z. B. 18,4" autocomplete="off" required></label><label>Wertung<select name="gender" required>${opt('', 'Bitte wählen', '')}${opt('M', 'Herren', '')}${opt('W', 'Damen', '')}</select></label></div><div class="row" style="margin-top:12px"><button>Ich spiele mit</button><button type="button" class="sec" data-act="hostCancel">Abbrechen</button></div></form>` : '';
  const hostCheck = () => !askHost && (d.organizer?.admin || d.squad[0]?.host) && (d.hostOut || d.organizer?.plays ? d.all !== 'done' : d.state === 'draft') ? `<label class="check"><input type="checkbox" data-change="hostPlays"${hostOn() ? ' checked' : ''}><span><strong>${me.role === 'org' && d.mine ? 'Ich spiele mit' : 'Organisator spielt mit'}</strong></span></label>` : '';
  // Organisator spielt mit: seine Benachrichtigungen schaltet er wie alle Spieler auf der Einladungsseite
  const hostPush = () => me.role === 'org' && d.mine && d.squad[0]?.host && !d.hostOut && d.all !== 'done' ? `<p style="margin:12px 0"><a class="btn sec" href="#/einladung/${esc(d.invite)}/push">Meine Benachrichtigungen</a></p>` : '';
  // Einladung je Kader-Eintrag. Vorlagen mit Platzhaltern (auf diesem Gerät gespeichert). Der Turniercode wird erst nach dem Versand angezeigt.
  const TPL_DEFAULT = {
    mail: 'Hallo {name},\n\ndu bist schon zum Turnier „{turnier}“ am {datum} in {ort} angelegt. {orga} hat dich eingetragen.\n\nAnmelden: {link}\n{login}\n\nSo geht es: Öffne den Link, gib deine E-Mail-Adresse und den Turniercode ein. Tipp: Leg dir die Seite danach auf den Homescreen deines Handys, dann öffnet sich das Turnier direkt.\n\nViele Grüße\n{orga}',
    wa: '⛳ Hallo {name}, du bist schon für „{turnier}“ am {datum} angelegt.\nAnmelden: {link}\n{login}\n\n*Tipp: Leg dir die Seite danach auf den Homescreen deines Handys, dann öffnet sich das Turnier direkt.*',
    konto: 'Hallo {name},\n\nbitte registriere dich auf {web} unter „Als Organisator registrieren“. Nutze dafür deine E-Mail-Adresse {email}. Danach nenne ich dich als Organisator im Turnier „{turnier}“.\n\nTipp: Leg dir foremat.de danach auf den Homescreen deines Handys.\n\nViele Grüße\n{orga}',
  };
  const tplText = kind => localStorage.getItem('foremat:tpl:' + kind) ?? TPL_DEFAULT[kind];
  const inviteText = (p, full, kind) => {
    const code = full ? d.round.loginCode : '••••••••';
    const login = (p.email ? `E-Mail-Adresse: ${p.email}\nTurniercode: ${code}` : `Deine E-Mail-Adresse fehlt noch. Schick sie mir, dann kannst du dich anmelden.\nTurniercode: ${code}`) + payNote(d.round.pay).replace('\n💶', '\n\n💶');
    const vars = { name: p.first || p.last || p.name, turnier: d.round.name, datum: (d.round.date || '').split('-').reverse().join('.'), ort: d.round.course.name, link: personalLink(d.invite, p.id), orga: me.role === 'org' ? (me.profile?.first || me.name) : 'Dein Organisator', login, email: p.email || '', web: baseUrl().replace(/\/$/, '') };
    return tplText(kind).replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
  };
  // Hundename hinter dem Namen: „Name (Bello spielt mit)“
  // 3-Schläger-Turnier: Organisator trägt die Schläger für Spieler ohne App ein (vor dem Start). Ab Start nur noch Anzeige.
  const clubsOn = () => !!me.formats[d.round.format]?.clubs;
  const clubsEditor = p => `<details class="clubedit"><summary>Schläger (${p.clubs.length}/3)</summary><div class="chips">${Object.entries(CLUB_NAMES).map(([k, t]) => `<label class="chip"><input type="checkbox" data-change="clubs" data-p="${p.id}" value="${k}"${p.clubs.includes(k) ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div></details>`;
  const dogTag = p => p.hund ?` <span class="mute">(🐕 ${p.dog ? esc(p.dog) + ' ' : ''}spielt mit)</span>` : '';
  // Kassen-Link: nur bei Turnieren mit Startgeld. Der Kassenwart braucht kein Konto, nur den Link.
  const kasseBlock = () => {
    if (!d.kasse) return '<div class="card"><h3>Kassen-Link</h3><p>Gib deinem Kassenwart einen Link, mit dem er ohne Anmeldung die Zahlungen markieren kann.</p><button class="sec" data-act="kasseOn" data-wait>Kassen-Link erstellen</button></div>';
    const url = `${baseUrl()}#/kasse/${d.kasse}`;
    return `<div class="card sand"><h3>Kassen-Link</h3><p>Der Kassenwart öffnet diesen Link und setzt dort die Haken „bezahlt“. Er sieht nur Namen und Zahlungsstand, keine Flights und keine Scores.</p><p style="word-break:break-all"><code>${esc(url)}</code></p><div class="row"><button class="sec" data-act="copy" data-t="${esc(url)}">Link kopieren</button><button class="sec" data-act="kasseOff" data-wait>Link widerrufen</button></div></div>`;
  };
  const invitePanel = () => {
    const p = inviting && person(inviting);
    if (!p) return '';
    const url = personalLink(d.invite, p.id);
    const block = (kind, title, label) => `<div class="card"><h4>${title}</h4><p style="white-space:pre-wrap">${esc(inviteText(p, !!p.invited, kind))}</p><button data-act="sendInvite" data-kind="${kind}" data-p="${p.id}">${label}</button></div>`;
    return `<div class="card sand" id="invitePanel"><div class="row between"><h3>${esc(p.name)} einladen</h3><button class="link" data-act="inviteClose">Schließen</button></div>
      ${d.round.loginCode ? '' : '<p><strong>Dieses Turnier hat noch keinen Turniercode.</strong> Vergib ihn unter „Bearbeiten“, dann können sich Spieler per E-Mail anmelden.</p>'}
      ${p.email ? '' : '<p><strong>Ohne E-Mail-Adresse</strong> funktioniert die Anmeldung per E-Mail nicht. Nutze WhatsApp und trag die Adresse nach.</p>'}
      <div class="flight"><div class="qr">${qrSvg(url)}</div><div><p class="url">${esc(url)}</p><button data-act="copy" data-t="${esc(url)}">Link kopieren</button></div></div>
      ${p.invited ? `<p>Turniercode: <strong class="big">${esc(d.round.loginCode)}</strong></p>` : '<p class="mute">Der Turniercode erscheint hier, sobald du die Nachricht verschickt hast.</p>'}
      ${p.email ? block('mail', 'E-Mail', 'Text kopieren') : ''}${block('wa', 'WhatsApp', 'Text kopieren')}<div class="card"><h4>Organisator ohne Konto</h4><p class="mute">Für Organisatoren 2 und 3 braucht die Person ein eigenes Foremat-Konto mit genau dieser E-Mail-Adresse.</p>${p.email ? `<p style="white-space:pre-wrap">${esc(inviteText(p, false, 'konto'))}</p><button data-act="copy" data-t="${esc(inviteText(p, false, 'konto'))}">Konto-Text kopieren</button>` : '<p><strong>Ohne E-Mail-Adresse</strong> kann kein Konto zugeordnet werden. Trag die Adresse zuerst ein.</p>'}</div>
      <details><summary>Vorlagen bearbeiten</summary><label>E-Mail-Vorlage<textarea id="tplMail" rows="10">${esc(tplText('mail'))}</textarea></label><label>WhatsApp-Vorlage<textarea id="tplWa" rows="5">${esc(tplText('wa'))}</textarea></label><label>Konto-Vorlage<textarea id="tplKonto" rows="6">${esc(tplText('konto'))}</textarea></label><p class="mute">Platzhalter: {name}, {turnier}, {datum}, {ort}, {link}, {orga}, {login}, {email}, {web}</p><div class="row"><button data-act="tplSave">Vorlagen speichern</button><button class="sec" data-act="tplReset">Standard</button></div></details></div>`;
  };
  const squad = () => `<div class="row between"><h2>Kader (${d.squad.length})</h2>${d.squad.length ? '<button class="sec" data-act="squadList">Kaderliste drucken</button>' : ''}</div>${d.organizer ? `<p class="mute" style="margin:0 0 8px">Hauptorganisator: <strong>${esc(d.organizer.name)}</strong></p>` : ''}${d.organizer?.admin ? adminHostForm() : needHost()}${hostCheck()}${hostPush()}${d.round.pay ? kasseBlock() : ''}${invitePanel()}${d.squad.length ? `<div class="scroll"><table><tr><th>Name</th><th class="n">HCPI</th><th></th>${d.round.netClasses ? '<th>Netto</th>' : ''}<th>Fahrt / Hund</th><th>E-Mail</th><th></th></tr>${d.squad.map(p => `<tr><td><strong>${d.round.pay && p.paid ? '💶 ' : ''}${tIcon(p)}${esc(byLast(p))}</strong>${dogTag(p)} ${pTags(p)}${d.round.pay && !out(p) ? `<br><label class="check"><input type="checkbox" data-change="paid" data-p="${p.id}"${p.paid ? ' checked' : ''}> Startgeld bezahlt</label>` : ''}${p.host ? '<br><small class="mute">Organisator' + (out(p) ? ', spielt nicht mit' : '') + '</small>' : ''}${p.pending || p.host ? '' : p.opened ? `<br><small class="mute">Einladung geöffnet ${new Date(p.opened * 1000).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</small>` : '<br><small class="mute">Einladung noch nicht geöffnet</small>'}${p.invited ? `<br><small class="mute">Einladung verschickt ${new Date(p.invited * 1000).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</small>` : ''}${[['2', 'coHost'], ['3', 'coHost3']].filter(([, k]) => d[k]?.id === p.id).map(([n, k]) => `<br><small><strong>${n}. Organisator</strong>${me.role === 'admin' && !d[k].account ? ' <span class="mute">(hat noch kein Foremat-Konto mit dieser E-Mail-Adresse)</span>' : ''}</small>`).join('')}</td><td class="n">${out(p) ? '–' : p.pending ? '<span class="mute">fehlt</span>' : hcp(p.hi)}</td><td>${out(p) ? '' : p.pending ? '<small class="mute">meldet sich per Link an</small>' : p.gender === 'W' ? 'Damen' : 'Herren'}</td>${d.round.netClasses ? `<td>${classTag(d.groups?.map[p.id]) || '–'}</td>` : ''}<td><select data-change="transport" data-p="${p.id}" aria-label="Fahrt für ${esc(p.name)}">${transportOpts(p.transport)}</select><br><label class="check"><input type="checkbox" data-change="hund" data-p="${p.id}"${p.hund ? ' checked' : ''}> 🐕 Hund</label>${p.hund ? `<br><input data-change="dog" data-p="${p.id}" maxlength="30" placeholder="Name des Hundes" aria-label="Name des Hundes für ${esc(p.name)}" value="${esc(p.dog || '')}">` : ''}${clubsOn() && d.state === 'draft' ? `<br>${clubsEditor(p)}` : p.clubs?.length ? `<br><small class="mute">🏌 ${p.clubs.map(k => esc(CLUB_NAMES[k] || k)).join(', ')}</small>` : ''}</td><td>${esc(p.email || '–')}</td><td class="n"><button class="link" data-act="invitePerson" data-p="${p.id}">Einladen</button>${out(p) ? '' : ` <button class="link" data-act="edit" data-p="${p.id}">Ändern</button>`}${p.host ? '' : ` <button class="link red" data-act="drop" data-p="${p.id}">Entfernen</button>`}${me.role !== 'admin' || p.host ? '' : [['2', 'coHost', 'coHost3'], ['3', 'coHost3', 'coHost']].map(([n, k, other]) => d[k]?.id === p.id ? `<br><button class="link" data-act="coHost" data-slot="${n}" data-p="">${n}. Organisator zurücknehmen</button>` : p.email && d[other]?.id !== p.id ? `<br><button class="link" data-act="coHost" data-slot="${n}" data-p="${p.id}">Als ${n}. Organisator benennen</button>` : '').join('')}</td></tr>`).join('')}</table></div>${d.round.netClasses && d.groups ? `<p class="mute" style="margin-top:8px">${Object.values(d.groups.labels).map(esc).join(', ')}</p>` : ''}` : '<p>Noch hat sich niemand angemeldet.</p>'}
    <details id="person"${edit ? ' open' : ''}><summary>${edit ? `${esc(edit.name)} ändern` : 'Spieler selbst eintragen'}</summary><form data-submit="person" class="card"><div class="grid small"><label>Nachname<input name="last" maxlength="40" autocomplete="off" value="${esc(edit?.last)}" required></label><label>Vorname<input name="first" maxlength="40" autocomplete="off" value="${esc(edit?.first)}" required></label><label>HCPI${edit?.host ? '' : ' (freiwillig)'}<input name="hi" placeholder="18,4" value="${edit?.pending ? '' : hcp(edit?.hi)}"${edit?.host ? ' required' : ''}></label><label>Wertung<select name="gender">${opt('M', 'Herren', edit?.pending ? '' : edit?.gender)}${opt('W', 'Damen', edit?.gender)}</select></label><label>E-Mail${edit?.host ? '' : ' (freiwillig)'}<input name="email" type="email" value="${esc(edit?.email)}"${edit?.host ? ' readonly' : ''}></label></div>${edit?.host ? '' : '<p class="mute" style="margin-top:8px">Nur Vor- und Nachname reichen. Meldet sich der Spieler später über den Einladungslink mit genau diesem Namen an, ergänzt er HCPI, Wertung und E-Mail in seinem Eintrag. Flight und Abschlag bleiben erhalten.</p>'}<div class="row" style="margin-top:12px"><button>${edit ? 'Speichern' : 'In den Kader'}</button>${edit ? '<button type="button" class="sec" data-act="cancel">Abbrechen</button>' : ''}</div></form></details>`;
  // Matchplay mit Vorgabe: vereinbarte Schläge je Partie (1. gegen 2., 3. gegen 4. Spieler), auch später in der Live-Eingabe änderbar
  const holesPlayed = () => d.round.holes === 'all' ? d.round.course.holes.length : 9;
  const giveFields = (f, i) => !fmt().agreed || f.players.length < 2 ? '' : `<div class="give-plan"><p style="margin:12px 0 4px"><strong>Vereinbarte Vorgabe</strong> <span class="mute">(Schläge auf den schwersten Löchern)</span></p>${Array.from({ length: Math.floor(f.players.length / 2) }, (_, k) => {
    const a = person(f.players[2 * k].id), b = person(f.players[2 * k + 1].id), [to, n] = f.give?.[k] || [0, 0];
    return `<div class="give row" style="gap:8px;flex-wrap:wrap;align-items:center;margin:4px 0"><span>${esc(byLast(a))} gegen ${esc(byLast(b))}:</span>
      <select name="to" aria-label="Wer bekommt Schläge" data-change="flightGive" data-i="${i}" data-k="${k}">${opt(0, `${byLast(a)} bekommt`, to)}${opt(1, `${byLast(b)} bekommt`, to)}</select>
      <select name="n" aria-label="Anzahl Schläge" data-change="flightGive" data-i="${i}" data-k="${k}">${Array.from({ length: holesPlayed() + 1 }, (_, x) => opt(x, x === 0 ? 'keine Schläge' : x === 1 ? '1 Schlag' : `${x} Schläge`, n)).join('')}</select></div>`;
  }).join('')}${f.players.length % 2 ? '<p class="mute">Matchplay braucht 2 oder 4 Spieler im Flight.</p>' : ''}</div>`;
  // Blind-Partner: die vom Zufallsgenerator gebildeten Zweierteams über alle Flights des Tages (nur Organisator und Admin)
  const blindTeams = () => {
    if (d.round.format !== 'blindpartner') return '';
    const all = flights.flatMap(f => f.players);
    if (!all.length) return '';
    const head = `<div class="row between"><h3>Zufallsteams</h3><div class="row" style="gap:8px"><button class="sec" data-act="teamsToggle">${teamsOpen ? 'Teams ausblenden' : 'Teams anzeigen'}</button><button class="sec" data-act="mixPairs">Mischen</button></div></div>`;
    if (!teamsOpen) return `<div class="card">${head}</div>`;
    if (all.some(x => !x.pair)) return `<div class="card">${head}<p class="mute">Neue Spieler im Entwurf bekommen ihren Partner beim Speichern oder beim Klick auf Mischen. Nur Spieler in einem Flight zählen, Spieler im Kader ohne Flight bleiben außen vor.</p></div>`;
    const cell = x => `${esc(byLast(person(x.id)))} <span class="mute">(Flight ${flights.findIndex(f => f.players.some(y => y.id === x.id)) + 1})</span> <button class="sec" data-act="swapPick" data-p="${x.id}">${swapPick === x.id ? 'Ausgewählt' : 'Tauschen'}</button>`;
    const groups = [...new Set(all.map(x => x.pair))].sort((a, b) => a - b).map(n => all.filter(x => x.pair === n));
    return `<div class="card">${head}<p class="mute">Bleiben bis Rundenende geheim. Die Teams gehen über alle Flights.${swapPick ? ' Jetzt den zweiten Spieler wählen, mit dem getauscht werden soll.' : ' Ist die Zahl ungerade, bildet das letzte Team drei Spieler, und die Auswertung nimmt dann den Durchschnitt der drei. Für den Notfall: auf „Tauschen“ bei zwei Spielern aus verschiedenen Teams klicken.'}</p><ul>${groups.map((g, i) => `<li><strong>Team ${i + 1}:</strong> ${g.map(cell).join(' / ')}</li>`).join('')}</ul></div>`;
  };
  const lineup = () => {
    const rest = free(), tees = d.round.course.tees;
    return `${blindTeams()}<div class="row between"><h2>Flights${many() ? ` für Tag ${d.nr}` : ''}</h2>${d.round.flights.length ? '<button class="sec" data-act="startList">Startliste drucken oder teilen</button>' : ''}${d.round.flights.length && d.state === 'draft' ? '<button class="sec" data-act="resort" title="Sortiert die Flights nach Spielerzahl, Carts und Läufern neu">Flights aktualisieren</button><button class="sec" data-act="resetFlights">Flights zurücksetzen</button>' : ''}</div>${!flights.length && d.prev.length ? `<p><button class="sec" data-act="takePrev">Einteilung von Tag ${d.nr - 1} übernehmen</button></p>` : ''}${d.squad.length ? '' : '<p>Sobald Spieler im Kader sind, teilst du sie hier ein.</p>'}
    ${rest.length ? `<div class="card sand"><div class="row between"><h3>Noch nicht eingeteilt (${rest.length})</h3><button class="sec" data-act="auto">Automatisch verteilen</button></div>${d.met?.length ? '<p class="mute">Foremat mischt die Flights so, dass möglichst niemand noch einmal mit denselben Partnern spielt wie an den anderen Tagen.</p>' : ''}${rest.map(p => `<div class="assign"><span>${esc(byLast(p))} <span class="mute">${p.pending ? 'HCPI fehlt' : hcp(p.hi)}</span> ${pTags(p)}${d.round.pay && !p.paid ? ' <span class="mute">noch nicht bezahlt</span>' : ''}</span>${move(p.id, `Flight für ${esc(p.name)}`, -1)}</div>`).join('')}</div>` : ''}
    ${flights.map((f, i) => `<div class="card"><div class="tee"><h3>Flight ${i + 1}</h3><label>Tee Time<input type="time" data-change="time" data-i="${i}" value="${esc(f.time || plan(i).time)}"></label>${both() ? `<label>Start ab<select data-change="from" data-i="${i}">${opt(1, 'Tee 1', f.start || plan(i).tee)}${opt(10, 'Tee 10', f.start || plan(i).tee)}</select></label>` : ''}</div>${f.players.map((x, j) => { const p = person(x.id); return `<div class="assign${teams() ? ' four' : ' three'}"><span><strong>${tIcon(p)}${esc(byLast(p))}</strong>${dogTag(p)} <span class="mute">${p.pending ? 'HCPI fehlt' : hcp(p.hi)}</span> ${pTags(p)}</span>
      <select aria-label="Abschlag für ${esc(p.name)}" data-change="tee" data-i="${i}" data-j="${j}">${tees.map(t => opt(t.id, teeEmoji(t.name) + teeTitle(t), x.tee)).join('')}</select>
      ${teams() && d.round.format !== 'blindpartner' ? `<select aria-label="Team für ${esc(p.name)}" data-change="team" data-i="${i}" data-j="${j}">${opt(1, 'Team 1', x.team)}${opt(2, 'Team 2', x.team)}</select>` : ''}${move(p.id, `Flight für ${esc(p.name)}`, i)}</div>`; }).join('')}${giveFields(f, i)}</div>`).join('')}
    <div class="savebar"${dirty ? '' : ' hidden'}><span>Einteilung noch nicht gespeichert</span><button data-act="saveFlights" data-wait>Speichern</button><button class="sec" data-act="undo">Verwerfen</button></div>`;
  };
  const phones = () => `<h2>Live-Scoring</h2><p>In jedem Flight trägt mindestens ein Handy die Scores ein. Angemeldete Spieler finden die Eingabe über ihren Einladungslink, alle anderen scannen den QR-Code.</p>
    ${d.round.flights.map((f, i) => { const s = d.status[i], url = shareLink('f', f.code); return `<div class="card flight"><div class="qr">${qrSvg(url)}</div><div><h3>Flight ${i + 1}${startText(s.start, ': ')}</h3><p><span class="${s.phones ? 'on-air' : 'off-air'}">${s.phones ? `${s.phones} ${s.phones > 1 ? 'Handys' : 'Handy'} verbunden` : 'Kein Handy verbunden'}</span>, ${s.done ?? 0} von ${d.holes} Löchern eingetragen<br>${cardText(s.card)}</p>
    <table>${s.units.map(u => `<tr><td>${esc(u.name)}</td><td class="mute">${teeLabel(u.tee)}</td><td class="n">${fmt().gross ? 'Brutto' : `Vorgabe <strong>${hcp(u.ph)}</strong>`}</td></tr>`).join('')}</table>
    <div class="row" style="margin-top:12px"><a class="btn sec" href="#/f/${f.code}${s.card || d.state === 'done' ? '/korrigieren' : ''}">${s.card || d.state === 'done' ? 'Scores korrigieren' : 'Scores öffnen'}</a><button class="sec" data-act="copy" data-t="${esc(url)}">Link kopieren</button></div></div></div>`; }).join('')}`;
  const watch = () => { const url = shareLink('l', d.code); return `<h2>Zuschauer</h2><div class="card sand flight"><div class="qr">${qrSvg(url)}</div><div><p>Nur ansehen, ohne Eingabe. Code: <strong class="big">${d.code}</strong></p><button class="sec" data-act="copy" data-t="${esc(url)}">Link kopieren</button></div></div>`; };

  function show() {
    const r = d.round, st = d.state;
    Theme.apply(r.theme); homeIcon(r.icon, r.name);
    if (r.logo && !r.icon && !show.icon) { // Turniere mit Logo aus der Zeit vor den Turniersymbolen bekommen ihr Symbol nachträglich
      show.icon = true;
      makeIcon('api.php?p=logo/' + r.logo, r.theme?.main).then(icon => post(`rounds/${id}/logo`, { icon, theme: r.theme || null })).catch(() => {});
    }
    draw(`${logoImg(r.logo)}<div class="row between"><h1>${esc(r.name)}</h1>${badge(d)}</div>${dayTabs(d.days, id, x => `#/turnier/${x.id}`)}<p>${many() ? `<strong>Tag ${d.nr} von ${d.days.length}</strong>, ` : ''}${fdate(r.date)}${startText(d.days[d.nr - 1].start, ', Start ')}, ${esc(r.course.name)}, ${esc((d.round.formatName || fmt().name))}${r.teamSize ? ` im ${r.teamSize}er-Team` : ''}${r.scoring === 'match' ? ' als Lochspiel' : ''}${fmt().gross ? '' : `, ${r.allowance} % Vorgabenanteil`}</p>
    <div class="row">${st === 'draft' ? `<button class="start" data-act="start" data-wait${dirty ? ' disabled' : ''}>${dayName()} starten</button>` : `<a class="btn" href="#/live/${d.code}">Rangliste</a>`}${st === 'live' ? '<button class="sec" data-act="finish" data-wait>' + dayName() + ' beenden</button>' : st === 'done' ? '<button class="sec" data-act="reopen" data-wait>Wieder öffnen</button>' : ''}${many() && d.all !== 'draft' ? `<a class="btn sec" href="#/gesamt/${d.code}">Gesamtwertung</a>` : ''}${d.all !== 'draft' ? `<a class="btn sec" href="#/druck/${id}">PDF / Drucken</a>` : ''}${d.round.flights.length ? `<button class="sec" data-act="startList">Startliste${many() ? ` Tag ${d.nr}` : ''}</button>` : ''}${st !== 'draft' ? '<button class="del" data-act="resetScores" data-wait>Ergebnisse zurücksetzen</button>' : ''}<a class="btn sec" href="#/bearbeiten/${id}">Bearbeiten</a><a class="btn sec" href="#/tag/${id}">Tag hinzufügen</a>${d.mine && many() && id !== d.root ? `<button class="del" data-act="removeDay">Tag ${d.nr} löschen</button>` : ''}${d.mine ? `<button class="del" data-act="remove">${many() ? 'Ganzes Turnier löschen' : 'Löschen'}</button>` : ''}</div>
    ${st === 'draft' && d.problem && d.squad.length ? `<p class="mute" style="margin-top:12px">Vor dem Start: ${esc(d.problem)}</p>` : ''}
    ${st === 'draft' ? (d.all === 'draft' ? invite() + squad() + lineup() : lineup() + squad()) + watch() : (st === 'done' ? '' : invite()) + phones() + watch() + squad() + (st === 'live' ? lineup() : '')}`);
  }
  const load = async force => {
    const x = await api('rounds/' + id);
    if (pg !== page) return;
    // während einer Eingabe nichts neu zeichnen
    const f = app.querySelector('#person form'), busy = dirty || edit || askHost || (d.needHost && app.querySelector('[data-submit=golf]')?.elements.hi.value !== hcp(me.profile?.hi)) || f?.elements.last.value || f?.elements.first.value || app.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
    if (busy && !force) return;
    d = x;
    reset();
    const open = app.querySelector('#person')?.open;
    show();
    if (open && !edit) app.querySelector('#person').open = true;
  };
  const plays = async on => {
    if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
    await post(`rounds/${id}/host`, { plays: on });
    askHost = false;
    await load(true);
  };
  const step = (what, question) => async () => { if (question && !confirm(question)) return; await post(`rounds/${id}/${what}`); await load(true); scrollTo(0, 0); };
  Object.assign(acts, {
    copy: b => copy(b.dataset.t),
    copyWa: waCopy, waSave, waReset, waPreview,
    start: async () => {
      const n = free().length;
      if (confirm(`${dayName()} jetzt starten? Danach können die Flights Scores eintragen.${n ? ` ${n} Spieler aus dem Kader ${n === 1 ? 'ist' : 'sind'} noch keinem Flight zugeteilt.` : ''}`)) await step('start')();
    },
    finish: async () => {
      await load(true);
      const open = d.status.map((s, i) => s.card && s.card.ok_name !== null ? 0 : i + 1).filter(Boolean);
      if (confirm(`${dayName()} beenden? Danach sind keine Eingaben mehr möglich, bis du es wieder öffnest.${open.length ? ` Noch nicht bestätigt: Flight ${open.join(', ')}.` : ''}`)) await step('finish')();
    },
    reopen: step('reopen'),
    resetScores: step('reset', `Alle Scores und Scorekarten ${many() ? `von Tag ${d.nr}` : 'dieses Turniers'} löschen und ${many() ? 'den Tag' : 'das Turnier'} wieder auf „in Vorbereitung“ setzen? Kader, Flights und Einstellungen bleiben erhalten. Das lässt sich nicht rückgängig machen.`),
    remove: async () => { if (confirm(`„${d.round.name}“ mit Kader und allen Scores endgültig löschen?`)) { await api('rounds/' + d.root, { method: 'DELETE' }); localStorage.removeItem('cur'); location.hash = '#/turniere'; } },
    removeDay: async () => { if (confirm(`Tag ${d.nr} mit Flights und Scores endgültig löschen?`)) { await api('rounds/' + id, { method: 'DELETE' }); save('cur', { id: d.root, name: d.round.name }); location.hash = '#/turnier/' + d.root; } },
    takePrev: () => { flights = d.prev.map(() => ({ players: [] })); d.prev.forEach((ids, i) => ids.filter(x => person(x) && !out(person(x))).forEach(p => place(p, flights[i]))); flights = flights.filter(f => f.players.length); dirty = true; show(); },
    move: el => {
      const pid = el.dataset.p, v = el.value;
      const target = v === 'neu' ? null : v === '' ? undefined : flights[+v];
      if (target?.players.some(x => x.id === pid)) return;
      flights.forEach(f => { if (f.players.some(x => x.id === pid)) delete f.give; }); // neue Paarung: Vorgabe neu vereinbaren
      if (target) delete target.give;
      flights.forEach(f => { f.players = f.players.filter(x => x.id !== pid); });
      if (target) place(pid, target);
      else if (target === null) { flights.push({ players: [] }); place(pid, flights.at(-1)); }
      flights = flights.filter(f => f.players.length);
      dirty = true;
      show();
    },
    auto: () => {
      const open = free(), rest = open.filter(p => !d.round.pay || p.paid).map(p => p.id), slots = flights.map(f => 4 - f.players.length);
      if (!rest.length) { // sonst passiert ohne Hinweis nichts
        toast(open.length ? 'Die übrigen Spieler haben noch nicht bezahlt. Markiere zuerst die Zahlung im Kader, dann verteilt Foremat sie.' : 'Alle Spieler im Kader sind schon eingeteilt.');
        return;
      }
      // neue Flights: so wenige wie möglich, gleich groß, nie ein Flight mit nur einem Spieler
      // (5 = 3+2, 6 = 3+3, 7 = 4+3, 9 = 3+3+3, 10 = 4+3+3, 11 = 4+4+3, 13 = 4+3+3+3)
      const n = rest.length - slots.reduce((a, b) => a + b, 0), k = Math.ceil(n / 4);
      // Team-Formate mit festen Zweierteams im Flight: möglichst Viererflights (10 = 4+4+2, 9 = 4+3+2), Blind-Partner ausgenommen
      const teamSizes = m => { const s = Array(Math.floor(m / 4)).fill(4), r = m % 4; if (r === 1 && s.length) s.splice(-1, 1, 3, 2); else if (r) s.push(r); return s; };
      if (teams() && d.round.format !== 'blindpartner') slots.push(...teamSizes(n));
      else for (let i = 0; i < k; i++) slots.push(Math.floor(n / k) + (i < n % k ? 1 : 0));
      while (flights.length < slots.length) flights.push({ players: [] });
      const { groups, repeats } = mix(rest, slots);
      groups.forEach((g, i) => g.forEach(pid => place(pid, flights[i])));
      dirty = true; show();
      if (d.met?.length) toast(repeats ? `Neu gemischt. ${repeats} ${repeats > 1 ? 'Paarungen ließen' : 'Paarung ließ'} sich nicht vermeiden.` : 'Neu gemischt: Niemand spielt noch einmal mit denselben Partnern.');
    },
    // ohne Neuzeichnen, sonst springt der Cursor beim Tippen der Uhrzeit weg
    time: el => { const i = +el.dataset.i; flights[i].time = el.value && el.value !== plan(i).time ? el.value : null; dirty = true; draw.last = null; app.querySelector('.savebar').hidden = false; const b = app.querySelector('[data-act=start]'); if (b) b.disabled = true; },
    from: el => { const i = +el.dataset.i; flights[i].start = +el.value === plan(i).tee ? null : +el.value; dirty = true; show(); },
    tee: el => { flights[el.dataset.i].players[el.dataset.j].tee = el.value; dirty = true; show(); },
    flightGive: el => {
      const f = flights[+el.dataset.i], k = +el.dataset.k, box = el.closest('.give');
      f.give = Array.from({ length: Math.floor(f.players.length / 2) }, (_, x) => f.give?.[x] || [0, 0]);
      f.give[k] = [+box.querySelector('[name=to]').value, +box.querySelector('[name=n]').value];
      dirty = true; show();
    },
    team: el => { flights[el.dataset.i].players[el.dataset.j].team = +el.value; dirty = true; show(); },
    squadList: () => { location.hash = '#/kaderliste/' + id; },
    startList: () => { if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.'); location.hash = '#/startliste/' + id; },
    undo: () => { reset(); show(); },
    saveFlights: async () => { await post(`rounds/${id}/flights`, { flights }); toast('Einteilung gespeichert.'); await load(true); },
    swapPick: b => {
      const pid = b.dataset.p;
      if (!swapPick) { swapPick = pid; show(); return; }
      const first = swapPick; swapPick = null;
      const all = flights.flatMap(f => f.players), a = all.find(x => x.id === first), c = all.find(x => x.id === pid);
      if (first !== pid && a && c) {
        if (a.pair === c.pair) throw new Error('Diese beiden spielen schon als Team zusammen.');
        [a.pair, c.pair] = [c.pair, a.pair]; dirty = true;
      }
      show();
    },
    teamsToggle: () => { teamsOpen = !teamsOpen; show(); },
    mixPairs: () => {
      const all = flights.flatMap(f => f.players);
      if (all.length < 2) throw new Error('Für Zufallsteams braucht es mindestens zwei Spieler in den Flights.');
      for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
      const n = all.length, last = n % 2 ? n - 3 : Infinity; // bei ungerader Zahl bilden die letzten drei ein Dreierteam
      all.forEach((x, k) => { x.pair = Math.floor(Math.min(k, last) / 2) + 1; });
      dirty = true; swapPick = null; show(); toast('Zufallsteams gemischt. Bitte speichern.');
    },
    resort: async () => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      await post(`rounds/${id}/resort`, {});
      toast('Flights neu sortiert.');
      await load(true);
    },
    resetFlights: async () => { if (!confirm('Alle Flights dieses Turniertags zurücksetzen?\n\nDie Spieler bleiben im Kader, sind danach aber nicht mehr eingeteilt. Nicht gespeicherte Änderungen gehen verloren.')) return; await post(`rounds/${id}/flights`, { flights: [] }); toast('Flights zurückgesetzt. Du kannst jetzt neu einteilen.'); await load(true); },
    kasseOn: async () => { const r = await post(`rounds/${id}/treasurer`, { on: true }); d.kasse = r.code; show(); },
    kasseOff: async () => { if (!confirm('Kassen-Link widerrufen? Wer ihn hat, kommt danach nicht mehr hinein.')) return; await post(`rounds/${id}/treasurer`, { on: false }); d.kasse = null; show(); },
    paid: async el => {
      await post(`rounds/${id}/paid`, { id: el.dataset.p, value: el.checked });
      const p = person(el.dataset.p);
      if (p) p.paid = el.checked;
      show();
    },
    hund: async el => { // Hund ja oder nein: die Fahrt bleibt unverändert, ohne Hund fällt der Name weg
      const p = person(el.dataset.p);
      await post(`rounds/${id}/transport`, { id: el.dataset.p, hund: el.checked, dog: el.checked ? (p?.dog || '') : '' });
      if (p) { p.hund = el.checked; if (!el.checked) p.dog = ''; }
      show();
    },
    clubs: async el => { // 3-Schläger: höchstens drei Schläger, Auswahl steht im Kader des Spielers
      const box = el.closest('details'), picked = [...box.querySelectorAll('input:checked')].map(x => x.value);
      if (picked.length > 3) { el.checked = false; toast('Bitte höchstens 3 Schläger wählen.'); return; }
      await post(`rounds/${id}/transport`, { id: el.dataset.p, clubs: picked });
      const p = person(el.dataset.p);
      if (p) p.clubs = picked;
      box.querySelector('summary').textContent = `Schläger (${picked.length}/3)`; // ohne neues Zeichnen, damit das Aufklappen bleibt
    },
    dog: async el => { // Name des Hundes
      const p = person(el.dataset.p), name = el.value.trim();
      await post(`rounds/${id}/transport`, { id: el.dataset.p, dog: name });
      if (p) p.dog = name;
      show();
    },
    transport: async el => { // Fahrt: Läufer oder Cart
      await post(`rounds/${id}/transport`, { id: el.dataset.p, transport: el.value });
      const p = person(el.dataset.p);
      if (p) p.transport = el.value;
      show();
    },
    invitePerson: b => { inviting = b.dataset.p; show();app.querySelector('#invitePanel')?.scrollIntoView({ block: 'center' }); },
    inviteClose: () => { inviting = null; show(); },
    tplSave: () => { localStorage.setItem('foremat:tpl:mail', app.querySelector('#tplMail').value); localStorage.setItem('foremat:tpl:wa', app.querySelector('#tplWa').value); localStorage.setItem('foremat:tpl:konto', app.querySelector('#tplKonto').value); toast('Vorlagen gespeichert.'); show(); },
    tplReset: () => { localStorage.removeItem('foremat:tpl:mail'); localStorage.removeItem('foremat:tpl:wa'); localStorage.removeItem('foremat:tpl:konto'); show(); },
    sendInvite: async b => {
      const p = person(b.dataset.p), kind = b.dataset.kind, text = inviteText(p, true, kind);
      await copy(text, 'Text kopiert. Jetzt in E-Mail oder WhatsApp einfügen.'); // nur die Vorlage, kein Link zu E-Mail oder WhatsApp
      await post(`rounds/${id}/invited`, { player: p.id }); // erst jetzt wird der Code angezeigt
      await load(true);
    },
    edit: b => { edit = person(b.dataset.p); show(); app.querySelector('#person').scrollIntoView({ block: 'center' }); },
    cancel: () => { edit = null; show(); },
    coHost: async b => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      const slot = b.dataset.slot === '3' ? 3 : 2, key = slot === 3 ? 'coHost3' : 'coHost';
      const p = b.dataset.p ? person(b.dataset.p) : null;
      if (p && !confirm(`${p.name} als ${slot}. Organisator benennen?\n\nEr oder sie kann das Turnier dann wie der Organisator verwalten: Kader, Flights, Start, Ergebnisse. Dazu meldet sich ${p.name} mit einem eigenen Foremat-Konto an, das auf ${p.email} lautet.${d[key] ? `\n\n${d[key].name} ist dann nicht mehr ${slot}. Organisator.` : ''}`)) return;
      await post(`rounds/${id}/cohost`, { player: p ? p.id : null, slot }); await load(true);
    },
    drop: async b => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      const p = person(b.dataset.p);
      if (confirm(`${p.name} aus dem Kader entfernen?${d.state === 'draft' ? '' : ' Eingetragene Scores gehen verloren.'}`)) { await post(`rounds/${id}/unsquad`, { id: p.id }); await load(true); }
    },
    golf: submit(async f => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      me.profile = await post('golf', { hi: num(f.elements.hi.value), gender: f.elements.gender.value });
      await plays(true);
    }),
    hostOut: () => plays(false),
    hostCancel: () => { askHost = false; show(); },
    hostAdmin: submit(async f => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      await post(`rounds/${id}/host`, { plays: true, hi: num(f.elements.hi.value), gender: f.elements.gender.value });
      askHost = false;
      await load(true);
    }),
    hostPlays: async el => {
      if (el.checked && d.organizer?.admin) { // Admin-Turnier: erst HCPI und Wertung abfragen
        askHost = true;
        show();
        app.querySelector('[data-submit=hostAdmin]')?.scrollIntoView({ block: 'center' });
        return;
      }
      if (!el.checked || me.role !== 'org' || me.profile.hi !== null) {
        try { await plays(el.checked); } catch (e) { toast(e.message); el.checked = !el.checked; }
        return;
      }
      askHost = true;
      show();
      app.querySelector('[data-submit=golf]').scrollIntoView({ block: 'center' });
    },
    person: submit(async f => {
      if (dirty) throw new Error('Bitte zuerst die Einteilung speichern oder verwerfen.');
      const e = f.elements;
      await post(`rounds/${id}/squad`, { id: edit?.id, last: e.last.value, first: e.first.value, hi: e.hi.value.trim() === '' ? '' : num(e.hi.value), gender: e.gender.value, email: e.email.value });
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

// ---------- Gesamtwertung ----------
function totalView(pg, code) {
  const K = 'total:' + code;
  let d = load(K), net = null, err = '';
  function show() {
    if (!d) return draw(`<h1>Gesamtwertung</h1><p>${esc(err || 'Wird geladen …')}</p>`);
    Theme.apply(d.theme); homeIcon(d.icon, d.name);
    const side = d[net] ? net : d.netto ? 'netto' : 'brutto', b = d[side], stroke = b?.type === 'stroke';
    const cell = (r, n) => { if (r.days[n] === undefined) return '–'; if (r.days[n] === null) return 'gestr.'; const v = stroke ? shots(r.shots[n], r.days[n]) : r.days[n]; return r.dropped === n ? `<s class="mute" title="Streicher: nicht gewertet">${v}</s>` : v; }, sum = r => shots(Object.values(r.shots).reduce((a, b) => a + b, 0) - (r.dropped ? (r.shots[r.dropped] || 0) : 0), r.sort);
    const startLink = `<p class="noprint" style="margin:0 0 8px"><a class="btn sec" href="${d.manage ? '#/turnier/' + d.manage : '#/live/' + (d.live || d.days[0].code)}">⌂ Startseite</a></p>`;
    draw(`${startLink}${logoImg(d.logo)}${dayTabs(d.days, 'total',x => `#/live/${x.code}/tag`, `#/gesamt/${code}`)}<div class="row between"><h1>${esc(d.name)}</h1>${d.manage ? `<a class="btn sec noprint" href="#/druck/${d.manage}">PDF / Drucken</a>` : ''}${d.live ? liveButton(d.live) : ''}</div><p class="mute">Gesamtwertung, ${d.state === 'done' ? 'Endstand' : 'Zwischenstand'}${b ? `, ${stroke ? 'Schläge' : 'Stableford-Punkte'}` : ''}</p>${hostLine(d.host)}${err ? `<div class="note">${esc(err)}</div>` : ''}
    ${winners(d, d.groups, d.state === 'done', r => (d.brutto?.rows.includes(r) ? d.brutto : d.netto).type === 'stroke' ? sum(r) : r.sort, d.noDouble)}${eclecticTable(d.eclectic)}${einzelTable(d.einzel)}${holeTotal(d.holes, d.cupNames)}${!b ? d.eclectic || d.flightCup || d.holes ? '' : '<p>Die Gesamtwertung erscheint, sobald der erste Tag begonnen hat, der dafür zählt.</p>' : `${d.netto && d.brutto ? `<div class="tabs">${[['brutto', 'Brutto'], ['netto', 'Netto']].map(([k, t]) => `<button data-act="net" data-v="${k}" data-key="net-${k}" aria-pressed="${side === k}">${t}</button>`).join('')}</div>` : ''}
    ${byClass(b.rows, side === 'netto' && d.groups).map(([t, rows, won = side === 'netto' ? medals(rows) : gold(rows)]) => `${t ? `<h2 class="cls">${esc(t)}</h2>` : ''}<div class="scroll"><table class="rank"><tr><th>Pl.</th><th>Name</th>${b.days.map(n => `<th class="n">Tag ${n}</th>`).join('')}<th class="n">Gesamt</th>${stroke && side === 'brutto' ? '<th class="n" title="Bruttopunkte über alle Tage">Brutto-Punkte</th>' : ''}</tr>
      ${rows.map(r => `<tr><td>${place(r)}</td><td>${medalIcon(won.get(r))}${classTag(r.nc)} <strong>${esc(r.name)}</strong> ${(r.cup || []).map(t => cupTag(t, d.cupNames)).filter(Boolean).join(' ')}</td>${b.days.map(n => `<td class="n">${cell(r, n)}</td>`).join('')}<td class="n big">${!r.thru || r.nr ? '–' : stroke ? sum(r) : r.sort}</td>${stroke && side === 'brutto' ? `<td class="n">${!r.thru || r.nr ? '–' : r.gpts}</td>` : ''}</tr>`).join('')}</table></div>`).join('')}${cupBoard(d.cup, d.state === 'done', 'Teamwertung gesamt')}${tieNote(d.tiebreak)}`}${cupBoard(d.flightCup, d.state === 'done', 'Flight gegen Flight gesamt')}<div id="daycards"></div>${reportLink(code)}`);
  }
  // Matchplay: Scorekarten jedes Tages unter der Gesamtwertung (Live-Daten je Tag)
  const dayCards = async () => { let html = ''; for (const [i, x] of (d?.days || []).entries()) { try { const st = await api('live/' + x.code); if (st.board?.cards) { const c = matchCards(st.board); if (c) html += `<h2>Tag ${i + 1}</h2>` + c; } } catch {} } const el = $('#daycards'); if (el) el.innerHTML = html; };
  const refresh = async () => { try { const x = await api('total/' + code); d = x; err = ''; save(K, d); remember(d.manage, d.name); } catch (e) { err = e.message; } if (pg === page) { show(); dayCards(); } };
  acts.net = b => { net = b.dataset.v; show(); };
  show();
  refresh();
  timer = setInterval(() => document.hidden || refresh(), 10000);
}

// ---------- Einladung (Spieler) ----------
// Kassenseite #/kasse/CODE: ohne Anmeldung. Der Kassenwart sieht nur Namen und Zahlungsstand und setzt die Haken „bezahlt“.
async function treasurerPage(pg, code) {
  let d;
  try { d = await api('kasse/' + code); } catch (e) { if (pg === page) app.innerHTML = `<h1>Kassen-Link</h1><div class="note">${esc(e.message)}</div>`; return; }
  if (pg !== page) return;
  const render = () => {
    const paid = d.players.filter(p => p.paid).length;
    app.innerHTML = `<h1>Kasse: ${esc(d.name)}</h1>
      <p>${d.pay ? `Startgeld${d.pay.amount ? `: <strong>${esc(d.pay.amount)}</strong>` : ''}` : 'Dieses Turnier hat kein Startgeld eingetragen.'}</p>
      <p class="mute">${paid} von ${d.players.length} bezahlt. Hake an, sobald das Geld auf dem PayPal-Konto eingegangen ist.</p>
      <div class="card">${d.players.map(p => `<label class="check"><input type="checkbox" data-change="kasse" data-id="${esc(p.id)}"${p.paid ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>`;
  };
  render();
  Object.assign(acts, { kasse: async el => {
    const v = el.checked;
    try { await post(`kasse/${code}/paid`, { id: el.dataset.id, value: v }); } catch (e) { el.checked = !v; throw e; }
    const p = d.players.find(x => x.id === el.dataset.id);
    if (p) p.paid = v;
    render();
  } });
}

async function invitation(pg, code, part) { // part 'push': gleich zu den Benachrichtigungen
  code = code.toUpperCase();
  const K = 'player:' + code, get = () => api('join/' + code, { player: load(K, '') });
  let needPw = false; // Organisator 2/3: Passwort des Kontos ist nötig
  // zuletzt geöffnete Einladungen für die Startseite, dort landet man über das Symbol auf dem Homebildschirm
  const others = () => load('mine', []).filter(x => x.code !== code);
  let d;
  try { d = await get(); } catch (e) { if (e.status === 404 && !view()) save('mine', others()); throw e; }
  if (pg !== page) return;
  if (!view()) save('mine', [{ code, name: d.name, date: d.days[0].date }, ...others()].slice(0, 5)); // die Vorschau des Admins merkt sich nichts
  const head = () => `<section class="hero">${logoImg(d.logo)}${d.photo ? `<p class="host">${photoImg(d.photo, 'large')}<span><strong>${esc(d.organizer)}</strong><br>lädt dich ein</span></p>` : `<p class="mute">${d.organizer ? `${esc(d.organizer)} lädt dich ein` : 'Einladung zum Turnier'}</p>`}<h1>${esc(d.name)}</h1></section>`;
  const form = () => `${d.state === 'draft' ? '' : `<div class="note">Das Turnier ${d.state === 'done' ? 'ist beendet' : 'läuft schon'}. Bist du bereits angemeldet, kommst du mit E-Mail und HCPI wieder hinein.</div>`}
    <h2>${d.state === 'draft' ? 'Jetzt anmelden' : 'Anmelden'}</h2><form data-submit="login" class="card sand" style="margin-top:20px"><p>Du bist schon im Kader? Melde dich mit deiner E-Mail-Adresse und dem Turniercode an.</p><label>E-Mail-Adresse<input name="email" type="email" autocomplete="email" required data-change="pwcheck"></label><label>Turniercode<input name="code" autocapitalize="characters" autocomplete="off" required></label><label class="pwfield" style="${needPw ? '' : 'display:none'}">Passwort (nur Organisatoren 2 und 3, dein Foremat-Konto)<input name="password" type="password" autocomplete="current-password"></label><button>Mit Turniercode anmelden</button></form>
    ${personalOnly() ? '' : joinBlock()}
    ${d.state === 'draft' ? '<p class="mute">Schon angemeldet, aber auf einem anderen Gerät? Dann melde dich mit E-Mail und Turniercode an.</p>' : ''}${APP_TIPS}`;
  // mehrtägig: Flight und Ergebnis je Tag
  const plan = () => d.days.map(x => `<div class="card"><div class="row between"><div><h3>Tag ${x.nr}, ${fdate(x.date)}</h3><span class="mute">${esc(x.course)}, ${esc(x.format)}</span></div>${x.scorer && x.state === 'live' ? `<a class="btn" href="#/f/${x.scorer}">Scores eintragen</a>` : `<span class="state">${STATE[x.state]}</span>`}</div>
    <p style="margin:8px 0 0">${x.flight ? `${startText(x.start) ? `<strong>Dein Start: ${startText(x.start)}</strong><br>` : ''}Flight ${x.flight} mit ${esc(x.mates.join(' / ') || 'noch niemandem')}${x.card?.state === 'confirmed' ? ' <span class="okmark">✓ bestätigt</span>' : ''}` : 'Noch keinem Flight zugeteilt'}</p></div>`).join('');
  const mine = () => `<div class="row between"><h2>Hallo ${esc(d.me.first)}, du bist dabei</h2>${d.state === 'live' ? liveButton(d.code) : ''}</div>
    ${d.days.length > 1 ? plan() : d.me.flight ? `<p>${startText(d.me.start) ? `<strong class="big">Dein Start: ${startText(d.me.start)}</strong><br>` : ''}Du spielst in <strong>Flight ${d.me.flight}</strong> mit: ${esc(d.me.mates.join(' / ') || 'noch niemandem')}.</p>` : `<p>${d.state === 'draft' ? 'Der Organisator teilt dich noch einem Flight zu.' : 'Du bist keinem Flight zugeteilt. Bitte wende dich an den Organisator.'}</p>`}
    ${d.state === 'draft' ? `<p>Sobald das Turnier gestartet ist, kannst du hier Scores eintragen. Lass die Seite offen oder öffne den Link später noch einmal.</p>
      ${d.state === 'draft' ? '' : `<form data-submit="hi" class="card narrow"><h3>HCPI aktualisieren</h3><label>Aktueller HCPI${d.grossOnly ? ' (freiwillig)' : ''}<input name="hi" value="${hcp(d.me.hi)}" ${d.grossOnly ? '' : 'required'}></label><button class="sec">Speichern</button></form>${d.me.host ? '' : '<button class="del" data-act="leave">Vom Turnier abmelden</button>'}`}`
    : `${d.me.card?.canConfirm && d.state === 'live' ? `<div class="result"><h3>Bitte Ergebnis bestätigen</h3><p>${esc(d.me.card.by)} hat das Ergebnis von Flight ${d.me.flight} gespeichert.</p><a class="btn good" href="#/f/${d.me.scorer}">Prüfen und bestätigen</a></div>` : d.me.card?.state === 'confirmed' ? `<div class="result ok"><h3><span class="okmark">✓</span> Ergebnis bestätigt</h3></div>` : ''}<div class="row">${d.me.scorer && d.state === 'live' && d.days.length === 1 ? `<a class="btn" href="#/f/${d.me.scorer}">Scores eintragen</a>` : ''}<a class="btn sec" href="#/live/${d.code}">${d.days.length > 1 ? 'Tageswertung' : 'Rangliste'}</a>${d.days.length > 1 ? `<a class="btn sec" href="#/gesamt/${d.code}">Gesamtwertung</a>` : ''}</div>`}`;
  // Benachrichtigungen: on, off, denied (im Gerät gesperrt), install (iPhone: erst auf den Home-Bildschirm legen) oder '' (geht hier nicht)
  const P = 'push:' + code;
  let push = '';
  const pushState = async () => {
    if (!d.me?.pushKey || d.state === 'done') return '';
    if ('standalone' in navigator && !navigator.standalone) return 'install';
    if (!isSecureContext || !navigator.serviceWorker || !window.PushManager || !window.Notification) return '';
    if (Notification.permission === 'denied') return 'denied';
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    return sub && load(P) === sub.endpoint ? 'on' : 'off';
  };
  const worker = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('Das klappt gerade nicht. Bitte lade die Seite neu und versuche es noch einmal.')), 10000))]);
  const pushBox = () => !push ? '' : `<div id="push" class="card sand" style="margin-top:20px"><h3>Benachrichtigungen</h3>${push === 'on' ? '<p><span class="okmark">✓</span> Eingeschaltet. Du bekommst eine Stunde und 15 Minuten vor deinem Start eine Erinnerung, beim Turnierstart und wenn du ein Ergebnis bestätigen sollst.</p><button class="sec" data-act="pushTest" data-wait>Test-Benachrichtigung senden</button> <button class="sec" data-act="pushOff" data-wait>Ausschalten</button>'
    : push === 'install' ? '<p>Foremat kann dich an deinen Start erinnern. Auf dem iPhone geht das, wenn Foremat auf dem Home-Bildschirm liegt: Tippe in Safari auf Teilen, dann auf „Zum Home-Bildschirm“. Öffne Foremat danach über das Symbol und melde dich dort an.</p>'
    : push === 'none' ? '<p>Dieser Browser unterstützt keine Benachrichtigungen. Nimm auf Android Chrome und auf dem iPhone Safari.</p>'
    : push === 'denied' ? '<p>Benachrichtigungen sind für Foremat auf diesem Gerät gesperrt. Du kannst sie in den Einstellungen des Browsers oder Handys erlauben.</p>'
    : '<p>Foremat erinnert dich eine Stunde vor deinem Start mit deinen Flight-Partnern und 15 Minuten vorher noch einmal. Außerdem meldet es den Turnierstart und sagt Bescheid, wenn du ein Ergebnis bestätigen sollst.</p><button data-act="pushOn" data-wait>Einschalten</button>'}</div>`;
  const tellPush = (sub, more) => api(`join/${code}/push`, { method: 'POST', player: load(K, ''), body: { sub: sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...more } });
  const checkPush = async () => {
    push = await pushState().catch(() => '') || (part === 'push' && d.me?.pushKey && d.state !== 'done' ? 'none' : '');
    if (push === 'on') (await navigator.serviceWorker.getRegistration()).pushManager.getSubscription().then(s => tellPush(s, { on: true })).catch(() => {}); // hält Zeitzone und Adresse aktuell
    if (pg === page) show();
  };
  // Beschreibung und Dokumente gehören zur Einladung: jeder sieht sie vor der Anmeldung
  const payBox = () => !d.pay ? '' : `<div class="card sand" style="margin-top:20px"><h3>Startgeld${d.pay.amount ? `: ${esc(d.pay.amount)}` : ''}</h3>${d.pay.link ? `<p>Bitte zahle das Startgeld über PayPal. Gib im Verwendungszweck deinen Namen an.</p><p><a class="btn" href="${esc(d.pay.link)}" target="_blank" rel="noopener">Mit PayPal bezahlen</a></p>` : ''}${d.me ? `<p>${d.me.paid ? '<span class="okmark">✓</span> Dein Startgeld ist eingegangen.' : 'Dein Startgeld ist noch nicht eingegangen. Der Organisator gibt dich frei, sobald die Zahlung da ist.'}</p>` : ''}</div>`;
  const info = () => d.description || Object.keys(d.docs || {}).length ? `<div class="card sand">${d.description ? `${descLong(d.description)}` : ''}${Object.keys(d.docs || {}).length ? `<p class="docs">${Object.values(d.docs).map(x => `<a class="btn sec" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)} öffnen (PDF)</a>`).join('')}</p>` : ''}</div>` : '';
  // Persönlicher Link (aus der Kaderliste): nur die Anmeldung mit E-Mail und Turniercode, sonst die normale Anmeldung
  const personalOnly = () => location.hash.split('/')[3] !== undefined && !d.me;
  const joinBlock = () => `<form data-submit="join" class="card narrow"><label>E-Mail-Adresse<input name="email" type="email" autocomplete="email" required></label><label>Aktueller HCPI${d.grossOnly ? ' (freiwillig, nur für Zählspiele ohne Vorgabe)' : ''}<input name="hi" placeholder="z. B. 18,4 oder +1,4" autocomplete="off" ${d.grossOnly ? '' : 'required'}></label>
    ${d.state !== 'done' ? `<label>Nachname<input name="last" autocomplete="family-name" maxlength="40"></label><label>Vorname<input name="first" autocomplete="given-name" maxlength="40"></label><label>Wertung<select name="gender">${opt('M', 'Herren')}${opt('W', 'Damen')}</select></label><label>Fahrt<select name="transport">${transportOpts('')}</select></label><label class="check"><input type="checkbox" name="hund"><span>🐕 Hund dabei</span></label><label>Name des Hundes (nur bei Hund)<input name="dog" maxlength="30" autocomplete="off" placeholder="z. B. Bello"></label>
    ${d.clubs ? clubsBox() : ''}
    <label class="check"><input name="consent" type="checkbox"><span>Ich bin einverstanden, dass Name, E-Mail-Adresse und HCPI für dieses Turnier gespeichert werden. Die E-Mail-Adresse sehen nur Organisator und Admin. Name, Vorgabe und Ergebnis sehen alle, die den Link zur Rangliste haben.${privacy()}</span></label>${termsField()}` : ''}<button>Anmelden</button></form>`;
  // Nach dem Login: hinterlegte Angaben prüfen, fehlende Angaben ergänzen und speichern (nur vor dem Start)
  const checkBlock = () => {
    const pm = d.me;
    if (!pm || d.state !== 'draft') return '';
    if (pm.locked) return `<h2>Angaben prüfen</h2><div class="card sand" style="margin-top:20px"><p>Deine Angaben sind jetzt gesperrt. Änderungen waren nur bis 24 Uhr am Tag vor dem Turnierbeginn möglich. Wende dich bei Fragen an den Organisator.</p></div>`;
    const miss = pm.pending || !pm.gender;
    const mark = k => (k === 'hi' ? pm.pending : !pm.gender) ? '<span class="fehlt red"><strong>fehlt</strong></span> ' : '';
    const ok = pm.checked ? `<p><span class="okmark">✓ Angaben bestätigt am ${new Date(pm.checked * 1000).toLocaleDateString('de-DE')}</span></p>` : '';
    return `<h2>Angaben prüfen</h2><form data-submit="details" class="card sand" style="margin-top:20px">${ok}<p>Sind deine Angaben aktuell? Wenn nicht, korrigiere oder ergänze sie. Änderbar bis 24 Uhr am Tag vor dem Turnierbeginn. Für den Start braucht das Turnier vollständige Angaben.${miss ? ' <strong>Bitte ergänze die markierten Felder.</strong>' : ''}</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:0 16px"><div><label>E-Mail-Adresse<input name="email" type="email" autocomplete="email" value="${esc(pm.email || '')}"${pm.host ? ' readonly' : ' required'}></label>
      <label>Nachname<input name="last" autocomplete="family-name" maxlength="40" required value="${esc(pm.last || '')}"></label>
      <label>Vorname<input name="first" autocomplete="given-name" maxlength="40" required value="${esc(pm.first || '')}"></label></div><div><label>${d.grossOnly ? '' : mark('hi')}Aktueller HCPI${d.grossOnly ? ' (freiwillig)' : ''}<input name="hi" placeholder="z. B. 18,4 oder +1,4" autocomplete="off" ${d.grossOnly ? '' : 'required'} value="${pm.pending ? '' : hcp(pm.hi)}"></label>
      <label>${mark('gender')}Wertung<select name="gender">${opt('M', 'Herren', pm.gender)}${opt('W', 'Damen', pm.gender)}</select></label><label>Fahrt<select name="transport">${transportOpts(pm.transport)}</select></label><label class="check"><input type="checkbox" name="hund"${pm.hund ? ' checked' : ''}><span>🐕 Hund dabei</span></label><label>Name des Hundes (nur bei Hund)<input name="dog" maxlength="30" autocomplete="off" value="${esc(pm.dog || '')}" placeholder="z. B. Bello"></label></div></div>
      ${d.clubs ? clubsBox(pm.clubs || []) : ''}
      <button>Angaben speichern</button></form>`;
  };
  // Abmelden auf diesem Gerät: entfernt nur den gespeicherten Spielerzugang hier, der Eintrag im Kader bleibt
  // Oben auf der Seite: wer hier angemeldet ist, und Abmelden auf diesem Gerät. Der Eintrag im Kader bleibt erhalten.
  const deviceOut = () => `<div class="row between" style="margin:8px 0"><span class="mute">${d.account ? '' : `Hallo ${esc(d.me.first || d.me.name)}, du bist als Spieler angemeldet.`}</span><button class="sec" data-act="deviceOut">Auf diesem Gerät abmelden</button></div>`;
  const show = () => { Theme.apply(d.theme); homeIcon(d.icon, d.name); draw(head() + (d.me ? deviceOut() + checkBlock() + pushBox() : '') + info() + payBox() + (d.me ? mine() : form()) + reportLink(code)); };
  const reload = async () => { const x = await get(); if (pg !== page) return; d = x; show(); };
  Object.assign(acts, {
    pwcheck: async el => { // sobald die E-Mail feststeht: Passwortfeld zeigen, wenn es ein Organisator 2/3 ist
      if (!el.value) return;
      const r = await post('join/' + code + '/pwcheck', { email: el.value }).catch(() => ({}));
      if (r.needPassword) { needPw = true; const pf = app.querySelector('.pwfield'); if (pf) pf.style.display = ''; }
    },
    login: submit(async f => {
      const e = f.elements;
      const r = await post('join/' + code + '/login', { email: e.email.value, code: e.code.value, password: needPw ? e.password.value : undefined });
      if (r.needPassword) { // Organisator 2/3: Passwort-Feld einblenden, Eingaben bleiben stehen
        needPw = true;
        f.querySelector('.pwfield').style.display = '';
        f.elements.password.focus();
        toast('Du bist Organisator: bitte dein Passwort eingeben.');
        return;
      }
      if (r.token) save('token', r.token); // Organisator: Konto auf diesem Gerät anmelden
      save(K, r.secret);
      await reload();
    }),
    deviceOut: async () => { if (confirm('Auf diesem Gerät abmelden?')) { localStorage.removeItem(K); toast('Auf diesem Gerät abgemeldet.'); await reload(); } },
    details: submit(async f => {
      const e = f.elements;
      await api(`join/${code}/me`, { method: 'POST', body: { details: true, email: e.email.value, hi: num(e.hi.value), first: e.first.value, last: e.last.value, gender: e.gender.value, transport: e.transport?.value, hund: e.hund?.checked, dog: e.dog?.value, ...(d.clubs ? { clubs: clubsPicked(f) } : {}) }, player: load(K, '') });
      toast('Angaben gespeichert.');
      await reload();
    }),
    join: submit(async f => {
      const e = f.elements;
      if (d.clubs && clubsPicked(f).length > 3) throw new Error('Bitte höchstens 3 Schläger wählen.');
      const r = await post('join/' + code, { email: e.email.value, hi: num(e.hi.value), last: e.last?.value || '', first: e.first?.value || '', gender: e.gender?.value, terms: e.terms?.checked, consent: e.consent?.checked, transport: e.transport?.value, hund: e.hund?.checked, dog: e.dog?.value, ...(d.clubs ? { clubs: clubsPicked(f) } : {}) });
      save(K, r.secret);
      if (r.merged) toast('Dein Eintrag vom Organisator wurde übernommen. Deine Flight-Einteilung siehst du unten.');
      await reload();
      checkPush();
      scrollTo(0, 0);
    }),
    hi: submit(async f => { await api(`join/${code}/me`, { method: 'POST', body: { hi: num(f.elements.hi.value) }, player: load(K, '') }); toast('HCPI gespeichert.'); await reload(); }),
    leave: async () => { if (confirm('Wirklich vom Turnier abmelden?')) { await api(`join/${code}/me`, { method: 'POST', body: { leave: true }, player: load(K, '') }); localStorage.removeItem(K); save('mine', others()); await reload(); } },
    pushOn: async () => {
      if (await Notification.requestPermission() !== 'granted') return checkPush();
      const reg = await worker(), key = Uint8Array.from(atob(d.me.pushKey.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const opt = { userVisibleOnly: true, applicationServerKey: key };
      // ein altes Abo mit anderem Schlüssel steht dem neuen im Weg
      const sub = await reg.pushManager.subscribe(opt).catch(async () => { await (await reg.pushManager.getSubscription())?.unsubscribe(); return reg.pushManager.subscribe(opt); }).catch(() => { throw new Error('Die Benachrichtigungen lassen sich auf diesem Gerät gerade nicht einschalten.'); });
      await tellPush(sub, { on: true, hello: true });
      save(P, sub.endpoint);
      await checkPush();
    },
    pushTest: async () => {
      const sub = await (await worker()).pushManager.getSubscription();
      if (!sub) throw new Error('Schalte die Benachrichtigungen zuerst ein.');
      await api(`join/${code}/pushtest`, { method: 'POST', player: load(K, ''), body: { endpoint: sub.endpoint } });
      toast('Test-Benachrichtigung ist unterwegs. Sie kommt in wenigen Sekunden.');
    },
    pushOff: async () => {
      const sub = await (await worker()).pushManager.getSubscription();
      if (sub) await tellPush(sub, { on: false }); // das Abo selbst bleibt, es kann noch zu anderen Turnieren gehören
      localStorage.removeItem(P);
      await checkPush();
    },
  });
  show();
  checkPush().then(() => { if (part === 'push' && pg === page) $('#push')?.scrollIntoView({ block: 'center' }); });
  // nur angemeldete Spieler warten hier auf Einteilung und Start
  timer = setInterval(() => document.hidden || !d.me || document.activeElement?.tagName === 'INPUT' || reload().catch(() => {}), 6000);
}
