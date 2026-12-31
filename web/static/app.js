'use strict';
const $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// Turnierbeschreibung: Zeilenumbrüche, und Text zwischen ** ** wird fett
const descText = s => esc(s).replace(/\n/g, '<br>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
// Langer Text: die ersten Zeilen bleiben sichtbar, der Rest kommt hinter „Weiterlesen“
const descLong = s => { const t = String(s ?? ''), n = 260; if (t.length <= n) return `<p>${descText(t)}</p>`; const cut = t.lastIndexOf(' ', n) > 150 ? t.lastIndexOf(' ', n) : n; return `<div class="descr"><p>${descText(t.slice(0, cut))} <span class="mute">…</span></p><details><summary>Weiterlesen</summary><p>${descText(t.slice(cut).trim())}</p></details></div>`; };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* Speicher gesperrt */ } };
const uid = () => Math.random().toString(36).slice(2, 10);
const device = load('device') || uid() + uid();
save('device', device);
let me = {}, timer = null, S = null, page = 0, acts = {};

// Vorschau für den Admin: {as: 'org:<id>' | 'player:<id>' | 'guest', label}. Gilt nur in diesem Tab, gespeichert wird darin nichts.
const view = () => { try { return JSON.parse(sessionStorage.getItem('view')); } catch { return null; } };
const viewSet = v => { try { v ? sessionStorage.setItem('view', JSON.stringify(v)) : sessionStorage.removeItem('view'); } catch { /* Speicher gesperrt */ } };

// HOME-Knopf: merkt sich das Turnier, das der Organisator zuletzt angesehen hat
const remember = (id, name) => { const c = load('cur', null); if (id && (c?.id !== id || c.name !== name)) { save('cur', { id, name }); nav(); } };

// ---------- Hilfen ----------
class ApiError extends Error { constructor(m, status) { super(m); this.status = status; } }
async function api(path, { method = 'GET', body, player } = {}) {
  const headers = { 'X-Token': load('token', '') }, [p, query] = path.split('?'), v = view();
  if (v && method !== 'GET') throw new ApiError('Das ist nur eine Vorschau, hier wird nichts gespeichert. Beende die Vorschau oben, um selbst etwas zu ändern.', 423);
  if (v) headers['X-View-As'] = v.as;
  else if (player) headers['X-Player'] = player;
  if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
  const url = `api.php?p=${encodeURIComponent(p)}${query ? '&' + query : ''}${method === 'GET' || method === 'POST' ? '' : '&m=' + method}`;
  let r;
  try { r = await fetch(url, { method: method === 'GET' ? 'GET' : 'POST', headers, body }); } catch { throw new ApiError('Keine Verbindung zum Server.', 0); }
  const d = await r.json().catch(() => null);
  if (r.ok && d) return d;
  throw new ApiError(d?.detail || 'Der Server antwortet nicht richtig. Bitte noch einmal versuchen.', r.ok ? 500 : r.status);
}
/* Symbol für den Home-Bildschirm. iPhone/iPad: Das Symbol soll das Turnier öffnen, es hat dort einen eigenen Speicher und kennt die zuletzt geöffneten Turniere nicht.
   Hat das Turnier ein Logo, nehmen iPhone und Android das Symbol und den Namen des Turniers. Die Turnierseiten rufen das nach dem Laden mit icon und name auf. */
function homeIcon(icon, name) {
  const [, a = '', b = ''] = location.hash.split('/'), page = ['einladung', 'f', 'live', 'gesamt', 'turnier'].includes(a) && /^\w{4,20}$/.test(b);
  const set = (sel, attr, v) => { const el = $(sel); if (el.getAttribute(attr) !== v) el.setAttribute(attr, v); };
  icon = page && /^\w{16}$/.test(icon || '') ? icon : null;
  set('link[rel=manifest]', 'href', page && (icon || 'standalone' in navigator) ? `api.php?p=manifest/${a}-${b}${icon ? '-' + icon : ''}` : 'static/manifest.json');
  set('link[rel=apple-touch-icon]', 'href', icon ? `api.php?p=logo/${icon}` : 'static/icon-apple.png');
  set('meta[name=apple-mobile-web-app-title]', 'content', icon && name ? name.slice(0, 45) : 'Foremat');
}

/* Quadratisches Symbol aus dem Logo: weiße oder durchsichtige Ränder werden abgeschnitten, dann füllt das Logo das ganze Quadrat (an den Seiten kann etwas abgeschnitten werden). Ergebnis: PNG als Base64 */
async function makeIcon(src, bg = '#ffffff') { // bg: Hauptfarbe des Turniers, füllt die weißen Flächen des Logos
  const img = new Image();
  img.src = src;
  await img.decode();
  const n = 512, w0 = img.naturalWidth, h0 = img.naturalHeight, s = Math.min(1, 400 / Math.max(w0, h0)), w = Math.max(1, Math.round(w0 * s)), h = Math.max(1, Math.round(h0 * s));
  const probe = document.createElement('canvas'), p = probe.getContext('2d', { willReadFrequently: true });
  probe.width = w; probe.height = h; p.drawImage(img, 0, 0, w, h);
  const px = p.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1; // Bereich, in dem das Motiv liegt
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (px[i + 3] > 20 && !(px[i] > 240 && px[i + 1] > 240 && px[i + 2] > 240)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; } // nichts gefunden: ganzes Bild
  const sx = x0 / s, sy = y0 / s, sw = (x1 - x0 + 1) / s, sh = (y1 - y0 + 1) / s, side = Math.min(sw, sh); // größtes Quadrat aus dem Motiv, mittig
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = c.height = n;
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, sx + (sw - side) / 2, sy + (sh - side) / 2, side, side, 0, 0, n, n);
  const pix = x.getImageData(0, 0, n, n), q = pix.data, hex = bg.length === 7 ? [1, 3, 5].map(i => parseInt(bg.slice(i, i + 2), 16)) : [255, 255, 255];
  for (let i = 0; i < q.length; i += 4) if (q[i] > 235 && q[i + 1] > 235 && q[i + 2] > 235) { q[i] = hex[0]; q[i + 1] = hex[1]; q[i + 2] = hex[2]; } // weiße Flächen werden zur Turnierfarbe
  x.putImageData(pix, 0, 0);
  return c.toDataURL('image/png').split(',')[1];
}


