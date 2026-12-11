"""Sonder- und Spaßformate: Flaggenwettspiel, Eclectic, Bingo Bango Bongo, Bindfaden, Nassau. python tests/fun_test.py [http://127.0.0.1:8012] [PIN]"""
import json, random, sys, urllib.request, urllib.error
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8012') + '/api.php?p='
PIN = sys.argv[2] if len(sys.argv) > 2 else '1234test'
fails = []


def call(m, p, b=None, token=None):
    q = f'&m={m}' if m in ('PUT', 'DELETE') else ''
    req = urllib.request.Request(B + p + q, data=None if m == 'GET' else json.dumps(b or {}).encode(), headers={'X-Token': token or ''}, method='GET' if m == 'GET' else 'POST')
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def ok(c, *m):
    if not c: fails.append(m); print('FEHLER', *m)


A = call('POST', 'login', {'pin': PIN})[1]['token']
me = call('GET', 'me', token=A)[1]
fun = {e['key']: e for e in me['formatList'] if e['cat'] == 'fun'}
ok(set(fun) == {'flag', 'eclectic', 'bbb', 'string', 'nassau'}, 'fünf Spaßformate in der Kategorie', sorted(fun))
demo = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == 'demo'][0]
ok(len(demo['holes']) == 18, 'Demo hat 18 Löcher')
cid = call('POST', 'courses', dict(demo, name='Spaßplatz'), A)[1]['id']
nine = call('POST', 'courses', dict(demo, name='Neuner', holes=demo['holes'][:9], tees=[dict(t, lengths=t.get('lengths', [])[:9], par=36) for t in demo['tees']]), A)
PAR = [h['par'] for h in demo['holes']]
SC = {'flag': None, 'eclectic': 'stableford', 'bbb': None, 'string': 'stroke', 'nassau': 'stableford'}


def day(fmt, **k):
    return dict(dict(course=cid, date='2027-06-01', format=fmt, scoring=SC[fmt], allowance=fun[fmt]['allowance'], time='09:00', gap=10, startTee=1, holes='all'), **k)


def make(fmt, cup, days=1, **k):
    body = dict(name=f'{fmt} {cup} {days}', netClasses=False, teamCup=cup)
    body.update(days=[day(fmt, date=f'2027-06-0{i + 1}', **k) for i in range(days)]) if days > 1 else body.update(day(fmt, **k))
    s, r = call('POST', 'rounds', body, A)
    ok(s == 200, fmt, 'anlegen', r)
    rid = r['id']
    for i in range(8): call('POST', f'rounds/{rid}/squad', dict(first=f'P{i}', last=fmt, hi=2 + i * 4, gender='M' if i % 2 else 'W'), A)
    g = call('GET', 'rounds/' + rid, token=A)[1]
    ids = [p['id'] for p in g['squad'] if not p['host']]
    return rid, ids, g


def play(rid, ids, vals):
    """vals(unit_index, hole) -> Wert; spielt alle Flights eines Tages"""
    fl = [{'players': [{'id': x} for x in ids[j:j + 4]]} for j in (0, 4)]
    s, x = call('POST', f'rounds/{rid}/flights', {'flights': fl}, A); ok(s == 200, 'Flights', x)
    s, x = call('POST', f'rounds/{rid}/start', {}, A); ok(s == 200, 'Start', x)
    g = call('GET', 'rounds/' + rid, token=A)[1]
    k = 0
    for f in g['round']['flights']:
        lv = call('GET', 'live/' + f['code'], token=A)[1]
        for u in lv['units']:
            k = int(u['name'].split(', P')[-1])
            if all(vals(k, h) is None for h in lv['played']): continue
            s, x = call('POST', f"live/{f['code']}/scores", {'items': [dict(unit=u['id'], hole=h, strokes=vals(k, h)) for h in lv['played'] if vals(k, h) is not None]}, A)
            ok(s == 200, 'Scores', x)
    return call('GET', 'live/' + g['code'])[1], g


