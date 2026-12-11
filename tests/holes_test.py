"""Lochspiel mit Zählweise „holes“ und Best Ball Aggregate: 1UP, AS, 3&1. python tests/holes_test.py [url] [PIN]"""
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



def live_put(fc, strokes, holes):
    lv = call('GET', 'live/' + fc, token=A)[1]
    return call('POST', f'live/{fc}/scores', {'items': [dict(unit=u['id'], hole=h, strokes=strokes(int(u['name'].split('S')[-1]), h)) for u in lv['units'] for h in holes]}, A)


# 2 gegen 2: B gewinnt Loch 1-2, A Loch 3-6, danach geteilt -> A 2UP, auf Loch 17 nicht mehr aufzuholen (2&1); Flight 2 alles gleich (AS)
for fmt, size, final in (('bestball', 2, '2&1'), ('fourball', None, '2&1'), ('bbsum', 2, '2&1'), ('aggregate', None, '4&1')):
    rid = tournament([day(fmt, **({'scoring': 'holes'} if fmt != 'aggregate' else {}), **({'teamSize': size} if size else {}))], 8)
    codes, code = start(rid, [[0, 1, 2, 3], [4, 5, 6, 7]])
    live_put(codes[0], s1, [0])
    m = board(code)['matches'][0]
    ok(m['thru'] == 1 and m['leader'] == -1 and m['status'] == ('2UP' if fmt == 'aggregate' else '1UP') and not m['done'], fmt, 'nach Loch 1', m)
    play(codes, s1)
    b = board(code)
    m1, m2 = b['matches']
    ok(m1['status'] == final and m1['leader'] == 1 and m1['done'] and m1['thru'] == 17, fmt, 'entschieden', m1)
    ok(m2['status'] == 'AS' and m2['leader'] == 0 and m2['done'] and m2['thru'] == 18, fmt, 'geteilt', m2)
    t = b['teams']
    ok([r['points'] for r in t] == [1, 0.5, 0.5, 0] and [r['pos'] for r in t] == [1, 2, 2, 4], fmt, 'Rangliste', [(r['name'], r['points'], r['pos']) for r in t])
    ok(t[0]['name'] == 'Spieler, S00 / Spieler, S01' and t[0]['matches'][0]['status'] == final and t[3]['matches'][0]['lead'] == -1, fmt, 'Teamzeile', t[0])
    tot = call('GET', 'total/' + code)[1]['holes']['rows']
    ok([r['sort'] for r in tot] == [1, 1, .5, .5, .5, .5, 0, 0] and tot[0]['days']['1'][0]['status'] == final, fmt, 'Gesamt', tot[:2])
    print('ok' if not fails else '..', fmt)

# vorzeitig entschieden: A gewinnt jedes Loch -> 10&8, Scorekarte gilt als vollständig
rid = tournament([day('bestball', scoring='holes', teamSize=2)], 4)
codes, code = start(rid, [[0, 1, 2, 3]])
live_put(codes[0], lambda j, h: PAR[h] - (1 if j == 0 else 0), range(9))
m = board(code)['matches'][0]
ok(m['status'] == '9UP' and not m['done'], 'nach 9 Löchern offen', m)
live_put(codes[0], lambda j, h: PAR[h] - (1 if j == 0 else 0), range(9, 18))
m = board(code)['matches'][0]
ok(m['status'] == '10&8' and m['done'] and m['thru'] == 10, '10&8', m)
ok(call('GET', 'live/' + codes[0], token=A)[1]['card']['complete'], 'Karte vollständig')
# Start an Tee 10 und unvollständiges Loch
rid = tournament([day('bestball', scoring='holes', teamSize=2, startTee=10)], 4)
codes, code = start(rid, [[0, 1, 2, 3]])
live_put(codes[0], lambda j, h: PAR[h] - (j == 2), [9])
m = board(code)['matches'][0]
ok(m['thru'] == 1 and m['status'] == '1UP' and m['leader'] == -1, 'Start Tee 10', m)
lv = call('GET', 'live/' + codes[0], token=A)[1]
call('POST', f'live/{codes[0]}/scores', {'items': [dict(unit=lv['units'][0]['id'], hole=10, strokes=3)]}, A)
ok(board(code)['matches'][0]['thru'] == 1, 'unvollständiges Loch zählt nicht')