const logoImg = (logo, cls = '') => logo ? `<img class="tlogo ${cls}" src="api.php?p=logo/${esc(logo)}" alt="Logo des Turniers">` : '';
const photoImg = (photo, cls = '') => photo ? `<img class="photo ${cls}" src="api.php?p=logo/${esc(photo)}" alt="">` : '';
const hostLine = h => h ? `<p class="host">${photoImg(h.photo)}<span>Organisator<br><strong>${esc(h.name)}</strong></span></p>` : '';
// Umschalter zwischen Turniertagen und Gesamtwertung
const dayTabs = (days, active, href, total) => days?.length > 1 ? `<div class="days" role="navigation" aria-label="Turniertage">${days.map(d => `<a href="${href(d)}"${d.id === active ? ' class="on" aria-current="page"' : ''}>Tag ${d.nr}<small>${d.state === 'live' ? '<b class="off-air">live</b>' : d.state === 'done' ? 'beendet' : fdate(d.date).slice(0, 6)}</small></a>`).join('')}${total ? `<a href="${total}"${active === 'total' ? ' class="on" aria-current="page"' : ''}>Gesamt<small>Wertung</small></a>` : ''}</div>` : '';
const CLASSES = { W: 'Damen', M: 'Herren' };
// teilt eine Rangliste in ihre Klassen (Reihenfolge wie rank_classes in lib/engine.php)
const byClass = (rows, groups) => ['WA', 'WB', 'WC', 'MA', 'MB', 'MC', 'A', 'B', 'C', 'N', 'W', 'M', undefined].map(k => [groups?.[k] || CLASSES[k] || '', rows.filter(r => r.class === k)]).filter(x => x[1].length);
// Zählspiel: Schlagzahl als Hauptwert, dahinter das Ergebnis zu Par
const shots = (n, par) => `${n} <small class="mute">(${toPar(par)})</small>`;
// Start {time, tee} als Text, leer solange nichts Besonderes festgelegt ist (keine Uhrzeit, Tee 1)
const startText = (s, pre = '') => s?.time ? `${pre}${s.time} Uhr, Tee ${s.tee}` : s?.tee > 1 ? `${pre}Tee ${s.tee}` : '';
const toPar = v => v === 0 ? 'Par' : v > 0 ? '+' + v : '−' + -v;
const byLast = p => p.first ? `${p.last}, ${p.first}` : p.last; // "Müller, Anna"
// Platz, mit Hinweis, wenn erst das Stechen über die Scorekarte entschieden hat
const parMark = v => `<span class="${v < 0 ? 'under' : v ? 'over' : 'even'}">${toPar(v)}</span>`;
const place = r => `${r.pos ? `<span class="pos${r.pos === 1 ? ' p1' : ''}">${r.pos}</span>` : '–'}${r.tb ? ' <small class="mute" title="nach Stechen">St.</small>' : ''}`;
const TIEBREAK = { hard: 'die schwersten 9, 6, 3 und 1 Löcher nach Stroke Index', last: 'die letzten 9, 6, 3 und 1 Löcher' };
const tieNote = t => t ? `<p class="mute" style="margin-top:12px">Bei Gleichstand entscheidet das Stechen über die Scorekarte (St.): ${TIEBREAK[t]}.</p>` : '';
// Medaillen der Netto-Wertung: Plätze 1 bis 3 einer Klasse. Bruttosieger (skip, bei "Brutto vor Netto") zählen nicht mit.
// Bei Gleichstand gibt es die Medaille mehrfach, die nächste entfällt (zweimal Gold, dann Bronze).
const MEDALS = [['🥇', 'Gold'], ['🥈', 'Silber'], ['🥉', 'Bronze']];
const medals = list => { const free = list.filter(r => r.pos && !r.skip); return new Map(free.map(r => [r, MEDALS[free.findIndex(x => x.pos === r.pos)]]).filter(x => x[1])); };
const gold = list => new Map(list.filter(r => r.pos === 1).map(r => [r, MEDALS[0]])); // Brutto: nur der Sieger
const medalIcon = m => m ? `<span class="medal" role="img" aria-label="${m[1]}" title="${m[1]}">${m[0]}</span>` : '';
// Preisträger auf einen Blick: Bruttosieger und Netto-Plätze 1 bis 3. value(r) liefert das Ergebnis als Text
// noDouble (Brutto vor Netto): Bruttosieger bekommen keinen Nettopreis, der Nächste rückt nach
const winners = (b, groups, final, value, noDouble) => {
  const label = t => esc((t || 'Gesamt').replace(/ \(.*/, ''));
  const gross = rows => `<div><h3>Brutto</h3><table>${byClass(rows).map(([t, list]) => { const w = list.filter(r => r.pos === 1); return `<tr><td class="mute">${label(t)}</td><td>${w.length ? medalIcon(MEDALS[0]) : ''} <strong>${w.map(r => esc(r.name)).join('<br>') || '–'}</strong></td><td class="n">${w.length ? value(w[0]) : ''}</td></tr>`; }).join('')}</table></div>`;
  const net = rows => `<div><h3>Netto</h3><table>${byClass(rows, groups).map(([t, list]) => `<tbody><tr><th colspan="3">${label(t)}</th></tr>${[...medals(list)].map(([r, m]) => `<tr><td>${medalIcon(m)}</td><td><strong>${esc(r.name)}</strong></td><td class="n">${value(r)}</td></tr>`).join('') || '<tr><td></td><td>–</td><td></td></tr>'}</tbody>`).join('')}</table></div>`;
  return b?.netto || b?.brutto ? `<div class="winners${final ? ' final' : ''}"><h2>${final ? 'Sieger' : 'Es führen'}</h2><div class="grid">${b.brutto ? gross(b.brutto.rows || b.brutto) : ''}${b.netto ? net(b.netto.rows || b.netto) : ''}</div>${noDouble && b.netto && b.brutto ? '<p class="mute" style="margin:10px 0 0">Brutto vor Netto: Bruttosieger bekommen keinen Nettopreis, der Nächste rückt nach.</p>' : ''}</div>` : '';
};
// Kennzeichen am Namen: Nettoklasse als farbiger Kreis (A, B, C), Team der Teamwertung als umrandetes Fähnchen
const classTag = k => k && /[ABC]$/.test(k) ? `<span class="nc nc-${k.slice(-1)}" role="img" title="Netto ${k.slice(-1)}" aria-label="Netto ${k.slice(-1)}">${k.slice(-1)}</span>` : '';
const cupTag = (t, teams) => { const x = t == null ? null : teams?.[t]; return x ? `<span class="cupt cc-${esc(x.color)}" title="${esc(x.name)}">⚑ ${esc(x.name)}</span>` : ''; }; // teams: [{name, color}]
const tags = (r, names) => [classTag(r.nc), ...(r.cup || []).map(t => cupTag(t, names))].filter(Boolean).join(' ');
// Weitere Ranglisten derselben Runde (Nassau: Front Nine, Back Nine), n = Löcher je Teil
const partTables = (parts, stroke, cupNames, n) => (parts || []).map(p => `<h2>${esc(p.title)}</h2><table class="rank"><tr><th>Pl.</th><th>Name</th><th class="n">Löcher</th>${stroke ? '<th class="n">zu Par</th>' : ''}<th class="n">${stroke ? 'Schläge' : 'Punkte'}</th></tr>
  ${p.rows.map(r => `<tr><td>${place(r)}</td><td><strong>${esc(r.name)}</strong> ${tags(r, cupNames)}<br><small class="mute">Flight ${r.flight}, Vorgabe ${esc(r.ph)}</small></td><td class="n">${r.thru === n ? 'fertig' : r.thru || '–'}</td>${stroke ? `<td class="n">${r.nr || !r.thru ? '–' : parMark(r.toPar)}</td>` : ''}<td class="n big">${r.nr ? 'gestr.' : !r.thru ? '–' : stroke ? r.total : r.points}</td></tr>`).join('')}</table>`).join('');

// Eclectic wie im Winter König (eclectic() in lib/engine.php): Karte je Spieler, Bestwerte aller, Runden mit gold markierten Zählergebnissen
const eclMark = (v, par) => !v ? '' : v <= par - 2 ? 'eagle' : v < par ? 'birdie' : v === par ? 'par' : v === par + 1 ? 'bogey' : 'double';
function eclecticTable(e, print = false) {
  if (!e) return '';
  const n = e.par.length, nine = e.nine, idx = [...Array(n).keys()];
  const cells = (card, used, plain) => {
    const c = i => `<td class="n${used?.[i] ? ' eclgold' : ''}">${plain ? card[i] : card[i] ? `<span class="sc ${eclMark(card[i], e.par[i])}">${card[i]}</span>` : '–'}</td>`;
    const sum = (a, b) => { const v = idx.slice(a, b).reduce((t, i) => t + (card[i] || 0), 0); return `<td class="n sum">${v || '–'}</td>`; };
    return nine ? idx.slice(0, 9).map(c).join('') + sum(0, 9) + idx.slice(9).map(c).join('') + sum(9, 18) + sum(0, 18) : idx.map(c).join('') + sum(0, n);
  };
  const head = `<tr><th>Pl.</th><th>Name</th>${nine ? idx.slice(0, 9).map(i => `<th class="n">${i + 1}</th>`).join('') + '<th class="n">Out</th>' + idx.slice(9).map(i => `<th class="n">${i + 1}</th>`).join('') + '<th class="n">In</th><th class="n">Ges.</th>' : idx.map(i => `<th class="n">${i + 1}</th>`).join('') + '<th class="n">Ges.</th>'}<th class="n">Pkt</th><th class="n">Rd.</th></tr>`;
  const parRow = `<tr class="parrow"><td></td><td>Par</td>${cells(e.par, null, true)}<td></td><td></td></tr>`;
  const allRow = `<tr class="allrow"><td></td><td>Alle Spieler (Bestwerte)</td>${cells(e.all.card)}<td class="n">${e.all.pts}</td><td></td></tr>`;
  const rows = e.rows.map(r => `<tr><td>${place(r)}</td><td><strong>${esc(r.name)}</strong></td>${cells(r.card)}<td class="n big">${r.pts}</td><td class="n">${r.rounds}</td></tr>`).join('');
  const detail = print ? '' : `<h3>Runden je Spieler</h3>${e.rows.map(r => `<details class="ecl"><summary><strong>${esc(r.name)}</strong> · ${r.pts} Punkte aus ${r.rounds} ${r.rounds === 1 ? 'Runde' : 'Runden'}</summary><div class="scroll"><table class="scard"><tr><th>Tag</th>${nine ? idx.slice(0, 9).map(i => `<th class="n">${i + 1}</th>`).join('') + '<th class="n">Out</th>' + idx.slice(9).map(i => `<th class="n">${i + 1}</th>`).join('') + '<th class="n">In</th><th class="n">Ges.</th>' : idx.map(i => `<th class="n">${i + 1}</th>`).join('') + '<th class="n">Ges.</th>'}<th class="n">Pkt</th></tr>
    ${r.days.map(d => `<tr><td>Tag ${d.nr}<br><small class="mute">${fdate(d.date)}</small></td>${cells(d.card, d.used)}<td class="n">${d.pts}</td></tr>`).join('')}</table></div></details>`).join('')}<p class="mute">Gold hinterlegt: Ergebnis, das in die Eclectic-Karte zählt.</p>`;
  return `<h2>${esc(e.title)}</h2><p class="mute">${esc(e.sub)}</p><div class="scroll"><table class="rank ecltab">${head}${parRow}${allRow}${rows}</table></div>
  ${e.ties.length ? `<div class="note"><strong>Stechen bei Punktgleichheit (Countback)</strong>${e.ties.map(t => `<br>${esc(t)}`).join('')}</div>` : ''}
  <p class="mute">${esc(e.rule)}${e.none.length ? ` Noch ohne Runde: ${e.none.map(esc).join(', ')}.` : ''}</p>${detail}`;
}

// Teamwertung (alle Teilnehmer in 2 oder 3 Teams), wie cup_board() in lib/rounds.php
const CUPSCORE = { avg: 'Durchschnitt je Spieler', sum: 'Summe aller Ergebnisse', drop: 'Summe, das schlechteste Ergebnis je Team ist gestrichen' };
const cupBoard = (c, final, title = 'Teamwertung') => {
  if (!c) return '';
  if (c.kind === 'flight') return flightBoard(c, final, title);
  const stroke = c.type === 'stroke', mp = c.type === 'match', top = c.teams.filter(t => t.pos === 1);
  const val = v => v === null || v === undefined ? '–' : stroke ? toPar(v) : mp ? (v % 1 ? `${Math.floor(v) || ''}½` : String(v)) : String(v).replace('.', ',');
  const now = t => mp && t.live !== t.value ? ` <small class="mute">(mit laufenden Partien ${val(t.live)})</small>` : '';
  const names = c.teams.slice().sort((a, b) => a.nr - b.nr);
  return `<h2>${title}</h2>${top.length ? `<div class="winners${final ? ' final' : ''}"><h3>${final ? (top.length > 1 ? 'Siegerteams' : 'Siegerteam') : 'Es führt'}</h3><p>${top.map(t => `${final ? medalIcon(MEDALS[0]) + ' ' : ''}${cupTag(t.nr - 1, names)} <strong>${val(mp && !final ? t.live : t.value)}</strong>`).join('<br>')}</p></div>` : ''}<p class="mute">${mp ? `Ryder Cup: Jede gewonnene Partie bringt dem Team 1 Punkt, eine geteilte je ½${c.days ? `, Summe aus ${c.days} ${c.days === 1 ? 'Tag' : 'Tagen'}` : ''}.${c.skipped ? ` ${c.skipped} ${c.skipped === 1 ? 'Partie zählt' : 'Partien zählen'} nicht, weil dort nicht zwei verschiedene Teams gegeneinander spielen.` : ''}` : `${CUPSCORE[c.score]}, ${stroke ? 'Netto zu Par, weniger ist besser' : 'Stableford-Punkte'}`}</p><table class="rank"><tr><th>Pl.</th><th>Team</th><th class="n">${mp ? 'Punkte' : c.score === 'avg' ? 'Ø' : 'Gesamt'}</th></tr>
    ${c.teams.map(t => `<tr><td>${t.pos ? `<span class="pos${t.pos === 1 ? ' p1' : ''}">${t.pos}</span>` : '–'}</td><td>${cupTag(t.nr - 1, names)}<br><small class="mute">${t.players.map(p => p.dropped ? `<s>${esc(p.name)} ${val(p.value)}</s> (gestrichen)` : mp ? esc(p.name) : `${esc(p.name)} ${val(p.value)}`).join(mp ? '<br>' : ', ') || 'noch keine Spieler'}${t.days?.length > 1 ? `<br>${t.days.map(x => `Tag ${x.day}: ${val(x.value)}${x.dropped ? ' (gestrichen)' : ''}`).join(', ')}` : ''}</small></td><td class="n big">${val(t.value)}${now(t)}</td></tr>`).join('')}</table>`;
};
// Lochpunkte: je Loch 1 Punkt für das bessere Team, ½ bei Gleichstand; Rangliste über alle Flights (hole_table / hole_total in PHP)
const half = v => v % 1 ? `${Math.floor(v) || ''}½` : String(v);
const HOLESNOTE = n => `Lochspiel: Wer ein Loch gewinnt, geht 1UP, AS heißt all square (Gleichstand). Eine Partie ist beendet, sobald der Rückstand nicht mehr aufzuholen ist, zum Beispiel 3&1. ${n === 2 ? 'Je Loch zählen zwei Vergleiche: bester Ball und Summe beider Bälle. ' : n === 'duel' ? 'Jeder Flight ist ein Team; bei mehr als zwei Flights spielt jeder gegen jeden. ' : ''}In der Rangliste bringt eine gewonnene Partie 1 Punkt, eine geteilte ½.`;
// Farben im Lochspiel: Flight gegen Flight je Flight eine Farbe, sonst Blau gegen Rot, im Ryder Cup die Teamfarben
const SIDECOLORS = ['blau', 'rot', 'gruen', 'orange', 'lila', 'tuerkis', 'pink', 'schwarz'];
// Hilfe im Flight je Kader-Eintrag: Symbol vor dem Namen
const TRANSPORT = { laeufer: ['🚶', 'Läufer'], cart: ['🛺', 'Cart'] }; // Fahrt; der Hund ist eine eigene Angabe (p.hund)
const tIcon = p => TRANSPORT[p.transport] ? TRANSPORT[p.transport][0] + ' ' : ''; // Hund steht als "(🐕 Name spielt mit)" hinter dem Namen
const flightColor = nr => SIDECOLORS[(nr - 1) % SIDECOLORS.length];
const sideColors = m => m.flight2 ? [flightColor(m.flight), flightColor(m.flight2)] : m.colors || ['blau', 'rot'];
const sideDot = color => `<span class="sdot sd-${esc(color)}"></span>`;
// Stand in der Mitte: Farbe der führenden Seite, bei AS grau
const matchBadge = m => `<div class="big ${m.leader ? `lead sd-${esc(sideColors(m)[m.leader > 0 ? 0 : 1])}` : m.thru ? 'as' : ''}">${m.leader > 0 ? '‹ ' : ''}${esc(m.status)}${m.leader < 0 ? ' ›' : ''}</div>`;
// Ergebnis aus Sicht einer Seite: nur die führende bekommt 1UP, 2UP oder 3&1
const result = (m, color) => m.lead < 0 ? `<span class="mute">${m.done ? 'verloren' : 'zurück'}</span>` : !m.lead ? `<strong class="chip as">${esc(m.status)}</strong>` : `<strong class="chip${color ? ` sd-${esc(color)}` : ''}">${esc(m.status)}</strong>`;
const holeTable = (b, names, title = 'Rangliste aller Teams') => {
  if (!b.teams?.length) return '';
  const many = b.teams.some(r => r.matches.length > 1);
  const color = r => { for (const m of b.matches) { if (m.flight === r.flight && m.a === r.name) return sideColors(m)[0]; if ((m.flight2 ?? m.flight) === r.flight && m.b === r.name) return sideColors(m)[1]; } return 'blau'; };
  return `<h2>${title}</h2><p class="mute">${HOLESNOTE(b.holes)}</p><table class="rank"><tr><th>Pl.</th><th>Team</th><th class="n">Löcher</th><th class="n">${many ? 'Punkte' : 'Stand'}</th></tr>
  ${b.teams.map(r => `<tr><td>${place(r)}</td><td class="sdcell sd-${esc(color(r))}">${sideDot(color(r))}<strong>${esc(r.name)}</strong><br><small class="mute">Flight ${r.flight}${r.against ? `, gegen ${esc(r.against)}` : ''}</small>${many ? `<br><small>${r.matches.map(m => `gegen ${sideDot(flightColor(m.flight))}Flight ${m.flight}: ${result(m, color(r))}`).join(', ')}</small>` : ''}</td><td class="n">${r.thru || '–'}</td><td class="n big">${!r.thru ? '–' : many ? half(r.points) : result(r.matches[0], color(r))}</td></tr>`).join('')}</table>`;
};
// Scorekarte je Partie: jedes gewertete Loch mit den Schlägen jedes Spielers, der Bestwert je Seite und der Stand danach (Lochspiel mit Best Ball/Scramble)
const matchCard = (m, single = false) => { // single: Matchplay 1 gegen 1, dann keine Teamzeile
  if (!m.full?.length) return '';
  const [x, y] = sideColors(m), names = m.names || [[m.a], [m.b]], card = m.full, cols = card.length + 1;
  const lastPlayed = Math.max(-1, ...card.map((r, k) => r.status ? k : -1)); // Endstand steht in der letzten gespielten Spalte
  // Team-Zeile: das Ergebnis, das am Loch zählt (bei Scramble der gemeinsame Ball)
  // lange Teamnamen („A / B / C“) untereinander statt über das erste Loch hinweg
  const teamRow = (s, c, label) => `<tr class="teamrow"><th class="sd-${esc(c)}">${esc(label).split(' / ').join('<br>')}</th>${card.map(r => `<td class="n${r.best[s] !== null ? ` best sd-${esc(c)}` : ''}">${r.best[s] !== null ? scoreMark(r.best[s], r.par) : ''}</td>`).join('')}</tr>`;
  // Golf-Symbole zum Par: Birdie Kreis, Eagle Doppelkreis, Bogey Quadrat, Doppelbogey Doppelquadrat
  const scoreMark = (v, par) => {
    if (v === null || v === undefined || par === null || par === undefined) return v ?? '';
    const d = v - par;
    const kind = d <= -2 ? 'eagle' : d === -1 ? 'birdie' : d === 1 ? 'bogey' : d >= 2 ? 'double' : '';
    return kind ? `<span class="sym sym-${kind}">${v}</span>` : v;
  };
  // Nur Scramble (ein Ball je Team): keine Einzelzeilen nötig
  const teamOnly = s => names[s].length === 1 && card.every(r => r.mode === 'scr');
  const players = (s, c) => teamOnly(s) ? '' : names[s].map((nm, j) => `<tr><th class="sd-${esc(c)}">${esc(nm)}</th>${card.map(r => {
    if (r.mode === 'scr') return '<td class="n scr"></td>';
    const cc = r.cells[s][j] || {};
    const hit = r.best[s] !== null && cc.v === r.best[s];
    return `<td class="n sd-${esc(c)}${hit ? ' best' : ''}">${scoreMark(cc.v, r.par)}</td>`;
  }).join('')}</tr>`).join('');
  const head = `<thead><tr><th>Loch</th>${card.map(r => `<th class="n${r.mode === 'scr' ? ' scr' : ''}" title="Loch ${r.h}${r.mode === 'scr' ? ', Scramble' : ''}">${r.h}${r.mode === 'scr' ? '<small class="mute"> S</small>' : ''}</th>`).join('')}</tr></thead>`;
  const par = `<tr class="par"><th>Par</th>${card.map(r => `<td class="n">${r.par ?? '–'}</td>`).join('')}</tr>`;
  const standCell = (r, k) => {
    const st = k === lastPlayed && m.done ? m.status : r.status;
    const won = r.win > 0 ? x : r.win < 0 ? y : '';
    // Endergebnis wie in der Rangliste: Chip in der Farbe des Siegerteams, die Zwischenstände bleiben Text
    const final = k === lastPlayed && m.done;
    return `<td class="n"><strong class="${final ? `chip ${won ? `sd-${esc(won)}` : 'as'}` : won ? `sd-${esc(won)}` : 'as'}">${esc(st)}</strong></td>`;
  };
  const stand = `<tr class="stand"><th>Stand</th>${card.map((r, k) => standCell(r, k)).join('')}</tr>`;
  return `<section class="cardsec"><h3>Scorekarte Flight ${m.flight}${m.flight2 ? ` gegen Flight ${m.flight2}` : ''}</h3><p class="mute">Fett ist das Ergebnis, das am Loch zählt. Bei Scramble (S) spielt das Team einen gemeinsamen Ball, die Einzelzeilen bleiben dann leer.</p><div class="scroll"><table class="rank card-table">${head}${par}${single ? '' : teamRow(0, x, m.a)}${players(0, x)}${single ? '' : teamRow(1, y, m.b)}${players(1, y)}${stand}</table></div></section>`;
};
const matchCards = b => { const withCard = (b.matches || []).filter(m => m.full?.length && (b.teams || b.cards)); return withCard.length ? `<h2>Scorekarten</h2>${withCard.map(m => matchCard(m, !!b.cards && !b.teams)).join('')}` : ''; };
const holeTotal = (h, names, title = 'Lochspiel gesamt') => !h?.rows.length ? '' : `<h2>${title}</h2><p class="mute">Jeder Spieler bekommt die Ergebnisse seines Teams. Eine gewonnene Partie bringt 1 Punkt, eine geteilte ½${h.days.length > 1 ? ', die Tage werden addiert' : ''}.</p><table class="rank"><tr><th>Pl.</th><th>Name</th>${h.days.map(n => `<th class="n">${h.days.length > 1 ? `Tag ${n}` : 'Stand'}</th>`).join('')}<th class="n">Punkte</th></tr>
  ${h.rows.map(r => `<tr><td>${place(r)}</td><td><strong>${esc(r.name)}</strong> ${tags(r, names)}</td>${h.days.map(n => `<td class="n">${r.days[n] ? r.days[n].map(m => result(m)).join(', ') : '–'}</td>`).join('')}<td class="n big">${r.thru ? half(r.sort) : '–'}</td></tr>`).join('')}</table>`;
// Flight gegen Flight (flight_board() in lib/rounds.php): jeder Flight ist ein Team, alle Flights gegeneinander
const FLIGHTSCORE = { avg: 'Durchschnitt der Teams bzw. Spieler im Flight', sum: 'Summe aller Ergebnisse im Flight', drop: 'Summe, das schlechteste Ergebnis je Flight ist gestrichen' };
const flightBoard = (c, final, title) => {
  const stroke = c.type === 'stroke', val = v => v === null ? '–' : stroke ? toPar(v) : String(v).replace('.', ','), top = c.teams.filter(t => t.pos === 1);
  return `<h2>${title}</h2>${top.length ? `<div class="winners${final ? ' final' : ''}"><h3>${final ? (top.length > 1 ? 'Siegerflights' : 'Siegerflight') : 'Es führt'}</h3><p>${top.map(t => `${final ? medalIcon(MEDALS[0]) + ' ' : ''}<strong>${esc(t.name)}</strong> ${val(t.value)}`).join('<br>')}</p></div>` : ''}
  <p class="mute">${FLIGHTSCORE[c.score]}, ${stroke ? 'zu Par, weniger ist besser' : 'Stableford-Punkte'}${c.days ? `, Summe aus ${c.days} Tagen` : ''}</p><table class="rank"><tr><th>Pl.</th><th>Flight</th><th class="n">${c.score === 'avg' ? 'Ø' : 'Gesamt'}</th></tr>
  ${c.teams.map(t => `<tr><td>${t.pos ? `<span class="pos${t.pos === 1 ? ' p1' : ''}">${t.pos}</span>` : '–'}</td><td><strong>${esc(t.name)}</strong>${c.days ? '' : `<br><small class="mute">${t.players.map(p => p.dropped ? `<s>${esc(p.name)} ${val(p.value)}</s> (gestrichen)` : `${esc(p.name)} ${val(p.value)}`).join(', ') || 'noch kein Ergebnis'}</small>`}</td><td class="n big">${val(t.value)}</td></tr>`).join('')}</table>`;
};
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
// Vorschläge für Regionen; eigene Regionen kann jeder eintragen, sie erscheinen dann ebenfalls als Vorschlag
const REGIONS = {
  DE: 'Baden-Württemberg, Bayern, Berlin, Brandenburg, Bremen, Hamburg, Hessen, Mecklenburg-Vorpommern, Niedersachsen, Nordrhein-Westfalen, Rheinland-Pfalz, Saarland, Sachsen, Sachsen-Anhalt, Schleswig-Holstein, Thüringen',
  AT: 'Burgenland, Kärnten, Niederösterreich, Oberösterreich, Salzburg, Steiermark, Tirol, Vorarlberg, Wien',
  CH: 'Aargau, Appenzell, Basel, Bern, Freiburg, Genf, Glarus, Graubünden, Jura, Luzern, Neuenburg, Nidwalden, Obwalden, Schaffhausen, Schwyz, Solothurn, St. Gallen, Tessin, Thurgau, Uri, Waadt, Wallis, Zug, Zürich',
  ES: 'Andalusien, Aragonien, Asturien, Balearen, Baskenland, Extremadura, Galicien, Kanarische Inseln, Kantabrien, Kastilien-La Mancha, Kastilien und León, Katalonien, La Rioja, Madrid, Murcia, Navarra, Valencia',
  PT: 'Alentejo, Algarve, Azoren, Centro, Lissabon, Madeira, Norden',
  IT: 'Apulien, Emilia-Romagna, Friaul-Julisch Venetien, Kampanien, Latium, Ligurien, Lombardei, Piemont, Sardinien, Sizilien, Südtirol, Toskana, Umbrien, Venetien',
  FR: 'Auvergne-Rhône-Alpes, Bretagne, Burgund, Elsass, Île-de-France, Korsika, Normandie, Nouvelle-Aquitaine, Okzitanien, Provence-Alpes-Côte d’Azur',
};
const regionsOf = (k, list = []) => [...new Set([...(REGIONS[k]?.split(', ') || []), ...list.filter(c => c.country === k && c.region).map(c => c.region)])].sort((a, b) => a.localeCompare(b, 'de'));
const regionList = (k, list) => `<datalist id="regions">${regionsOf(k, list).map(r => `<option value="${esc(r)}">`).join('')}</datalist>`;
// Plätze eines Landes nach Region: [[Region oder '', [Plätze]], …], ohne Region zuletzt
const byRegion = cs => { const m = new Map(); [...cs].sort((a, b) => (a.region || '\uffff').localeCompare(b.region || '\uffff', 'de') || a.name.localeCompare(b.name, 'de')).forEach(c => { const k = c.region || ''; m.has(k) || m.set(k, []); m.get(k).push(c); }); return [...m]; };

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
  const h = location.hash, link = (to, t, ...on) => `<a href="${to}"${[to, ...on].some(x => h.startsWith(x)) ? ' class="on" aria-current="page"' : ''}>${t}</a>`;
  // HOME: das zuletzt geöffnete Turnier, auch über das Foremat-Logo erreichbar
  const cur = me.role ? load('cur', null) : null, short = t => t.length > 22 ? t.slice(0, 21) + '…' : t;
  $('.brand').href = cur ? '#/turnier/' + cur.id : me.role ? '#/turniere' : '#/';
  $('.brand').title = cur ? 'Zur Turnierseite: ' + cur.name : '';
  const here = cur && ['turnier', 'bearbeiten', 'tag', 'kaderliste', 'startliste', 'druck'].some(x => h === `#/${x}/${cur.id}`);
  const home = cur ? `<a class="home${here ? ' on' : ''}" href="#/turnier/${esc(cur.id)}" title="Zur Turnierseite: ${esc(cur.name)}"${here ? ' aria-current="page"' : ''}><span aria-hidden="true">⌂</span> ${esc(short(cur.name))}</a>` : '';
  $('#nav').innerHTML = home + (me.role === 'admin' ? link('#/admin', 'Admin') : '') + link('#/turniere', 'Turniere', ...(cur ? [] : ['#/turnier', '#/bearbeiten', '#/tag'])) + link('#/neu', 'Turnier / Runde') +
    (me.role === 'admin' ? link('#/plaetze', 'Golfplätze', '#/platz') : link('#/konto', 'Konto')) + (view() ? '<button data-act="viewEnd">Vorschau beenden</button>' : '<button data-act="logout">Abmelden</button>');
  $('#nav').hidden = !me.role;
  // Hinweisband während der Vorschau
  let bar = $('#viewbar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'viewbar'; bar.setAttribute('role', 'status'); document.body.prepend(bar); }
  const v = view();
  bar.hidden = !v;
  bar.innerHTML = v ? `<span><strong>Vorschau:</strong> So sieht es ${esc(v.label)}. Hier wird nichts gespeichert.</span><button data-act="viewEnd">Vorschau beenden</button>` : '';
}
// offen für alle / nur angemeldet / nur Admin
const OPEN = { '': home, anmelden: signIn, registrieren: register, bestaetigen: confirmAccount, melden: report, 'passwort-vergessen': forgot, passwort: newPassword, einladung: invitation, kasse: treasurerPage, admin };
const USER = { turniere: rounds, archiv: archive, neu: roundForm, turnier: roundView, bearbeiten: roundForm, tag: (pg, id) => roundForm(pg, id, true), kopie: (pg, id) => roundForm(pg, id, false, true), konto: account, einzelkarte: einzelCard, startliste: startList, kaderliste: squadList, druck: printView };
const ADMIN = { plaetze: courses, platz: courseForm, spielformen: formatsPage, anlage: facilityForm };
async function route() {
  clearInterval(timer);
  timer = null; S = null; draw.last = null; $('#status').textContent = ''; document.title = 'Foremat';
  // Einladung mit Turnier im Suchteil (?e=CODE): Das Symbol auf dem Home-Bildschirm speichert den Suchteil zuverlässig, den Teil nach dem # oft nicht.
  const pathCode = location.pathname.match(/^\/e\/(\w{4,20})\/?$/)?.[1];
  if (pathCode && !location.hash.startsWith('#/')) { history.replaceState(null, '', `/e/${pathCode}#/einladung/${pathCode}`); return route(); }
  const qCode = new URLSearchParams(location.search).get('e');
  if (qCode && /^\w{4,20}$/.test(qCode) && !location.hash.startsWith('#/')) { history.replaceState(null, '', `${location.pathname}?e=${qCode}#/einladung/${qCode}`); return route(); }
  const [, hA = '', hB = ''] = location.hash.split('/');
  if (hA === 'einladung' && /^\w{4,20}$/.test(hB) && !location.search && !location.pathname.startsWith('/e/')) history.replaceState(null, '', `${location.pathname}?e=${hB}${location.hash}`);
  acts = { logout: async () => { try { await post('logout'); } catch { /* Abmelden klappt auch ohne Server */ } localStorage.removeItem('token'); localStorage.removeItem('cur'); me = {}; go('#/'); }, again: route,
    viewEnd: () => { const back = view()?.back || '#/admin'; viewSet(null); location.hash === back ? route() : go(back); } };
  // Symbol auf dem Home-Bildschirm ohne Adresse (z. B. nur foremat.de): zuletzt geöffnetes Turnier, das die App auf diesem Gerät gemerkt hat
  const last = localStorage.getItem('foremat:last');
  if (['', '#', '#/'].includes(location.hash) && last && (navigator.standalone || matchMedia('(display-mode: standalone)').matches)) { location.hash = last; return; }
  const id = ++page, [, a = '', b = '', c = ''] = location.hash.split('/');
  if (['einladung', 'live', 'gesamt', 'turnier', 'f'].includes(a) && b) localStorage.setItem('foremat:last', location.hash); // die App merkt sich, was zuletzt offen war
  if (a === 'admin' && view()) viewSet(null); // zurück im Admin-Bereich: Vorschau aus
  scrollTo(0, 0);
  nav();
  homeIcon(null);
  if (!['f', 'live', 'gesamt', 'druck', 'einladung', 'turnier', 'startliste', 'kaderliste'].includes(a)) Theme.apply(null); // Turnierseiten setzen ihre Farben selbst
  if (a === 'f' || a === 'live') return live(decodeURIComponent(b).toUpperCase(), id, c, a === 'f');
  if (a === 'gesamt') return totalView(id, decodeURIComponent(b).toUpperCase());
  app.innerHTML = '<p class="mute">Wird geladen …</p>';
  try {
    me = await api('me');
    if (id !== page) return;
    nav();
    if (Object.hasOwn(OPEN, a)) return await OPEN[a](id, b, c);
    if (!me.role) return signIn();
    if (me.profile?.terms === false && a !== 'konto' && USER[a]) return askTerms();
    const v = USER[a] || (me.role === 'admin' && ADMIN[a]) || home;
    await v(id, b);
  } catch (e) {
    if (e.status === 404 && load('cur', null)?.id === b) { localStorage.removeItem('cur'); nav(); } // Turnier gibt es nicht mehr
    if (id === page) app.innerHTML = `<div class="note">${esc(e.message)}</div><button data-act="again">Erneut versuchen</button>`;
  }
}

// ---------- Golfplätze ----------
// Ergebnis der Platzprüfung (lib/courses.php course_check): Fehler zuerst, dann Hinweise zum Prüfen, dann Infos
const CHECK = { error: ['Fehler', '✗'], warn: ['Bitte prüfen', '!'], info: ['Info', 'i'] };
const checkList = (list, prefix = '') => list.slice().sort((a, b) => Object.keys(CHECK).indexOf(a.level) - Object.keys(CHECK).indexOf(b.level))
  .map(x => `<li class="ck ${x.level}"><b aria-hidden="true">${CHECK[x.level][1]}</b><span><span class="sr">${CHECK[x.level][0]}: </span>${prefix ? `<strong>${esc(prefix)}:</strong> ` : ''}${esc(x.text)}</span></li>`).join('');
const checkBadge = list => {
  const n = l => list.filter(x => x.level === l).length;
  return n('error') ? `<span class="badge error">✗ ${n('error')} ${n('error') === 1 ? 'Fehler' : 'Fehler'}</span>` : n('warn') ? `<span class="badge warn">! ${n('warn')} zu prüfen</span>` : `<span class="badge ok">✓ geprüft${n('info') ? `, ${n('info')} Info` : ''}</span>`;
};
// Übersicht: Land → Region → Platz, zugeklappt, mit Suche. Runden einer 3 × 9-Loch-Anlage stehen zusammen in einer Karte.
let courseOpen = null, courseChecks = null; // aufgeklappte Länder und Regionen bleiben beim Zurückkehren offen
async function courses(pg) {
  const list = await api('courses');
  if (pg !== page) return;
  const have = COUNTRIES.filter(k => list.some(c => c.country === k));
  courseOpen ||= new Set(have.length === 1 ? have : []);
  const info = c => `${c.holes.length} Löcher, Par ${c.holes.reduce((s, h) => s + h.par, 0)}`;
  const result = cs => { // Prüfergebnis einer Karte; bei Anlagen alle Runden zusammen
    if (!courseChecks) return '';
    const list = cs.flatMap(c => (courseChecks[c.id] || []).map(x => ({ ...x, round: c.group ? 'Platz ' + (c.combo.length === 2 ? c.combo[0] + '+' + c.combo[1] : c.combo) : '' })));
    return list.length ? `<details class="check"><summary>${checkBadge(list)}</summary><ul class="cklist">${list.map(x => checkList([x], x.round)).join('')}</ul></details>` : `<p>${checkBadge([])}</p>`;
  };
  const markBtn = cs => { // Admin markiert Plätze für den Export (Konto → Golfplätze herunterladen)
    if (me.role !== 'admin') return '';
    const on = cs.every(c => c.merken);
    return `<button class="sec" data-act="markCourse" data-ids="${cs.map(c => esc(c.id)).join(',')}" data-on="${on ? 0 : 1}">${on ? '✓ Für Export markiert' : 'Für Export markieren'}</button>`;
  };
  const card = cs => {
    const c = cs[0];
    if (c.group) return `<div class="card"><div class="row between"><h3>${esc(c.group)}</h3><span class="row">${markBtn(cs)}<a class="btn sec" href="#/anlage/${encodeURIComponent(c.group)}">Anlage bearbeiten</a></span></div>
      <ul class="rounds">${cs.sort((a, b) => a.combo.length - b.combo.length || a.combo.localeCompare(b.combo)).map(r => `<li><a href="#/platz/${esc(r.id)}">Platz ${esc(r.combo.length === 2 ? r.combo[0] + '+' + r.combo[1] : r.combo)}</a> <span class="mute">${info(r)}</span></li>`).join('')}</ul>
      <span class="mute">${c.tees.map(t => teeLabel(teeTitle(t))).join(', ')}</span>${result(cs)}</div>`;
    return `<div class="card"><div class="row between"><div><h3>${esc(c.name)}</h3><span class="mute">${info(c)}, ${c.tees.map(t => teeLabel(teeTitle(t)) + (t.table.length ? ' (mit Tabelle)' : '')).join(', ')}</span></div><span class="row">${markBtn(cs)}<a class="btn sec" href="#/platz/${esc(c.id)}">Bearbeiten</a></span></div>${result(cs)}</div>`;
  };
  const cards = cs => { const g = new Map(); cs.forEach(c => { const k = c.group ? 'g:' + c.group : c.id; g.has(k) || g.set(k, []); g.get(k).push(c); }); return [...g.values()].map(card).join(''); };
  const count = cs => { const n = new Set(cs.map(c => c.group ? 'g:' + c.group : c.id)).size; return `${n} ${n === 1 ? 'Platz' : 'Plätze'}`; };
  const body = q => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = c => words.every(w => [c.name, c.group, c.region, country(c.country)].some(x => x?.toLowerCase().includes(w)));
    const shown = list.filter(hit);
    if (!shown.length) return `<p>${list.length ? 'Kein Platz passt zur Suche.' : 'Noch keine Plätze.'}</p>`;
    return have.filter(k => shown.some(c => c.country === k)).map(k => {
      const cs = shown.filter(c => c.country === k), regs = byRegion(cs), flat = regs.length === 1 && !regs[0][0];
      const sum = cs => courseChecks ? ' ' + checkBadge(cs.flatMap(c => courseChecks[c.id] || [])) : '';
      return `<details class="land" data-key="${k}"${words.length || courseOpen.has(k) ? ' open' : ''}><summary><strong>${esc(country(k))}</strong> <span class="mute">${count(cs)}</span>${sum(cs)}</summary>
      ${flat ? cards(cs) : regs.map(([r, rc]) => `<details class="region" data-key="${k}/${esc(r)}"${words.length || courseOpen.has(k + '/' + r) ? ' open' : ''}><summary>${r ? esc(r) : 'Ohne Region'} <span class="mute">${count(rc)}</span>${sum(rc)}</summary>${cards(rc)}</details>`).join('')}</details>`;
    }).join('');
  };
  draw(`<h1>Golfplätze</h1><p class="row"><a class="btn" href="#/platz/neu">Golfplatz anlegen</a><a class="btn sec" href="#/anlage/neu">3 × 9-Loch-Anlage anlegen</a>${list.length ? '<button class="sec" data-act="checkAll" data-wait>Alle Plätze prüfen</button>' : ''}</p>
  ${courseChecks ? `<p class="mute">Prüfung: ${checkBadge(Object.values(courseChecks).flat())} Geprüft werden Par und Stroke Index, Course Rating und Slope, die Vorgabentabelle (Lücken, Überschneidungen, Abgleich mit der WHS-Formel), Längen und bei 3 × 9-Loch-Anlagen die Runden untereinander.</p>` : ''}
  ${list.length > 3 ? `<label>Suchen<input type="search" id="courseFind" placeholder="Name, Region oder Land" autocomplete="off"></label>` : ''}<div id="courseList">${body('')}</div>`);
  const box = document.getElementById('courseList');
  acts.checkAll = async () => { courseChecks = await api('courses/alle/check'); courses(pg); };
  acts.markCourse = async b => { const on = b.dataset.on === '1'; for (const id of b.dataset.ids.split(',')) await api(`courses/${id}/merken`, { method: 'POST', body: { on } }); toast(on ? 'Für den Export markiert.' : 'Markierung entfernt.'); courses(page); };
  document.getElementById('courseFind')?.addEventListener('input', e => { box.innerHTML = body(e.target.value); });
  box.addEventListener('toggle', e => { const k = e.target.dataset?.key; if (k && !document.getElementById('courseFind')?.value) e.target.open ? courseOpen.add(k) : courseOpen.delete(k); }, true);
}
const isDemo = c => c.id === 'demo' && c.name.startsWith('Beispielplatz'); // wie is_demo() in lib/courses.php
const newTee = (n, o = {}) => ({ id: uid(), name: '', gender: '', cr: '', slope: '', par: '', lengths: Array(n).fill(''), table: [], ...o });
const teeState = (t, n) => newTee(n, { id: t.id || uid(), name: t.name, gender: t.gender || '', cr: dec(t.cr), slope: t.slope ?? '', par: t.par ?? '',
  lengths: t.lengths?.length === n ? [...t.lengths] : Array(n).fill(''), table: (t.table || []).map(r => ({ from: hcp(r.from), to: hcp(r.to), ch: hcp(r.ch) })) });