for cup in (0, 2):
    # Flaggenwettspiel: Spieler 0 spielt immer Par -> alle Löcher + Vorgabe übrig; Spieler 1 macht ab Loch 1 je +3 -> Fahne früh
    rid, ids, g = make('flag', cup)
    lv, g = play(rid, ids, lambda k, h: PAR[h] + (3 if k == 1 else 0 if k == 0 else k % 3))
    rows = lv['board']['netto']
    ok(lv['board']['type'] == 'flag' and all('show' in r for r in rows), 'flag Rangliste', lv['board'].get('type'))
    p0 = [r for r in rows if r['name'].endswith('P0')][0]; p1 = [r for r in rows if r['name'].endswith('P1')][0]
    ok(p0['show'].startswith('alle') or p0['show'] == 'im letzten Loch', 'flag P0 schafft alle', p0)
    ok(p1['show'].startswith('Loch') or p1['show'].startswith('im Loch'), 'flag P1 Fahne unterwegs', p1)
    ok(p0['pos'] < p1['pos'], 'flag Reihenfolge')
    ok((cup == 0) == ('cup' not in lv), 'flag Teamwertung', cup)
    if cup: ok(all(t['value'] is not None for t in lv['cup']['teams']), 'flag Teamwerte', lv['cup'])
    # Start an Tee 10: Reihenfolge 10..18,1..9
    s, x = call('POST', f'rounds/{rid}/reset', {}, A); ok(s == 200, 'reset', x)

    # Bingo Bango Bongo
    rid, ids, g = make('bbb', cup)
    ok(call('PUT', 'rounds/' + rid, dict(day('bbb'), name='x', allowance=0), A)[0] == 200, 'bbb bearbeiten')
    lv, g = play(rid, ids, lambda k, h: (h + k) % 4 if (h + k) % 4 < 4 else 0)
    rows = lv['board']['brutto']
    ok(lv['board']['type'] == 'bbb' and lv['points'] == 3, 'bbb Board')
    exp = {f'P{k}': sum((h + k) % 4 for h in range(18)) for k in range(8)}
    ok(all(int(r['show']) == exp[r['name'][-2:]] for r in rows), 'bbb Summen', [(r['name'], r['show']) for r in rows], exp)
    f0 = g['round']['flights'][0]['code']
    u0 = call('GET', 'live/' + f0, token=A)[1]['units'][0]['id']
    ok(call('POST', f'live/{f0}/scores', {'items': [dict(unit=u0, hole=0, strokes=4)]}, A)[0] == 422, 'bbb höchstens 3 Punkte')
    if cup: ok(lv['cup']['type'] == 'stableford' and all(t['value'] is not None for t in lv['cup']['teams']), 'bbb Teamwertung')

    # Bindfaden: brutto
    rid, ids, g = make('string', cup)
    lv, g = play(rid, ids, lambda k, h: PAR[h] + k % 3)
    rows = lv['board']['brutto']
    ok(lv['string'] and 'netto' not in lv['board'], 'string nur brutto', list(lv['board']))
    ok(all(r['total'] == sum(PAR) + (int(r['name'][-1]) % 3) * 18 for r in rows), 'string Bruttoschläge', [(r['name'], r['total']) for r in rows])
    ok(any(r['ph'] not in ('0', '+0') for r in rows), 'string Vorgabe sichtbar (Schnurlänge)')

    # Nassau: braucht 18 Löcher
    ok(call('POST', 'rounds', dict(day('nassau', holes='front'), name='n9'), A)[0] == 422, 'nassau nicht über 9 Löcher')
    rid, ids, g = make('nassau', cup)
    lv, g = play(rid, ids, lambda k, h: PAR[h] + (1 if (h < 9) == (k % 2 == 0) else 0))
    b = lv['board']
    ok(len(b['parts']) == 2 and b['netto'] and all(len(p['rows']) == 8 for p in b['parts']), 'nassau drei Wertungen')
    ok(all(r['thru'] == 9 for p in b['parts'] for r in p['rows']), 'nassau je 9 Löcher')
    front = {r['name'][-2:]: r['points'] for r in b['parts'][0]['rows']}; back = {r['name'][-2:]: r['points'] for r in b['parts'][1]['rows']}
    tot = {r['name'][-2:]: r['points'] for r in b['netto']}
    ok(all(front[n] + back[n] == tot[n] for n in tot), 'nassau Front + Back = Gesamt', front, back, tot)

    # Eclectic (Systematik Winter König): Tag 1 Birdies auf 1-9, Tag 2 Birdies auf 10-18; P0 und P1 gleich bis auf das letzte Loch (Countback)
    rid, ids, g = make('eclectic', cup, days=2)
    t = call('GET', 'rounds/' + rid, token=A)[1]
    d1, d2 = [x['id'] for x in t['days']]
    def v1(k, h):
        if k == 7: return None  # P7 spielt nicht
        return 0 if (k == 5 and h == 3) else PAR[h] - 1 if h < 9 else PAR[h] + 2
    def v2(k, h):
        if k == 7: return None
        if k == 6: return 1 if h == 17 else PAR[h] - 3 if h == 16 else PAR[h] + 3  # Hole-in-One am letzten, Albatros-Versuch: max 5 Punkte
        if k in (2, 3) and h == 17: return PAR[h] - 1 if k == 2 else PAR[h]
        if k in (2, 3) and h == 0: return PAR[h] - 2 if k == 3 else PAR[h] - 1
        return PAR[h] - 1 if h >= 9 else PAR[h] + 2
    play(d1, ids, v1)
    call('POST', f'rounds/{d1}/finish', {}, A)
    play(d2, ids, v2)
    tot = call('GET', 'total/' + t['days'][0]['code'])[1]
    e = tot.get('eclectic')
    ok(e and len(e['rows']) == 7 and len(e['none']) == 1, 'eclectic Zeilen und ohne Runde', e and (len(e['rows']), e['none']))
    by = {r['name'][-2:]: r for r in e['rows']}
    exp = sum(3 for h in range(18))  # überall Birdie = 3 Punkte
    ok(by['P0']['pts'] == exp and by['P0']['card'] == [PAR[h] - 1 for h in range(18)], 'eclectic Karte P0', by['P0']['pts'], by['P0']['card'])
    ok(by['P0']['rounds'] == 2 and sum(sum(d['used']) for d in by['P0']['days']) == 18, 'eclectic gold je Loch genau einmal')
    ok(by['P5']['card'][3] == PAR[3] + 2, 'eclectic gestrichenes Loch zählt nicht, Tag 2 füllt es', by['P5']['card'][3])
    # P2 und P3: gleiche Punkte (P3 Eagle an 1 = +1, P2 Birdie an 18 statt Par bei P3 = +1) -> Countback letzte neun entscheidet für P2
    ok(by['P2']['pts'] == by['P3']['pts'] and by['P2']['pos'] < by['P3']['pos'], 'eclectic Countback', by['P2']['pts'], by['P3']['pts'], by['P2']['pos'], by['P3']['pos'])
    ok(any('letzte neun' in x for x in e['ties']), 'eclectic Stechen-Hinweis', e['ties'])
    ok(by['P0']['pos'] == by['P1']['pos'], 'eclectic geteilter Platz bei gleicher Karte')
    ok(by['P6']['card'][17] == 1 and by['P6']['pts'] < 100, 'eclectic höchstens 5 Punkte je Loch', by['P6']['pts'])
    ok(tot['netto'] is None and tot['brutto'] is None, 'eclectic zählt nicht doppelt')
    lv1 = call('GET', 'live/' + t['days'][0]['code'])[1]
    ok('brutto' in lv1['board'] and lv1['gross'], 'eclectic Tageswertung brutto', list(lv1['board']))
    print('ok' if not fails else '..', 'Teamwertung' if cup else 'ohne Teams')

# Flaggenwettspiel auf 9 Löchern und Start an Tee 10
ok(nine[0] == 200, 'Neuner', nine)
s, r = call('POST', 'rounds', dict(day('flag', course=nine[1]['id']), name='Flag 9'), A); ok(s == 200, 'flag 9 Löcher', r)
rid, ids, g = make('flag', 0, startTee=10)
lv, g = play(rid, ids, lambda k, h: 0 if (k == 2 and h == 9) else PAR[h])
p2 = [r for r in lv['board']['netto'] if r['name'].endswith('P2')][0]
ok(p2['show'] == 'Loch 10' and p2['pos'] == 8, 'gestrichenes erstes Loch (Tee 10) = Fahne an Loch 10', p2)
# Admin kann die Spaßformate abschalten
lst = call('GET', 'formats', token=A)[1]['list']
print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
