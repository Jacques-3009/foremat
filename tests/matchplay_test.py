"""Matchplay und Matchplay mit Vorgabe. python tests/matchplay_test.py [http://127.0.0.1:8012] [PIN]"""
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
lst = {e['key']: e for e in call('GET', 'me', token=A)[1]['formatList']}
ok(lst['matchplay']['cat'] == 'single' and lst['matchplay_hcp']['cat'] == 'single' and not lst['matchplay']['off'], 'Matchplay in Einzel- & Grundformate')
demo = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == 'demo'][0]
cid = call('POST', 'courses', dict(demo, name='Matchplatz'), A)[1]['id']
PAR = [h['par'] for h in demo['holes']]
SI = [h['si'] for h in demo['holes']]
hard = sorted(range(18), key=lambda h: SI[h])


def day(fmt, **k):
    return dict(dict(course=cid, date='2027-05-01', format=fmt, allowance=0, time='09:00', gap=10, startTee=1, holes='all'), **k)


def setup(fmt, cup=0, days=None):
    body = dict(name=f'{fmt} {cup}', teamCup=cup, **({'days': days} if days else day(fmt)))
    s, r = call('POST', 'rounds', body, A); ok(s == 200, fmt, 'anlegen', r)
    rid = r['id']
    for i in range(4): call('POST', f'rounds/{rid}/squad', dict(first=f'M{i}', last='Spieler', hi=5 + i * 8, gender='M'), A)
    return rid


def start(rid, n=4):
    g = call('GET', 'rounds/' + rid, token=A)[1]
    ids = [p['id'] for p in g['squad'] if not p['host']][:n]
    ok(call('POST', f'rounds/{rid}/flights', {'flights': [{'players': [{'id': x} for x in ids[:3]]}]}, A)[0] == 200, 'Flight speichern')
    ok(call('POST', f'rounds/{rid}/start', {}, A)[0] == 422, 'ungerade Spielerzahl abgelehnt')
    ok(call('POST', f'rounds/{rid}/flights', {'flights': [{'players': [{'id': x} for x in ids]}]}, A)[0] == 200, 'Flight')
    s, x = call('POST', f'rounds/{rid}/start', {}, A); ok(s == 200, 'Start', x)
    g = call('GET', 'rounds/' + rid, token=A)[1]
    return g['round']['flights'][0]['code'], g['code']


def enter(fc, vals):
    lv = call('GET', 'live/' + fc, token=A)[1]
    for k, u in enumerate(lv['units']):
        s, x = call('POST', f'live/{fc}/scores', {'items': [dict(unit=u['id'], hole=h, strokes=vals(k, h)) for h in range(18)]}, A); ok(s == 200, 'Scores', x)
    return lv


for cup in (0, 2):
    # Matchplay: Spieler 1 (k=0) gewinnt Loch 1-3, Rest gleich -> 3 auf; zweite Partie: k=3 gewinnt 10 Löcher -> vorzeitig
    rid = setup('matchplay', cup)
    fc, code = start(rid)
    lv = enter(fc, lambda k, h: PAR[h] - (1 if k == 0 and h < 3 else 0) - (1 if k == 3 and h < 10 else 0))
    ok('give' not in lv and all(u['shots'] == [0] * 18 for u in lv['units']), 'Matchplay ohne Vorgabe')
    b = call('GET', 'live/' + code)[1]
    m = b['board']['matches']
    ok(b['board']['type'] == 'match' and len(m) == 2, 'zwei Partien', b['board'])
    ok(m[0]['status'] == '3&2' and m[0]['leader'] == 1 and m[0]['done'] and m[0]['thru'] == 16, 'Partie 1: 3&2', m[0])
    ok(m[1]['leader'] == -1 and '&' in m[1]['status'], 'Partie 2 vorzeitig entschieden', m[1])
    ok(call('POST', f'live/{fc}/give', {'match': 0, 'to': 1, 'n': 3}, A)[0] == 409, 'ohne Vorgabe kein give')
    if cup: ok(b.get('cup') and len(b['cup']['teams']) == 2, 'Teamwertung')

    # Matchplay mit Vorgabe: k=0 spielt Par, k=1 immer Bogey; k=1 bekommt 18 Schläge -> alle Löcher geteilt
    rid = setup('matchplay_hcp', cup)
    fc, code = start(rid)
    lv = call('GET', 'live/' + fc, token=A)[1]
    ok(lv['agreed'] and len(lv['give']) == 2 and lv['give'][0]['n'] == 0, 'Vorgabe-Feld', lv.get('give'))
    s, lv = call('POST', f'live/{fc}/give', {'match': 0, 'to': 1, 'n': 18}, A); ok(s == 200, 'Vorgabe speichern', lv)
    s, lv = call('POST', f'live/{fc}/give', {'match': 1, 'to': 0, 'n': 3}, A); ok(s == 200, 'Vorgabe Partie 2')
    u = lv['units']
    ok(u[1]['shots'] == [1] * 18 and u[0]['shots'] == [0] * 18 and u[1]['ph'] == '18', '18 Schläge für Spieler 2', u[1]['shots'])
    ok([h for h in range(18) if u[2]['shots'][h]] == sorted(hard[:3]) and u[3]['shots'] == [0] * 18, '3 Schläge auf den schwersten Löchern', u[2]['shots'])
    ok(call('POST', f'live/{fc}/give', {'match': 2, 'to': 0, 'n': 1}, A)[0] == 422 and call('POST', f'live/{fc}/give', {'match': 0, 'to': 0, 'n': 99}, A)[0] == 422, 'ungültige Vorgabe')
    ok(call('POST', f'live/{code}/give', {'match': 0, 'to': 0, 'n': 1})[0] == 403, 'Zuschauer darf nicht')
    ok(call('POST', f'live/{fc}/give', {'match': 0, 'to': 0, 'n': 1})[0] == 401, 'ohne Login nicht')
    enter(fc, lambda k, h: PAR[h] + (1 if k == 1 else 0) + (1 if k == 2 and h in hard[:3] else 0))
    m = call('GET', 'live/' + code)[1]['board']['matches']
    ok(m[0]['status'] == 'geteilt' and m[0]['done'], 'Vorgabe gleicht aus', m[0])
    ok(m[1]['status'] == 'geteilt', 'Partie 2 mit 3 Schlägen geteilt', m[1])
    s, x = call('POST', f'live/{fc}/card', {'do': 'save'}, A); ok(s == 200, 'speichern', x)
    ok(call('POST', f'live/{fc}/give', {'match': 0, 'to': 1, 'n': 2}, A)[0] == 409, 'nach dem Speichern gesperrt')
    print('ok' if not fails else '..', 'Teamwertung' if cup else 'ohne Teams')