const teeTitle = t => (t.name || 'Abschlag') + (t.gender === 'M' ? ' Herren' : t.gender === 'W' ? ' Damen' : '');
// Farbe eines Abschlags aus seinem Namen (Gelb, Rot, Blau …): kleiner Punkt im Text, Emoji in Auswahllisten
const TEE_COLORS = [['gelb|yellow', '#f5c400', '🟡'], ['rot|red', '#d32f2f', '🔴'], ['blau|blue', '#1565c0', '🔵'], ['weiß|weiss|white', '#ffffff', '⚪'], ['schwarz|black', '#111111', '⚫'],
  ['grün|gruen|green', '#2e7d32', '🟢'], ['orange', '#ef6c00', '🟠'], ['gold', '#c9a227', '🟡'], ['silber|silver|grau|grey|gray', '#9e9e9e', '⚪'], ['lila|violett|purple', '#6a1b9a', '🟣'], ['braun|brown', '#795548', '🟤'], ['pink|rosa', '#e91e63', '🔴']]
  .map(([w, c, e]) => [new RegExp(`(^|[^a-zäöüß])(${w})($|[^a-zäöüß])`, 'i'), c, e]);
const teeColor = name => TEE_COLORS.find(([re]) => re.test(name || '')) || null;
const teeDot = name => { const c = teeColor(name); return c ? `<span class="tdot" style="background:${c[1]}" aria-hidden="true"></span>` : ''; };
const teeLabel = name => teeDot(name) + esc(name); // Punkt und Name, für HTML
const teeEmoji = name => { const c = teeColor(name); return c ? c[2] + ' ' : ''; };

