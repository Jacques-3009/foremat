"""Teamwertung: alle Teilnehmer in 2 oder 3 Teams, nach HCPI hin und zurück verteilt; Durchschnitt, Summe oder Summe ohne schlechtestes Ergebnis.
Für alle Spielformen, mehrtägige Turniere (Gesamtwertung, später dazukommende Spieler). Braucht einen frischen Testserver mit PIN 1234test:
  FOREMAT_DATA=<ordner> php -S 127.0.0.1:8012 -t web
  python tests/teamcup_test.py"""
import json, random, sys, urllib.error, urllib.request
from decimal import Decimal, ROUND_HALF_UP

B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8012') + '/api.php?p='
PIN = sys.argv[2] if len(sys.argv) > 2 else '1234test'


def call(p, b=None, t='', m=None):
    r = urllib.request.Request(B + p + (f'&m={m}' if m else ''), data=None if b is None else json.dumps(b).encode(), headers={'X-Token': t})
    try:
        return json.load(urllib.request.urlopen(r))
    except urllib.error.HTTPError as e:
        return {'ERR': e.code, **json.load(e)}


fails = []
def check(ok, *what):
    if not ok: fails.append(what)


def expect(c, score):
    """Teamwerte aus den Spielerwerten nachrechnen"""
    low = c['type'] == 'stroke'
    for t in c['teams']:
        v = [p['value'] for p in t['players'] if p['value'] is not None]
        if score == 'drop' and len(v) > 1: v.remove(max(v) if low else min(v))
        want = None if not v else float((Decimal(sum(v)) / len(v)).quantize(Decimal('0.1'), ROUND_HALF_UP)) if score == 'avg' else sum(v)  # kaufmännisch runden wie PHP
        if t['value'] != want: return f"{t['name']}: {t['value']} statt {want}"
        if score == 'drop' and sum(p['dropped'] for p in t['players']) != (1 if len([p for p in t['players'] if p['value'] is not None]) > 1 else 0): return 'gestrichen falsch'
    vals = [t['value'] for t in c['teams'] if t['value'] is not None]
    if vals != sorted(vals, reverse=not low): return 'Reihenfolge'
    return None


A = call('login', {'pin': PIN})['token']
FMT = call('me')['formats']
demo = [c for c in call('courses', t=A) if c['id'] == 'demo'][0]
cid = call('courses', dict(demo, name='Teamplatz'), A)['id']
HI = [4.0, 6.0, 9.0, 11.0, 13.0, 15.0, 17.0, 19.0, 21.0, 24.0, 28.0, 33.0]
SNAKE = {3: [0, 1, 2, 2, 1, 0, 0, 1, 2, 2, 1, 0], 2: [0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0]}
CASES = [('both', {}), ('brutto', {}), ('stableford', {}), ('aggregate', {}), ('bestball', {'teamSize': 2}), ('bestball', {'teamSize': 4}), ('fourball', {}), ('fourball', {'scoring': 'match'}),
         ('greensome', {}), ('foursomes', {}), ('scramble', {'teamSize': 2}), ('scramble', {'teamSize': 4}), ('multi', {})]
