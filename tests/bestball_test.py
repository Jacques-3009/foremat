"""Best-Ball-Varianten (2/3/4er, 2 aus 3/4, 1-2-3, Aggregate, Best Ball + Aggregate) und Ryder Cup. python tests/bestball_test.py [url] [PIN]"""
import json, sys, urllib.request, urllib.error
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
PAR = [h['par'] for h in [x for x in call('GET', 'courses', token=A)[1] if x['id'] == 'demo'][0]['holes']]
lst = {e['key']: e for e in call('GET', 'me', token=A)[1]['formatList']}
for k in ('bb2of3', 'bb2of4', 'bb123', 'bbsum', 'bbplus'): ok(k in lst and lst[k]['cat'] == 'team', k, 'in Team- & Zweierformate')


def day(fmt, **k):
    return dict(dict(course='demo', date='2027-08-01', format=fmt, allowance=0, time='09:00', gap=10, startTee=1, holes='all'), **k)


def tournament(days, n, **k):
    s, r = call('POST', 'rounds', dict(name='BB', **k, **({'days': days} if len(days) > 1 else days[0])), A); ok(s == 200, 'anlegen', r)
    rid = r.get('id')
    for i in range(n): call('POST', f'rounds/{rid}/squad', dict(first=f'S{i:02d}', last='Spieler', hi=10 + i, gender='M'), A)
    return rid


def flights(rid, groups, teams=None):
    g = call('GET', 'rounds/' + rid, token=A)[1]
    ids = {p['first']: p['id'] for p in g['squad'] if not p['host']}
    fl = [{'players': [dict(id=ids[f'S{i:02d}'], **({'team': teams[k][j]} if teams else {})) for j, i in enumerate(grp)]} for k, grp in enumerate(groups)]
    return call('POST', f'rounds/{rid}/flights', {'flights': fl}, A)


def start(rid, groups, teams=None):
    s, x = flights(rid, groups, teams); ok(s == 200, 'Flights', x)
    s, x = call('POST', f'rounds/{rid}/start', {}, A); ok(s == 200, 'Start', x)
    g = call('GET', 'rounds/' + rid, token=A)[1]
    return [f['code'] for f in g['round']['flights']], g['code']


def play(codes, strokes):
    """strokes(spielernummer, loch) -> Schläge; Spielernummer aus dem Vornamen S00, S01 …"""
    for fc in codes:
        lv = call('GET', 'live/' + fc, token=A)[1]
        for u in lv['units']:
            nr = int(u['name'].split('S')[-1])
            s, x = call('POST', f'live/{fc}/scores', {'items': [dict(unit=u['id'], hole=h, strokes=strokes(nr, h)) for h in range(18)]}, A); ok(s == 200, 'Scores', x)


# Spieler j spielt Par + (j mod 4) auf jedem Loch: je Loch Ergebnisse Par, Par+1, Par+2, Par+3 (brutto, Vorgabe 0 %)
CASES = [  # Format, Teamgröße, Flight-Spieler, erwartet zu Par, erwartete Stableford-Punkte
    ('bestball', 2, [0, 1, 2, 3], 0, 36), ('bestball', 3, [0, 1, 2], 0, 36), ('bestball', 4, [0, 1, 2, 3], 0, 36),
    ('bb2of3', 3, [0, 1, 2], 18, 54), ('bb2of4', 4, [0, 1, 2, 3], 18, 54), ('bb2of4', 4, [0, 1, 2], 18, 54),
    ('bb123', 3, [0, 1, 2], 24, 48), ('bb123', 4, [0, 1, 2, 3], 24, 48),
    ('bbsum', 2, [0, 1, 2, 3], 18, 54), ('bbsum', 3, [0, 1, 2], 54, 54), ('bbsum', 4, [0, 1, 2, 3], 108, 54),
    ('bbplus', 2, [0, 1, 2, 3], 18, 90), ('bbplus', 4, [0, 1, 2, 3], 108, 90),
]
for fmt, size, grp, par, pts in CASES:
    for scoring in ('stroke', 'stableford'):
        rid = tournament([day(fmt, scoring=scoring, teamSize=size)], len(grp))
        codes, code = start(rid, [grp])
        play(codes, lambda j, h: PAR[h] + j % 4)
        rows = call('GET', 'live/' + code)[1]['board']['netto']
        first = rows[0]  # 2er-Teams: Team 1 = Spieler 0 und 1 (bestes Team)
        want = par if scoring == 'stroke' else pts
        got = first['toPar'] if scoring == 'stroke' else first['points']
        ok(got == want and first['thru'] == 18, fmt, size, scoring, 'Ergebnis', got, want, first['name'])
        ok(len(rows) == (2 if size == 2 else 1), fmt, size, 'Teams', len(rows))
    print('ok' if not fails else '..', fmt, size)