async function courseForm(pg, id) {
  const isNew = id === 'neu';
  let all = [];
  if (isNew) { all = await api('courses'); if (pg !== page) return; }
  if (isNew) S = { name: '', country: 'DE', unit: 'm', holes: Array.from({ length: 18 }, () => ({ par: '', si: '' })), tees: [newTee(18, { name: 'Gelb', gender: 'M' }), newTee(18, { name: 'Rot', gender: 'W' })] };
  else {
    const c = (all = await api('courses')).find(c => c.id === id);
    if (pg !== page) return;
    if (!c) throw new Error('Platz nicht gefunden.');
    S = { ...c, tees: c.tees.map(t => teeState(t, c.holes.length)) };
  }
  const n = () => S.holes.length, parSum = () => S.holes.reduce((s, h) => s + (+h.par || 0), 0);
  const types = 'application/pdf,image/*', pick = `PDF${me.claude ? ' oder Foto' : ''} wählen`;

  // Stand je Auswahlfeld: grüner Haken, gelbes Ausrufezeichen (unvollständig) oder rotes Kreuz
  const fileState = key => { const f = S.files?.[key]; return f ? `<p class="file ${f.state}" role="status"><b aria-hidden="true">${{ ok: '✓', part: '!', bad: '✗', wait: '…' }[f.state]}</b><span><strong>${{ ok: 'Gelesen', part: 'Teilweise gelesen', bad: 'Nicht gelesen', wait: 'Wird gelesen' }[f.state]}</strong>${f.text ? ': ' + esc(f.text) : ''}<br><small>${esc(f.name)}</small></span></p>` : ''; };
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
  <div class="grid"><div class="card sand"><h3>1. Scorekarte</h3><p>Löcher, Par, Stroke Index, Längen und Abschläge.</p><label>${pick}<input type="file" data-change="scorecard" accept="${types},.csv,text/csv"></label>${fileState('scorecard')}</div>
  <div class="card sand"><h3>2. Spielvorgaben</h3><p>Tabelle mit Course Handicap je Index und Abschlag, auch als CSV. Gibt es getrennte Dateien, lade beide nacheinander.</p>${[['', 'Herren und Damen in einer Datei'], ['M', 'Nur Herren'], ['W', 'Nur Damen']].map(([g, t]) => `<label>${t}<input type="file" data-change="handicap" data-g="${g}" accept="${types},.csv,text/csv"></label>${fileState('handicap' + g)}`).join('')}</div></div>
  <p class="mute">${me.claude ? 'Scans, Fotos und schwer lesbare PDFs werden zum Auslesen an Claude (Anthropic) übertragen.' : 'Nach dem Auswählen liest Foremat die Datei sofort und füllt die Felder unten aus. Das klappt mit PDFs, in denen sich der Text markieren lässt. Für Scans und Fotos braucht Foremat einen Claude-Zugang (siehe LIESMICH).'}</p>
  ${S.notes ? `<div class="note" id="notes" role="status"><strong>${esc(S.notes.title)}</strong>${S.notes.list.length ? `<ul>${S.notes.list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${S.notes.lines?.length ? `<details><summary>Erkannter Text aus der Datei</summary><pre>${esc(S.notes.lines.join('\n'))}</pre></details>` : ''}</div>` : ''}
  <h2>Platz</h2><div class="grid"><label>Name<input data-b="name" value="${esc(S.name)}"></label>
  <label>Land<select data-b="country" data-change="regionList">${COUNTRIES.map(c => opt(c, country(c), S.country)).join('')}</select></label>
  <label>Region<input data-b="region" list="regions" value="${esc(S.region || '')}" placeholder="z. B. Hessen, Andalusien" autocomplete="off"></label>${regionList(S.country, all)}
  <label>Löcher<select data-change="count">${opt(18, '18', n())}${opt(9, '9', n())}</select></label>
  <label>Längen in<select data-b="unit">${opt('m', 'Meter', S.unit)}${opt('yd', 'Yards', S.unit)}</select></label></div>
  <h2>Abschläge und Spielvorgaben</h2>${S.tees.map(teeCard).join('')}<button class="sec" data-act="addTee">Abschlag hinzufügen</button>
  <h2>Löcher</h2><div class="scroll"><table class="edit"><tr><th>Loch</th><th>Par</th><th>Stroke Index</th>${S.tees.map((t, i) => `<th data-th="${i}">${esc(teeTitle(t))}</th>`).join('')}</tr>
  ${S.holes.map((h, i) => `<tr><td>${i + 1}</td><td><input aria-label="Par Loch ${i + 1}" inputmode="numeric" data-b="holes.${i}.par" value="${esc(h.par)}"></td><td><input aria-label="Stroke Index Loch ${i + 1}" inputmode="numeric" data-b="holes.${i}.si" value="${esc(h.si)}"></td>${S.tees.map((t, k) => `<td><input aria-label="Länge Loch ${i + 1}, ${esc(teeTitle(t))}" inputmode="numeric" data-b="tees.${k}.lengths.${i}" value="${esc(t.lengths[i])}"></td>`).join('')}</tr>`).join('')}</table></div><p class="mute">Längen sind freiwillig.</p>
  ${S.check ? `<div class="note" id="check" role="status"><strong>Platzprüfung: ${S.check.length ? checkBadge(S.check) : '✓ keine Auffälligkeiten'}</strong>${S.check.length ? `<ul class="cklist">${checkList(S.check)}</ul>` : ''}<p class="mute">Geprüft ist der Stand im Formular, auch wenn er noch nicht gespeichert ist.</p></div>` : ''}
  <div class="row"><button data-act="save" data-wait>Golfplatz speichern</button><button class="sec" data-act="check" data-wait>Platz prüfen</button><a class="btn sec" href="#/plaetze">Abbrechen</a>${isNew ? '' : '<button class="del" data-act="remove">Golfplatz löschen</button>'}</div>`);
  // merkt sich vor dem Neuzeichnen, welche Tabellen aufgeklappt sind
  const keep = () => app.querySelectorAll('details[data-i]').forEach(d => { if (S.tees[d.dataset.i]) S.tees[d.dataset.i].open = d.open; });
  const edit = fn => b => { keep(); fn(b); show(); };

  async function upload(el, kind, apply) {
    if (!el.files[0]) return;
    const tees = S.tees.map(t => ({ id: t.id, name: t.name, gender: t.gender || null, cr: num(t.cr) || 0, slope: num(t.slope) || 0, par: num(t.par) || parSum() || 72 }));
    const ask = me.claude && (file => { const f = new FormData(); f.append('file', file); return api('import/' + kind, { method: 'POST', body: f }); });
    const name = el.files[0].name, key = kind + (el.dataset.g || ''), mark = (state, text = '') => { S.files = { ...S.files, [key]: { name, state, text } }; };
    mark('wait');
    keep();
    S.notes = { title: `„${name}“ wird gelesen …`, list: [] };
    const job = Importer.run(kind, el.files[0], tees, n(), ask, el.dataset.g, S.combo || Importer.nameCombo(S.name));
    show();
    $('#notes').scrollIntoView({ block: 'center' });
    app.querySelectorAll('input[type=file]').forEach(x => x.disabled = true);
    try { const d = await job; if (pg !== page) return; keep(); apply(d);
      const count = (k, one, many) => `${k} ${k === 1 ? one : many}`;
      if (kind === 'scorecard') mark(d.holes.every(h => h.par && h.si) && d.tees.length ? 'ok' : 'part', `${count(d.holes.length, 'Loch', 'Löcher')}, ${count(d.tees.length, 'Abschlag', 'Abschläge')}`);
      else mark(d.tables.every(t => t.rows.length || (t.cr && t.slope)) ? 'ok' : 'part', d.tables.map(t => `${teeTitle(t)} (${t.rows.length ? t.rows.length + ' Zeilen' : 'nur CR und Slope'})`).join(', '));
      S.notes.title = `„${name}“: ${S.notes.title}`; S.notes.lines = d.lines; }
    catch (e) { if (pg !== page) return; keep(); mark('bad'); S.notes = { title: `„${name}“ wurde nicht eingelesen. ${e.message}`, list: [], lines: e.lines }; }
    draw.last = null;
    show();
    $('#notes').scrollIntoView({ block: 'center' });
  }

  // Daten des Formulars für Speichern und Prüfen
  const bodyOf = () => {
    const row = r => { const a = num(r.from), b = num(r.to), ok = a !== null && b !== null; return { from: ok ? Math.min(a, b) : a, to: ok ? Math.max(a, b) : b, ch: num(r.ch) }; };
    return { name: S.name.trim(), country: S.country, region: (S.region || '').trim(), unit: S.unit, ...(S.group ? { group: S.group, combo: S.combo } : {}), holes: S.holes.map(h => ({ par: num(h.par), si: num(h.si) })),
        tees: S.tees.map(t => ({ id: t.id, name: t.name.trim(), gender: t.gender || null, cr: num(t.cr), slope: num(t.slope), par: num(t.par) ?? parSum(),
          lengths: t.lengths.some(x => x !== '') ? t.lengths.map(num) : [], table: t.table.filter(r => r.from + r.to + r.ch !== '').map(row) })) };
  };
  Object.assign(acts, {
    regionList: el => { document.getElementById('regions').outerHTML = regionList(el.value, all); },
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
      const notes = [...d.notes];
      if (d.tees.length) {
        // schon eingelesene Vorgaben behalten, egal in welcher Reihenfolge die Dateien kommen
        const rated = old.filter(o => o.cr || o.table.length), used = new Set(), one = (list, g) => g && list.filter(x => x.gender === g).length === 1;
        S.tees = d.tees.flatMap(t => {
          const s = teeState(t, k);
          let m = rated.filter(o => o.name.toLowerCase() === t.name.toLowerCase() && (!t.gender || !o.gender || o.gender === t.gender));
          if (!m.length && one(d.tees, t.gender) && one(rated, t.gender)) m = rated.filter(o => o.gender === t.gender);
          m.forEach(o => used.add(o));
          return m.length ? m.map(o => ({ ...s, id: o.id, name: o.name, gender: o.gender || s.gender, table: o.table, cr: o.cr || s.cr, slope: o.slope || s.slope, par: o.par || s.par, lengths: [...s.lengths] })) : [s];
        });
        rated.filter(o => !used.has(o)).forEach(o => { S.tees.push({ ...o, lengths: o.lengths.length === k ? o.lengths : Array(k).fill('') }); notes.push(`${teeTitle(o)} steht nicht auf der Scorekarte und wurde behalten.`); });
        if (S.tees.every(t => t.cr && t.slope)) notes.splice(0, notes.length, ...notes.filter(x => !x.startsWith('Course Rating')));
      }
      else S.tees.forEach(t => t.lengths = Array(k).fill(''));
      S.notes = { title: 'Scorekarte eingelesen. Bitte prüfe die Werte und das Land, bevor du speicherst.', list: notes };
    }),
    handicap: el => upload(el, 'handicap', d => {
      const list = [...(d.fixed || []), ...d.notes], claimed = new Set();
      const [club, ...sub] = S.name.split(', ');
      if (d.name && (!S.name || (d.name !== club && d.name.includes(club)))) S.name = [d.name, ...sub].join(', ');
      if (d.other) list.push('Die Datei enthält auch oder nur Vorgaben für das andere Geschlecht. Es gelten die Angaben aus der Datei.');
      d.tables.forEach(x => {
        let t = S.tees.find(t => t.id === x.match);
        // Auf der Scorekarte steht eine Farbe oft nur einmal, in der Tabelle aber für Herren und Damen: dann Abschlag verdoppeln
        if (t && claimed.has(t)) { const twin = { ...t, id: uid(), gender: x.gender || '', lengths: [...t.lengths], table: [] }; S.tees.splice(S.tees.indexOf(t) + 1, 0, twin); t = twin; }
        if (t && !t.gender) t.gender = x.gender || '';
        if (t && x.rename) t.name = x.name;
        const same = !t && S.tees.find(o => o.name.toLowerCase() === x.name.toLowerCase()); // gleiche Farbe für das andere Geschlecht: Längen übernehmen
        if (same) { t = newTee(n(), { name: same.name, gender: x.gender || '', lengths: [...same.lengths] }); S.tees.splice(S.tees.indexOf(same) + 1, 0, t); }
        if (!t) { t = newTee(n(), { name: x.name, gender: x.gender || '' }); S.tees.push(t); list.push(`${x.name}: Es gab keinen passenden Abschlag, deshalb wurde er neu angelegt.`); }
        claimed.add(t);
        if (x.cr) t.cr = dec(x.cr);
        if (x.slope) t.slope = x.slope;
        if (x.par) t.par = x.par;
        if (x.rows.length) t.table = x.rows.map(r => ({ from: hcp(r.hi_from), to: hcp(r.hi_to), ch: hcp(r.ch) }));
      });
      S.notes = { title: `Spielvorgaben für ${d.tables.length} ${d.tables.length === 1 ? 'Abschlag' : 'Abschläge'} eingelesen. Bitte prüfe die Werte, bevor du speicherst.`, list };
    }),
    check: async () => {
      keep();
      S.check = await api(`courses/${isNew ? 'neu' : id}/check`, { method: 'POST', body: bodyOf() });
      show();
      document.getElementById('check')?.scrollIntoView({ block: 'center' });
    },
    save: async () => {
      await api(isNew ? 'courses' : 'courses/' + id, { method: isNew ? 'POST' : 'PUT', body: bodyOf() });
      location.hash = '#/plaetze';
    },
    remove: async () => { if (confirm(`„${S.name}“ löschen? Bereits angelegte Turniere bleiben erhalten.`)) { await api('courses/' + id, { method: 'DELETE' }); location.hash = '#/plaetze'; } },
  });
  show();
}

