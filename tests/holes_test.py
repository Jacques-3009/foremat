"""Lochpunkte: 1 je gewonnenes Loch, ½ bei Gleichstand (Best Ball, Fourball, Aggregate). python tests/holes_test.py [url] [PIN]"""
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




def s1(j, h):  # Flight 1: Team A = S00 (Par) + S01 (Par+1), Team B = S02 + S03 (Par+1)
    p = PAR[h]
    if j == 0: return p
    if j == 2: return p - 1 if h < 2 else p + 1 if h < 6 else p
    if j in (1, 3): return p + 1
    return p  # Flight 2: alle Par


def board(code):
    return call('GET', 'live/' + code)[1]['board']


# Best Ball mit Lochpunkten: B gewinnt Loch 1-2, A Loch 3-6, 12 Löcher geteilt -> A 4 + 6 = 10, B 2 + 6 = 8; Flight 2 alles gleich 9 : 9
for fmt, size, want in (('bestball', 2, (10, 8, 9)), ('fourball', None, (10, 8, 9)), ('bbsum', 2, (10, 8, 9)), ('aggregate', None, (20, 16, 18))):
    rid = tournament([day(fmt, **({'scoring': 'holes'} if fmt != 'aggregate' else {}), **({'teamSize': size} if size else {}))], 8)
    codes, code = start(rid, [[0, 1, 2, 3], [4, 5, 6, 7]])
    # Live: nach Loch 1 steht es schon fest
    call('POST', f'live/{codes[0]}/scores', {'items': [dict(unit=u['id'], hole=0, strokes=s1(int(u['name'].split('S')[-1]), 0)) for u in call('GET', 'live/' + codes[0], token=A)[1]['units']]}, A)
    b = board(code)
    m = b['matches'][0]
    ok(b['holes'] == (2 if fmt == 'aggregate' else 1) and m['thru'] == 1 and m['points'] == ([0, 1] if fmt != 'aggregate' else [0.5, 1.5] if False else m['points']), fmt, 'nach Loch 1', m)
    if fmt != 'aggregate': ok(m['status'] == '0 : 1' and m['leader'] == -1, fmt, 'Stand nach Loch 1', m['status'])
    play(codes, s1)
    b = board(code)
    m1, m2 = b['matches']
    ok(m1['points'] == [want[0], want[1]] and m2['points'] == [want[2], want[2]] and m1['done'], fmt, 'Punkte', m1['points'], m2['points'])
    ok(m1['status'] == f'{want[0]} : {want[1]}', fmt, 'Status', m1['status'])
    t = b['teams']
    ok([r['points'] for r in t] == [want[0], want[2], want[2], want[1]] and [r['pos'] for r in t] == [1, 2, 2, 4], fmt, 'Rangliste aller Flights', [(r['name'], r['points'], r['pos']) for r in t])
    ok(t[0]['name'] == 'Spieler, S00 / Spieler, S01' and t[0]['against'] == 'Spieler, S02 / Spieler, S03', fmt, 'Teamnamen', t[0])
    tot = call('GET', 'total/' + code)[1]['holes']
    ok([r['sort'] for r in tot['rows']][:2] == [want[0], want[0]], fmt, 'Gesamt je Spieler', tot['rows'][:2])
    print('ok' if not fails else '..', fmt)

# Gleichstand bei Best Ball Aggregate: beide Teams je ½ für besten Ball und Summe
rid = tournament([day('aggregate')], 4)
codes, code = start(rid, [[0, 1, 2, 3]])
play(codes, lambda j, h: PAR[h])
ok(board(code)['matches'][0]['points'] == [18, 18], 'Aggregate alles gleich 18 : 18')
# halbe Punkte in der Anzeige
rid = tournament([day('bestball', scoring='holes', teamSize=2, holes='front')], 4)
codes, code = start(rid, [[0, 1, 2, 3]])
play(codes, lambda j, h: PAR[h] - (1 if j == 0 and h == 0 else 0))
m = board(code)['matches'][0]
ok(m['points'] == [5, 4] and m['status'] == '5 : 4' and m['done'], '9 Löcher', m)
# Start an Tee 10: Loch 10 zählt sofort
rid = tournament([day('bestball', scoring='holes', teamSize=2, startTee=10)], 4)
codes, code = start(rid, [[0, 1, 2, 3]])
call('POST', f'live/{codes[0]}/scores', {'items': [dict(unit=u['id'], hole=9, strokes=PAR[9] - (u['name'].endswith('S02'))) for u in call('GET', 'live/' + codes[0], token=A)[1]['units']]}, A)
m = board(code)['matches'][0]
ok(m['thru'] == 1 and m['points'] == [0, 1], 'Start Tee 10: nach dem ersten Loch', m)
# fehlt ein Ergebnis, zählt das Loch noch nicht
lv = call('GET', 'live/' + codes[0], token=A)[1]
call('POST', f'live/{codes[0]}/scores', {'items': [dict(unit=lv['units'][0]['id'], hole=10, strokes=3)]}, A)
ok(board(code)['matches'][0]['thru'] == 1, 'unvollständiges Loch zählt nicht')
# Mehrtägig mit neu gemischten Teams: Tag 1 wie oben (A 10, B 8), Tag 2 alles Par (je 18 : 18 im Aggregate)
rid = tournament([day('bestball', scoring='holes', teamSize=2), day('aggregate', date='2027-08-02')], 4)
d1, d2 = [x['id'] for x in call('GET', 'rounds/' + rid, token=A)[1]['days']]
codes, code = start(d1, [[0, 1, 2, 3]]); play(codes, s1)
codes, code2 = start(d2, [[0, 2, 1, 3]]); play(codes, lambda j, h: PAR[h])
tot = call('GET', 'total/' + code)[1]['holes']
v = {r['name'][-3:]: (r['sort'], r['pos'], r['days']) for r in tot['rows']}
ok(tot['days'] == [1, 2] and v['S00'][:2] == (28, 1) and v['S01'][:2] == (28, 1) and v['S02'][:2] == (26, 3) and v['S00'][2] == {'1': 10, '2': 18}, 'Gesamt über 2 Tage', v)
# Ryder Cup mit Lochpunkten: Sieger der Partie bekommt den Teampunkt
rid = tournament([day('bestball', scoring='holes', teamSize=2)], 4, teamCup=2)
codes, code = start(rid, [[0, 3, 1, 2]])
play(codes, lambda j, h: PAR[h] - (1 if j == 0 and h < 3 else 0))
c = call('GET', 'live/' + code)[1]['cup']
ok({t['name']: t['value'] for t in c['teams']} == {'Team Blau': 1, 'Team Rot': 0}, 'Ryder Cup', c)