k = 0
for fmt, extra in CASES:
    multi = fmt == 'multi'
    f = 'both' if multi else fmt
    F = FMT[f]
    sc = extra.get('scoring', F['scoring'][0] if isinstance(F.get('scoring'), list) else F.get('scoring'))
    al = F.get('matchAllowance') if sc == 'match' else F.get('sizes', {}).get(str(extra.get('teamSize')), F['allowance'])
    day = {x: y for x, y in dict(date='2027-07-01', course=cid, format=f, scoring=sc, allowance=al, time='10:00', gap=10, startTee=1, **{x: y for x, y in extra.items() if x != 'scoring'}).items() if y is not None}
    for n, score in ((3, 'avg'), (2, 'sum'), (3, 'drop')):
        k += 1
        cols = ['gelb', 'schwarz', 'weiss'][:n] if score != 'sum' else []  # sum: Standardfarben
        body = dict(name=f'T {fmt}{extra} {n}{score}', teamCup=n, teamScore=score, teamColors=cols, **(dict(days=[day, dict(day, date='2027-07-02')]) if multi else day))
        r = call('rounds', body, A)
        if 'ERR' in r: fails.append((fmt, extra, n, score, 'anlegen', r)); continue
        rid = r['id']
        for i, h in enumerate(random.sample(range(12), 12)): call(f'rounds/{rid}/squad', dict(first=f'P{h:02d}', last='Spieler', hi=HI[h], gender='M'), A)
        g = call('rounds/' + rid, t=A)
        byname = {p['first']: p['id'] for p in g['squad']}
        got = [g['cup']['map'][byname[f'P{i:02d}']] for i in range(12)] if g.get('cup') else None
        check(got == SNAKE[n], fmt, extra, n, 'Verteilung', got)
        want_names = [dict(name='Team ' + dict(gelb='Gelb', schwarz='Schwarz', weiss='Weiß', blau='Blau', rot='Rot', gruen='Grün')[c], color=c) for c in (cols or ['blau', 'rot', 'gruen'])[:n]]
        check(g['cup'] and g['cup']['names'] == want_names, fmt, extra, 'Namen', g.get('cup', {}).get('names'))
        ids = [byname[f'P{i:02d}'] for i in range(12)]
        fl = [dict(players=[dict(id=x) for x in ids[j:j + 4]]) for j in range(0, 12, 4)]
        check('ERR' not in call(f'rounds/{rid}/flights', {'flights': fl}, A), fmt, extra, 'flights')
        st = call(f'rounds/{rid}/start', {}, A)
        check('ERR' not in st, fmt, extra, 'start', st)
        g = call('rounds/' + rid, t=A)
        for fi, fx in enumerate(g['round']['flights']):
            live = call('live/' + fx['code'])
            items = [dict(unit=u['id'], hole=h, strokes=random.randint(3, 7)) for u in live['units'] for h in range(18 if fi < 2 else 9)]
            call(f"live/{fx['code']}/scores", {'items': items}, A)
        live = call('live/' + g['code'])
        c = live.get('cup')
        check(c and len(c['teams']) == n, fmt, extra, n, score, 'Live ohne Teamwertung', live.get('cup'))
        if c and c['type'] == 'match':  # Lochspiel: Ryder Cup, Punkte aus den Partien (Sieg 1, geteilt ½); gemischte Paarungen zählen nicht
            nm = len(live['board']['matches'])
            check(all(t['value'] == sum(p['value'] or 0 for p in t['players']) for t in c['teams']), fmt, extra, n, 'Ryder Cup Punkte', c)
            check(sum(t['count'] for t in c['teams']) == 2 * (nm - c.get('skipped', 0)), fmt, extra, n, 'Ryder Cup Partien', c)
        elif c:
            e = expect(c, score)
            check(e is None, fmt, extra, n, score, 'Rechnung', e, c)
            check(sum(len(t['players']) for t in c['teams']) == 12 and any(t['value'] is not None for t in c['teams']), fmt, extra, 'Spielerzahl')
            b = live['board']
            rows = b['matches'] if b['type'] == 'match' else (b.get('netto') or b.get('brutto'))
            rows = rows['rows'] if isinstance(rows, dict) else rows
            check(b['type'] == 'match' or all(r.get('cup') for r in rows), fmt, extra, 'Team-Kennzeichen Live', rows[:1])
            check(live.get('cupNames') == want_names, fmt, extra, 'cupNames')
        if multi:
            # Tag 2: ein neuer Spieler kommt dazu und geht ins kleinste Team; die Teams von Tag 1 bleiben
            call(f'rounds/{rid}/squad', dict(first='Neu', last='Spieler', hi=1.0, gender='M'), A)
            d2 = g['days'][1]['id']
            g2 = call('rounds/' + d2, t=A)
            new = [p['id'] for p in g2['squad'] if p['first'] == 'Neu'][0]
            fl2 = [dict(players=[dict(id=x) for x in (ids + [new])[j:j + 4]]) for j in range(0, 13, 4)]
            check('ERR' not in call(f'rounds/{d2}/flights', {'flights': fl2}, A), fmt, 'flights Tag 2')
            g2 = call('rounds/' + d2, t=A)
            m = g2['cup']['map']
            check([m[x] for x in ids] == SNAKE[n], fmt, 'Teams Tag 1 verändert', [m[x] for x in ids])
            sizes = [list(m.values()).count(t) for t in range(n)]
            check(sorted(sizes) == sorted([12 // n + (1 if t == m[new] else 0) for t in range(n)]), fmt, 'Neuer im kleinsten Team', sizes)
            check('ERR' not in call(f'rounds/{d2}/start', {}, A), fmt, 'start Tag 2')
            for fx in g2['round']['flights']:
                live = call('live/' + fx['code'])
                call(f"live/{fx['code']}/scores", {'items': [dict(unit=u['id'], hole=h, strokes=random.randint(3, 7)) for u in live['units'] for h in range(18)]}, A)
            tot = call('total/' + g['code'])
            c = tot.get('cup')
            check(c and sum(len(t['players']) for t in c['teams']) == 13 and all(t['value'] is not None for t in c['teams']), fmt, 'Gesamt-Teamwertung', c)
            rows = (tot.get('netto') or tot.get('brutto'))['rows']
            check(all(len(r['cup']) == 1 for r in rows) and 'ids' not in rows[0], fmt, 'Team-Kennzeichen Gesamt', rows[0])
            if c and not multi: check(expect(c, score) is None, fmt, 'Gesamt-Rechnung', expect(c, score))
            if c and multi:  # Gesamt über Tage: pro Team der schlechteste Tag fällt weg, die übrigen Tagesergebnisse zählen
                per = {}
                for dd in tot['days']:
                    if dd['state'] == 'draft': continue
                    for t in (call('live/' + dd['code'], t=A).get('cup') or {}).get('teams', []):
                        if t['value'] is not None: per.setdefault(t['nr'], []).append(t['value'])
                low = c['type'] == 'stroke'
                for t in c['teams']:
                    v = per.get(t['nr'], [])
                    if len(v) > 1: v.remove(max(v) if low else min(v))
                    want = None if not v else float((Decimal(sum(v)) / len(v)).quantize(Decimal('0.1'), ROUND_HALF_UP)) if score == 'avg' else sum(v)
                    if score == 'drop' and per.get(t['nr']) and len(per[t['nr']]) > 1: pass
                    check(t['value'] == want, fmt, 'Gesamt Tage', t['name'], t['value'], want, per.get(t['nr']))
    print('ok' if not fails else 'FEHLER', fmt, extra)

# ungültige Eingaben, Ausschalten
bad = dict(name='Falsch', date='2027-07-01', course=cid, format='stableford', scoring='stableford', allowance=100)
for cfg in (dict(teamCup=4), dict(teamCup=2, teamScore='max'), dict(teamCup=2, teamColors=['lila', 'lila']), dict(teamCup=3, teamColors=['blau', 'braun'])):
    check(call('rounds', dict(bad, **cfg), A).get('ERR') == 422, 'ungültig angenommen', cfg)
r = call('rounds', dict(bad, teamCup=2), A)['id']
check(call('rounds/' + r, t=A)['cup'] is None or call('rounds/' + r, t=A)['cup']['map'] == {}, 'leerer Kader')
call('rounds/' + r, dict(bad, teamCup=0), A, m='PUT')
check(call('rounds/' + r, t=A)['cup'] is None, 'ausgeschaltet')
print('\nFEHLER:' if fails else '\nAlle Tests bestanden', *fails[:20], sep='\n')
sys.exit(1 if fails else 0)