# Teamgröße und Flight-Größe werden geprüft
s, r = call('POST', 'rounds', dict(name='x', **day('bb2of3', scoring='stroke', teamSize=2)), A); ok(s == 422, '2er-Team bei 2 aus 3 abgelehnt', s)
rid = tournament([day('bb2of3', scoring='stroke', teamSize=3)], 4)
flights(rid, [[0, 1, 2, 3]]); ok(call('POST', f'rounds/{rid}/start', {}, A)[0] == 422, '4 Spieler bei 2 aus 3 abgelehnt')
rid = tournament([day('bestball', scoring='stroke', teamSize=3)], 2)
flights(rid, [[0, 1]]); ok(call('POST', f'rounds/{rid}/start', {}, A)[0] == 422, '2 Spieler im 3er-Team abgelehnt')
# gestrichen: im Zählspiel zählt der Höchstwert je Loch, im Stableford zählen die übrigen Bälle
for scoring, nr in (('stroke', False), ('stableford', False)):
    rid = tournament([day('bbsum', scoring=scoring, teamSize=2)], 2)
    codes, code = start(rid, [[0, 1]])
    play(codes, lambda j, h: 0 if j == 1 and h == 5 else PAR[h])
    r = call('GET', 'live/' + code)[1]['board']['netto'][0]
    ok(r['nr'] == nr and (r['toPar'] > 0 if scoring == 'stroke' else r['points'] == 4 * 18 - 2), 'gestrichen', scoring, r)
# Vorgabe: Standardanteile je Teamgröße
f = call('GET', 'me', token=A)[1]['formats']
ok(f['bestball']['sizes'] == {'2': 85, '3': 80, '4': 75} and f['bb2of4']['sizes'] == {'4': 85}, 'Vorgabenanteile', f['bestball'].get('sizes'))

# Mehrtägig: Tag 1 2 aus 4, Tag 2 1-2-3, beide zählen; jeder Spieler bekommt das Teamergebnis
rid = tournament([day('bb2of4', scoring='stroke', teamSize=4, counts=True), day('bb123', scoring='stroke', teamSize=4, counts=True, date='2027-08-02')], 4)
t = call('GET', 'rounds/' + rid, token=A)[1]
for d in t['days']:
    codes, code = start(d['id'], [[0, 1, 2, 3]])
    play(codes, lambda j, h: PAR[h] + j)
tot = call('GET', 'total/' + code)[1]
rows = (tot.get('netto') or tot.get('brutto'))['rows']
ok(len(rows) == 4 and all(r['sort'] == 18 + 24 for r in rows), 'Gesamt 18 + 24', [r['sort'] for r in rows])
# Flight gegen Flight mit 2 aus 4
rid = tournament([day('bb2of4', scoring='stableford', teamSize=4)], 8, flightCup=True)
codes, code = start(rid, [[0, 1, 2, 3], [4, 5, 6, 7]])
play(codes, lambda j, h: PAR[h] + (j % 4) + (1 if j >= 4 else 0))
fc = call('GET', 'live/' + code)[1]['flightCup']
ok(fc['teams'][0]['name'] == 'Flight 1' and fc['teams'][0]['value'] == 54 and fc['teams'][1]['value'] == 18, 'Flight gegen Flight', fc['teams'])

# Ryder Cup: 2 Teams, Vierball-Lochspiel. Teams nach HCPI hin und zurück: Blau = S00 S03 S04 S07, Rot = S01 S02 S05 S06
rid = tournament([day('fourball', scoring='match', allowance=0)], 8, teamCup=2)
cup = call('GET', 'rounds/' + rid, token=A)[1]
codes, code = start(rid, [[0, 3, 1, 2], [4, 7, 5, 6]], [[1, 1, 2, 2], [1, 1, 2, 2]])
play(codes, lambda j, h: PAR[h] - (1 if j == 0 and h < 4 else 0))  # Flight 1: Blau gewinnt 4&3? (4 Löcher vor), Flight 2: alles gleich
st = call('GET', 'live/' + code)[1]
m = st['board']['matches']
c = st['cup']
ok(c['type'] == 'match' and not c.get('skipped'), 'Ryder Cup', c)
v = {t['name']: t['value'] for t in c['teams']}
ok(v == {'Team Blau': 1.5, 'Team Rot': 0.5}, 'Punkte 1½ : ½', v, m)
ok(c['teams'][0]['name'] == 'Team Blau' and c['teams'][0]['pos'] == 1, 'Blau führt')
# gemischte Seite zählt nicht
rid = tournament([day('fourball', scoring='match', allowance=0)], 4, teamCup=2)
codes, code = start(rid, [[0, 1, 2, 3]], [[1, 1, 2, 2]])
play(codes, lambda j, h: PAR[h])
c = call('GET', 'live/' + code)[1]['cup']; ok(c.get('skipped') == 1 and all(t['value'] == 0 for t in c['teams']), 'gemischte Paarung nicht gewertet', c)
# Mehrtägig: Tag 1 Vierball-Lochspiel, Tag 2 Matchplay Einzel; Gesamt = Summe der Punkte
rid = tournament([day('fourball', scoring='match', allowance=0), day('matchplay', date='2027-08-02')], 4, teamCup=2)
t = call('GET', 'rounds/' + rid, token=A)[1]
d1, d2 = [x['id'] for x in t['days']]
codes, code = start(d1, [[0, 3, 1, 2]], [[1, 1, 2, 2]]); play(codes, lambda j, h: PAR[h] - (1 if j == 0 and h < 4 else 0))
codes, code2 = start(d2, [[0, 1, 3, 2]]); play(codes, lambda j, h: PAR[h] - (1 if j == 2 and h < 2 else 0))  # S00-S01 geteilt, S03-S02: Rot gewinnt
tot = call('GET', 'total/' + code)[1]['cup']
v = {t['name']: t['value'] for t in tot['teams']}
ok(tot['type'] == 'match' and tot['days'] == 2 and v == {'Team Blau': 1.5, 'Team Rot': 1.5}, 'Ryder Cup über 2 Tage', v, tot)

print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
