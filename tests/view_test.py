"""Vorschau des Admins als Organisator, Spieler oder Zuschauer: python tests/view_test.py [http://127.0.0.1:8012] [PIN]"""
import json, random, sys, urllib.request, urllib.error
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8012') + '/api.php?p='
PIN = sys.argv[2] if len(sys.argv) > 2 else '1234test'
R = random.randint(1000, 9999)
fails = []


def call(m, p, b=None, token=None, view=None, player=None):
    h = {'Content-Type': 'application/json'}
    if token: h['X-Token'] = token
    if view: h['X-View-As'] = view
    if player: h['X-Player'] = player
    req = urllib.request.Request(B + p, data=None if b is None else json.dumps(b).encode(), headers=h, method='GET' if m == 'GET' else 'POST')
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def ok(c, *m):
    if not c: fails.append(m); print('FEHLER', *m)


A = call('POST', 'login', {'pin': PIN})[1]['token']
mail = f'vera{R}@example.org'
s, d = call('POST', 'register', dict(name='Vera Vorschau', email=mail, password='geheim-123', consent=True, terms=True))
ok(s == 200 and 'token' in d, 'Organisator anlegen (Testserver ohne E-Mail)', d)
O = d['token']
oid = [u for u in call('GET', 'admin', token=A)[1]['users'] if u['email'] == mail][0]['id']
demo = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == 'demo'][0]
cid = call('POST', 'courses', dict(demo, name='Vorschauplatz'), token=A)[1]['id']
base = dict(course=cid, format='stableford', scoring='stableford', allowance=95, time='09:00', gap=10, startTee=1)
for multi in (False, True):
    body = dict(name=f'Vorschau {multi}', me=dict(hi=14.2, gender='W'), **(dict(days=[dict(base, date='2027-06-01'), dict(base, date='2027-06-02')]) if multi else dict(base, date='2027-06-01')))
    s, r = call('POST', 'rounds', body, token=O); ok(s == 200, 'Turnier', r)
    rid = r['id']
    for i in range(5): call('POST', f'rounds/{rid}/squad', dict(first=f'P{i}', last='Test', hi=8 + i * 4, gender='M'), token=O)
    call('POST', f'rounds/{rid}/squad', dict(first='Vor', last='Ab', hi='', gender=''), token=O)
    g = call('GET', 'rounds/' + rid, token=O)[1]
    ids = [p['id'] for p in g['squad'] if not p['pending']]
    call('POST', f'rounds/{rid}/flights', {'flights': [{'players': [{'id': i} for i in ids[:3]]}, {'players': [{'id': i} for i in ids[3:]]}]}, token=O)
    ok(call('POST', f'rounds/{rid}/start', {}, token=O)[0] == 200, 'start')
    g = call('GET', 'rounds/' + rid, token=O)[1]
    inv, code, fcode = g['invite'], g['code'], g['round']['flights'][0]['code']
    p1 = [p for p in g['squad'] if p['id'] == ids[1]][0]
    pend = [p for p in g['squad'] if p['pending']][0]

    # Organisator
    s, me = call('GET', 'me', token=A, view='org:' + oid)
    ok(me['role'] == 'org' and me['name'] == 'Vera Vorschau' and me['profile'] is not None, multi, 'me als Organisator', me)
    lst = call('GET', 'rounds', token=A, view='org:' + oid)[1]
    ok(lst and all(x['owner'] == 'Vera Vorschau' for x in lst) and 'ownerId' not in lst[0], multi, 'nur eigene Turniere', lst)
    ok(call('GET', 'admin', token=A, view='org:' + oid)[0] == 403, multi, 'kein Admin-Bereich')
    ok(call('GET', 'rounds/' + rid, token=A, view='org:' + oid)[1]['invite'] == inv, multi, 'Turnier als Organisator')
    ok(call('GET', 'join/' + inv, token=A, view='org:' + oid)[1]['me']['host'], multi, 'Organisator spielt mit')
    ok(call('GET', 'live/' + fcode, token=A, view='org:' + oid)[1]['user']['org'], multi, 'Organisator am Flight')
    ok(call('GET', 'me', token=A, view='org:nichtda')[0] == 404, multi, 'unbekannter Organisator')

    # Gast und Spieler
    ok(call('GET', 'me', token=A, view='guest')[1]['role'] is None, multi, 'me als Gast')
    ok(call('GET', 'rounds', token=A, view='guest')[0] == 401, multi, 'Gast ohne Turnierliste')
    ok(call('GET', 'join/' + inv, token=A, view='guest')[1]['me'] is None, multi, 'Einladung als Gast')
    j = call('GET', 'join/' + inv, token=A, view='player:' + p1['id'])[1]
    ok(j['me'] and j['me']['first'] == p1['first'] and not j['me']['host'], multi, 'Einladung als Spieler', j.get('me'))
    j = call('GET', 'join/' + inv, token=A, view='player:' + pend['id'])[1]
    ok(j['me'] and j['me']['first'] == 'Vor', multi, 'vorab eingetragener Spieler', j.get('me'))
    lv = call('GET', 'live/' + fcode, token=A, view='guest')[1]
    ok(lv['user']['name'] is None and not lv['user']['org'], multi, 'Flight als Gast', lv.get('user'))
    lv = call('GET', 'live/' + fcode, token=A, view='player:' + p1['id'])[1]
    ok(lv['user'] and lv['user']['name'].endswith(p1['first']) and not lv['user']['org'], multi, 'Flight als Spieler', lv.get('user'))
    ok(call('GET', 'live/' + code, token=A, view='guest')[0] == 200, multi, 'Live-Rangliste')
    if multi: ok(call('GET', 'total/' + code, token=A, view='guest')[0] == 200, multi, 'Gesamtwertung')
    st = call('GET', 'rounds/' + rid, token=O)[1]['status']
    ok(all(x['phones'] == 0 for x in st), multi, 'Vorschau zählt kein Handy', st)

    # Nur der Admin darf Vorschau, und nur beim Lesen
    ok(call('GET', 'join/' + inv, token=O, view='player:' + p1['id'])[1]['me']['host'], multi, 'Organisator kann keine Vorschau')
    ok(call('GET', 'join/' + inv, view='player:' + p1['id'])[1]['me'] is None, multi, 'ohne Anmeldung keine Vorschau')
    ok(call('GET', 'me', token=O, view='guest')[1]['role'] == 'org', multi, 'Organisator bleibt Organisator')
    s, x = call('POST', f'live/{fcode}/scores', {'items': []}, token=A, view='guest')
    ok(s not in (401, 403), multi, 'Schreiben ignoriert die Vorschau (die App sperrt es)', s, x)
    ok(call('GET', 'admin', token=A)[0] == 200, multi, 'ohne Vorschau wieder Admin')
    print('ok' if not fails else '..', 'mehrtägig' if multi else 'eintägig')
print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