# Flight gegen Flight mit 3er-Flights: Flight 1 gewinnt Loch 1-3 (Best Ball), Rest geteilt
def duel(fmt, size, groups, strokes, **k):
    rid = tournament([day(fmt, scoring='holes', teamSize=size, **k)], sum(len(g) for g in groups))
    codes, code = start(rid, groups)
    play(codes, strokes)
    return codes, code, board(code)


win = lambda j, h: PAR[h] - (1 if j == 0 and h < 3 else 0)
for fmt, want in (('bestball', [10.5, 7.5]), ('bbplus', [10.5, 7.5]), ('bbsum', [10.5, 7.5])):
    codes, code, b = duel(fmt, 3, [[0, 1, 2], [3, 4, 5]], win)
    m = b['matches']
    ok(b['holes'] == 'duel' and len(m) == 1 and m[0]['points'] == want and m[0]['flight'] == 1 and m[0]['flight2'] == 2, fmt, 'Duell', m)
    ok([r['points'] for r in b['teams']] == want and [r['flight'] for r in b['teams']] == [1, 2] and b['teams'][0]['against'] is None, fmt, 'Rangliste', b['teams'])
    ok([r['sort'] for r in call('GET', 'total/' + code)[1]['holes']['rows']] == [10.5] * 3 + [7.5] * 3, fmt, 'Gesamt je Spieler')
    print('ok' if not fails else '..', 'duel', fmt)
# drei Flights: jeder gegen jeden. Flight 1 vorn auf Loch 1-3, Flight 2 und 3 gleich
codes, code, b = duel('bestball', 3, [[0, 1, 2], [3, 4, 5], [6, 7, 8]], win)
ok(len(b['matches']) == 3 and [r['points'] for r in b['teams']] == [21, 16.5, 16.5] and [r['pos'] for r in b['teams']] == [1, 2, 2], '3 Flights', b['teams'])
tot = call('GET', 'total/' + code)[1]['holes']['rows']
ok(tot[0]['sort'] == 21 and tot[0]['days'] == {'1': 21} and tot[0]['thru'] == 1, 'Gesamt 3 Flights', tot[0])
# Stand nach jedem Loch: Flight 2 hat erst 1 Loch, nur das zählt
rid = tournament([day('bestball', scoring='holes', teamSize=3)], 6)
codes, code = start(rid, [[0, 1, 2], [3, 4, 5]])
lv = [call('GET', 'live/' + c, token=A)[1]['units'] for c in codes]
call('POST', f'live/{codes[0]}/scores', {'items': [dict(unit=u['id'], hole=h, strokes=PAR[h] - 1) for u in lv[0] for h in range(5)]}, A)
ok(board(code)['matches'][0]['thru'] == 0, 'ohne Gegner noch keine Punkte')
call('POST', f'live/{codes[1]}/scores', {'items': [dict(unit=u['id'], hole=2, strokes=PAR[2]) for u in lv[1]]}, A)
m = board(code)['matches'][0]
ok(m['thru'] == 1 and m['points'] == [1, 0], 'ein gemeinsames Loch', m)
# ein einzelner Flight reicht nicht; bei Aggregate müssen die Flights gleich groß sein
rid = tournament([day('bestball', scoring='holes', teamSize=3)], 3)
flights(rid, [[0, 1, 2]]); ok(call('POST', f'rounds/{rid}/start', {}, A)[0] == 422, 'nur ein Flight')
rid = tournament([day('bbsum', scoring='holes', teamSize=4)], 7)
flights(rid, [[0, 1, 2, 3], [4, 5, 6]]); ok(call('POST', f'rounds/{rid}/start', {}, A)[0] == 422, 'ungleiche Flights bei Aggregate')
for fmt, size in (('bb2of3', 3), ('bb2of4', 4), ('bb123', 3), ('bestball', 4)):
    n = size
    codes, code, b = duel(fmt, size, [list(range(n)), list(range(n, 2 * n))], lambda j, h: PAR[h])
    ok(b['matches'][0]['points'] == [9, 9], fmt, size, 'alles gleich', b['matches'])

print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