# Mehrtägig mit neu gemischten Teams: Matchpunkte je Spieler addiert
rid = tournament([day('bestball', scoring='holes', teamSize=2), day('aggregate', date='2027-08-02')], 4)
d1, d2 = [x['id'] for x in call('GET', 'rounds/' + rid, token=A)[1]['days']]
codes, code = start(d1, [[0, 1, 2, 3]]); play(codes, s1)
codes, code2 = start(d2, [[0, 2, 1, 3]]); play(codes, lambda j, h: PAR[h])
tot = call('GET', 'total/' + code)[1]['holes']
v = {r['name'][-3:]: (r['sort'], r['pos']) for r in tot['rows']}
ok(tot['days'] == [1, 2] and v == {'S00': (1.5, 1), 'S01': (1.5, 1), 'S02': (0.5, 3), 'S03': (0.5, 3)}, 'Gesamt über 2 Tage', v)
# Ryder Cup: Sieger der Partie bekommt den Teampunkt, auch bei vorzeitigem Ende
rid = tournament([day('bestball', scoring='holes', teamSize=2)], 4, teamCup=2)
codes, code = start(rid, [[0, 3, 1, 2]])
play(codes, lambda j, h: PAR[h] - (1 if j == 0 else 0))
c = call('GET', 'live/' + code)[1]['cup']
ok({t['name']: t['value'] for t in c['teams']} == {'Team Blau': 1, 'Team Rot': 0}, 'Ryder Cup', c)

# Flight gegen Flight mit 3er-Flights: Flight 1 gewinnt Loch 1-3, Rest geteilt -> 3UP, auf Loch 16 entschieden (3&2)
def duel(fmt, size, groups, strokes, **k):
    rid = tournament([day(fmt, scoring='holes', teamSize=size, **k)], sum(len(g) for g in groups))
    codes, code = start(rid, groups)
    play(codes, strokes)
    return codes, code, board(code)


win = lambda j, h: PAR[h] - (1 if j == 0 and h < 3 else 0)
for fmt in ('bestball', 'bbplus', 'bbsum'):
    codes, code, b = duel(fmt, 3, [[0, 1, 2], [3, 4, 5]], win)
    m = b['matches']
    ok(b['holes'] == 'duel' and len(m) == 1 and m[0]['status'] == '3&2' and m[0]['leader'] == 1 and m[0]['flight2'] == 2, fmt, 'Duell', m)
    ok([r['points'] for r in b['teams']] == [1, 0] and b['teams'][0]['against'] is None, fmt, 'Rangliste', b['teams'])
    ok([r['sort'] for r in call('GET', 'total/' + code)[1]['holes']['rows']] == [1] * 3 + [0] * 3, fmt, 'Gesamt je Spieler')
    ok(all(call('GET', 'live/' + c, token=A)[1]['card']['complete'] for c in codes), fmt, 'Karten vollständig')
    print('ok' if not fails else '..', 'duel', fmt)
# drei Flights: jeder gegen jeden
codes, code, b = duel('bestball', 3, [[0, 1, 2], [3, 4, 5], [6, 7, 8]], win)
ok(len(b['matches']) == 3 and [r['points'] for r in b['teams']] == [2, 0.5, 0.5] and [r['pos'] for r in b['teams']] == [1, 2, 2], '3 Flights', b['teams'])
ok([x['status'] for x in b['teams'][0]['matches']] == ['3&2', '3&2'] and [x['flight'] for x in b['teams'][0]['matches']] == [2, 3], 'Partien je Flight', b['teams'][0])
tot = call('GET', 'total/' + code)[1]['holes']['rows']
ok(tot[0]['sort'] == 2 and len(tot[0]['days']['1']) == 2 and tot[0]['thru'] == 1, 'Gesamt 3 Flights', tot[0])
# Stand nach jedem Loch: erst Löcher beider Flights zählen
rid = tournament([day('bestball', scoring='holes', teamSize=3)], 6)
codes, code = start(rid, [[0, 1, 2], [3, 4, 5]])
live_put(codes[0], lambda j, h: PAR[h] - 1, range(5))
ok(board(code)['matches'][0]['thru'] == 0 and board(code)['teams'][0]['pos'] is None, 'ohne Gegner noch kein Stand')
live_put(codes[1], lambda j, h: PAR[h], [2])
m = board(code)['matches'][0]
ok(m['thru'] == 1 and m['status'] == '1UP' and m['leader'] == 1, 'ein gemeinsames Loch', m)
rid = tournament([day('bestball', scoring='holes', teamSize=3)], 3)
flights(rid, [[0, 1, 2]]); ok(call('POST', f'rounds/{rid}/start', {}, A)[0] == 422, 'nur ein Flight')
rid = tournament([day('bbsum', scoring='holes', teamSize=4)], 7)
flights(rid, [[0, 1, 2, 3], [4, 5, 6]]); ok(call('POST', f'rounds/{rid}/start', {}, A)[0] == 422, 'ungleiche Flights bei Aggregate')
for fmt, size in (('bb2of3', 3), ('bb2of4', 4), ('bb123', 3), ('bestball', 4)):
    codes, code, b = duel(fmt, size, [list(range(size)), list(range(size, 2 * size))], lambda j, h: PAR[h])
    ok(b['matches'][0]['status'] == 'AS', fmt, size, 'alles gleich', b['matches'])

print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
