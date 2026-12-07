'use strict';
// Druckansicht: Tageswertungen und Gesamtwertung auf A4, zum Drucken oder Speichern als PDF. Nutzt die Helfer aus app.js.
async function printView(pg, code) {
  const now = new Date().toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  let total, days;
  try {
    total = await api('total/' + code);
    days = await Promise.all(total.days.filter(d => d.state !== 'draft').map(async d => ({ ...d, st: await api('live/' + d.code) })));
  } catch (e) { if (pg === page) app.innerHTML = `<div class="note">${esc(e.message)}</div><button data-act="again">Erneut versuchen</button>`; return; }
  if (pg !== page) return;
  const many = total.days.length > 1, pick = new Set([...days.map(d => d.id), ...(many && (total.netto || total.brutto) ? ['total'] : [])]);
  Theme.apply(total.theme);

  const table = (head, rows) => `<table class="rank"><thead><tr>${head.map(([t, n]) => `<th${n ? ' class="n"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${head[i][1] ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const classes = (title, rows, groups, head, row, pick = () => new Map()) => byClass(rows, groups).map(([t, list, won = pick(list)]) => `<section><h3>${groups && t ? esc(t) : title + (t ? ', ' + esc(t) : '')}</h3>${table(head, list.map(r => row(r, medalIcon(won.get(r)))))}</section>`).join('');
  const sheet = (title, sub, final, host, body) => `<article class="sheet"><header class="sheethead"><div><h1>${esc(total.name)}</h1><h2>${title}</h2><p>${sub}<br>${final ? 'Endstand' : 'Zwischenstand'}, erstellt am ${esc(now)}${host ? `<br>Organisator: ${esc(host.name)}` : ''}</p></div>${logoImg(total.logo)}</header>${body}</article>`;

  function dayBody(st) {
    const b = st.board;
    if (b.type === 'match') return table([['Flight'], ['Team / Spieler'], ['Ergebnis'], ['Team / Spieler'], ['Löcher', 1]], b.matches.map(m => [m.flight, m.leader > 0 ? `<strong>${esc(m.a)}</strong>` : esc(m.a), `<strong>${m.leader > 0 ? '‹ ' : ''}${esc(m.status)}${m.leader < 0 ? ' ›' : ''}</strong>`, m.leader < 0 ? `<strong>${esc(m.b)}</strong>` : esc(m.b), m.thru]));
    const side = (key, title) => {
      if (!b[key]) return '';
      const skins = b.type === 'skins', stroke = ((key === 'brutto' && b.grossType) || b.type) === 'stroke';
      return classes(title, skins ? b[key].rows : b[key], key === 'netto' && st.groups,
        [['Pl.'], ['Name'], ['Flight', 1], ...(key === 'netto' ? [['Vorgabe', 1]] : []), ['Löcher', 1], ...(stroke ? [['zu Par', 1]] : []), [stroke ? 'Schläge' : skins ? 'Skins' : 'Punkte', 1]],
        (r, medal) => [place(r), `<strong>${esc(r.name)}</strong> ${medal}`, r.flight, ...(key === 'netto' ? [esc(r.ph)] : []), r.thru || '–', ...(stroke ? [r.thru && !r.nr ? parMark(r.toPar) : '–'] : []), `<strong>${r.nr ? 'gestr.' : !r.thru ? '–' : stroke ? r.total : r.points}</strong>`], !st.single ? undefined : key === 'netto' ? medals : gold);
    };
    const typeOf = k => (k === 'brutto' && b.grossType) || b.type;
    return (st.single ? winners(b, st.groups, st.finished, r => typeOf(b.brutto?.includes(r) ? 'brutto' : 'netto') === 'stroke' ? shots(r.total, r.toPar) : r.points, st.noDouble) : '') + side('brutto', 'Brutto') + side('netto', 'Netto') + tieNote(st.tiebreak);
  }
  function totalBody() {
    const sum = r => shots(Object.values(r.shots).reduce((a, b) => a + b, 0), r.sort), isStroke = k => total[k].type === 'stroke';
    const side = (key, title) => {
      const b = total[key];
      if (!b) return '';
      return classes(title, b.rows, key === 'netto' && total.groups, [['Pl.'], ['Name'], ...b.days.map(n => ['Tag ' + n, 1]), ['Gesamt', 1]],
        (r, medal) => [place(r), `<strong>${esc(r.name)}</strong> ${medal}`, ...b.days.map(n => r.days[n] === undefined ? '–' : r.days[n] === null ? 'gestr.' : isStroke(key) ? r.shots[n] : r.days[n]), `<strong>${!r.thru || r.nr ? '–' : isStroke(key) ? sum(r) : r.sort}</strong>`], key === 'netto' ? medals : gold);
    };
    return winners(total, total.groups, total.state === 'done', r => isStroke(total.brutto?.rows.includes(r) ? 'brutto' : 'netto') ? sum(r) : r.sort, total.noDouble) + side('brutto', 'Brutto gesamt') + side('netto', 'Netto gesamt') + tieNote(total.tiebreak);
  }

  function show() {
    const box = (id, t) => `<label class="check"><input type="checkbox" data-change="pick" data-id="${id}"${pick.has(id) ? ' checked' : ''}><span>${t}</span></label>`;
    draw(`<div class="noprint"><h1>PDF und Drucken</h1>${days.length ? `${many ? `<div class="card sand"><h3>Was soll enthalten sein?</h3>${days.map(d => box(d.id, `Tageswertung Tag ${d.nr}, ${fdate(d.date)}, ${esc(d.course)}`)).join('')}${total.netto || total.brutto ? box('total', 'Gesamtwertung') : ''}</div>` : ''}
      <div class="row"><button data-act="print"${pick.size ? '' : ' disabled'}>Als PDF speichern oder drucken</button><a class="btn sec" href="#/live/${esc(code)}/tag">Zurück zur Rangliste</a></div>
      <p class="mute" style="margin-top:12px">Es öffnet sich der Druckdialog. Wähle dort als Drucker „Als PDF speichern“ oder deinen Drucker. Auf dem iPhone tippst du in der Vorschau auf Teilen und dann auf „In Dateien sichern“.</p><h2>Vorschau</h2>` : '<p>Es gibt noch keine Ergebnisse. Sobald das Turnier gestartet ist, kannst du die Ranglisten hier speichern und drucken.</p>'}</div>
    ${pick.has('total') ? sheet('Gesamtwertung', `${fdate(total.days[0].date)} bis ${fdate(total.days.at(-1).date)}, ${total.days.length} Tage`, total.state === 'done', total.host, totalBody()) : ''}
    ${days.filter(d => pick.has(d.id)).map(d => sheet(many ? `Tageswertung Tag ${d.nr}` : 'Ergebnisse', `${fdate(d.date)}, ${esc(d.course)}, ${esc(d.st.format)}`, d.st.finished, d.st.host, dayBody(d.st))).join('')}`);
  }
  Object.assign(acts, {
    pick: el => { pick[el.checked ? 'add' : 'delete'](el.dataset.id); show(); },
    print: async () => {
      // der Seitentitel wird zum vorgeschlagenen Dateinamen
      document.title = `${total.name} ${pick.size === 1 && pick.has('total') ? 'Gesamtwertung' : 'Ergebnisse'}`.replace(/[\\/:*?"<>|]/g, ' ');
      await Promise.all([...app.querySelectorAll('.sheet img')].map(i => i.decode().catch(() => {})));
      window.print();
    },
  });
  show();
}