# Mehrtägig: Tag 1 Matchplay mit Vorgabe, Tag 2 Stableford; Vorgabe bleibt beim Neuspeichern derselben Flights
rid = setup('x', 0, days=[day('matchplay_hcp'), day('stableford', date='2027-05-02', scoring='stableford', allowance=95, counts=True)])
t = call('GET', 'rounds/' + rid, token=A)[1]
d1 = t['days'][0]['id']
fc, code = start(d1)
call('POST', f'live/{fc}/give', {'match': 0, 'to': 1, 'n': 5}, A)
g = call('GET', 'rounds/' + d1, token=A)[1]
ok(g['round']['flights'][0].get('give') == [[1, 5]], 'gespeichert', g['round']['flights'][0].get('give'))
tot = call('GET', 'total/' + code)[1]
ok(tot['days'][0]['format'] == 'Matchplay mit Vorgabe' and not tot['days'][0]['counts'], 'zählt nicht zur Gesamtwertung', tot['days'][0])
# Vorgabe schon in der Flight-Einteilung (vor dem Start)
rid = setup('matchplay_hcp', 0)
g = call('GET', 'rounds/' + rid, token=A)[1]
ids = [p['id'] for p in g['squad'] if not p['host']][:4]
fl = lambda order, give=None: {'flights': [dict({'players': [{'id': x} for x in order]}, **({'give': give} if give is not None else {}))]}
for bad in ([[2, 3]], [[0, 99]], [[0, 1], [0, 1], [0, 1]], 'x', [[0]]):
    ok(call('POST', f'rounds/{rid}/flights', fl(ids, bad), A)[0] == 422, 'ungültige Vorgabe in Flights', bad)
s, x = call('POST', f'rounds/{rid}/flights', fl(ids, [[1, 4], [0, 2]]), A); ok(s == 200, 'Vorgabe mit Flights', x)
f0 = call('GET', 'rounds/' + rid, token=A)[1]['round']['flights'][0]
ok(f0.get('give') == [[1, 4], [0, 2]], 'gespeichert', f0.get('give'))
call('POST', f'rounds/{rid}/flights', {'flights': [{'id': f0['id'], 'players': [{'id': x} for x in ids]}]}, A)
ok(call('GET', 'rounds/' + rid, token=A)[1]['round']['flights'][0].get('give') == [[1, 4], [0, 2]], 'bleibt ohne give bei gleicher Paarung')
call('POST', f'rounds/{rid}/flights', {'flights': [{'id': f0['id'], 'players': [{'id': x} for x in [ids[1], ids[0], ids[2], ids[3]]]}]}, A)
ok('give' not in call('GET', 'rounds/' + rid, token=A)[1]['round']['flights'][0], 'neue Paarung ohne Vorgabe')
call('POST', f'rounds/{rid}/flights', fl(ids, [[1, 4], [0, 2]]), A)
s, x = call('POST', f'rounds/{rid}/start', {}, A); ok(s == 200, 'Start', x)
g = call('GET', 'rounds/' + rid, token=A)[1]
lv = call('GET', 'live/' + g['round']['flights'][0]['code'], token=A)[1]
ok([(x['to'], x['n']) for x in lv['give']] == [(1, 4), (0, 2)] and lv['units'][1]['ph'] == '4' and lv['units'][2]['ph'] == '2', 'Live zeigt die Vorgabe aus den Flights', lv['give'])
ok(sum(lv['units'][1]['shots']) == 4 and sum(lv['units'][0]['shots']) == 0, 'Schläge verteilt')
s = call('POST', 'rounds', dict(day('matchplay'), name='ohne', teamCup=0), A)[1]['id']
for i in range(2): call('POST', f'rounds/{s}/squad', dict(first=f'N{i}', last='X', hi=10, gender='M'), A)
p2 = [p['id'] for p in call('GET', 'rounds/' + s, token=A)[1]['squad'] if not p['host']]
call('POST', f'rounds/{s}/flights', fl(p2, [[1, 4]]), A)
ok('give' not in call('GET', 'rounds/' + s, token=A)[1]['round']['flights'][0], 'Matchplay ohne Vorgabe speichert keine')
print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