navigator.serviceWorker?.addEventListener('message', e => { if (typeof e.data?.open === 'string') go(e.data.open); }); // angetippte Push-Nachricht
addEventListener('hashchange', route);
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
route();

// Einzelmatch: Tabellen für Statistik (Putts, Bunker, Strafen) und Gesamtwertung. Nur eingetragene Werte, sonst „–“.
const statTable = rows => !rows?.length ? '' : `<h2>Statistik</h2><table class="rank"><tr><th>Name</th><th class="n">Löcher</th><th class="n">Putts</th><th class="n">Bunker</th><th class="n">Straf</th></tr>${rows.map(r => `<tr><td><strong>${esc(r.name)}</strong></td><td class="n">${r.holes}</td><td class="n">${r.holes ? r.putts : '–'}</td><td class="n">${r.holes ? r.bunker : '–'}</td><td class="n">${r.holes ? r.pen : '–'}</td></tr>`).join('')}</table>`;
const einzelTable = rows => !rows?.length ? '' : `<h2>Einzelmatch</h2><p class="mute">Brutto in Stableford-Punkten (Par 2, Birdie 3, Bogey 1, schlechter 0), Netto nach Vorgabe.</p><table class="rank"><tr><th>Name</th><th class="n">Tage</th><th class="n">Brutto</th><th class="n">Netto</th><th class="n">Putts</th><th class="n">Bunker</th><th class="n">Straf</th></tr>${rows.map(r => `<tr><td><strong>${esc(r.name)}</strong></td><td class="n">${r.days}</td><td class="n big">${r.brutto}</td><td class="n big">${r.netto}</td><td class="n">${r.holes ? r.putts : '–'}</td><td class="n">${r.holes ? r.bunker : '–'}</td><td class="n">${r.holes ? r.pen : '–'}</td></tr>`).join('')}</table>`;

// Button Aktualisieren: lädt die Seite mit den aktuellen Daten neu, ohne die App zu schließen
$('#refresh').onclick = () => { toast('Wird aktualisiert …'); route(); };
