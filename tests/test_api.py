"""Test der Schnittstelle gegen einen laufenden lokalen Server: python tests/test_api.py http://127.0.0.1:8012 PIN
Mehrere Adressen mit Komma testen gleichzeitige Zugriffe auf dieselbe Datenbank."""
import json, random, sys, threading, urllib.error, urllib.request
BASE, PIN = sys.argv[1:3]


def call(method, p, body=None, token='', q=''):
    m = f'&m={method}' if method in ('PUT', 'DELETE') else ''
    req = urllib.request.Request(f'{random.choice(BASE.split(","))}/api.php?p={p}{m}{q}', method='GET' if method == 'GET' else 'POST',
                                 data=None if body is None and method == 'GET' else json.dumps(body or {}).encode(), headers={'X-Token': token})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def ok(cond, what):
    if not cond:
        sys.exit('FEHLER: ' + str(what))


me = call('GET', 'me')[1]
ok(call('GET', 'courses')[0] == 401, 'Plätze ohne Anmeldung')
ok(call('POST', 'import/scorecard')[0] == 401, 'Import ohne Anmeldung')
if me['canSetup']:
    call('POST', 'setup', {'pin': PIN})
ok(call('POST', 'setup', {'pin': 'hacker99'})[0] == 403, 'zweite PIN')
ok(call('POST', 'login', {'pin': 'falsch'})[0] == 403, 'falsche PIN')
T = call('POST', 'login', {'pin': PIN})[1]['token']
org = lambda m, p, b=None: call(m, p, b, T)
P = lambda n, **k: dict(name=n, hi=10, tee='gelb', gender='M', **k)
body = dict(name='Test Ü', date='2026-12-07', course='demo', format='stableford', allowance=95, flights=[dict(players=[P('A'), P('B')]), dict(players=[P('C')])])
s, r = org('POST', 'rounds', body)
ok(s == 200, r)
rid = r['id']
r = org('GET', f'rounds/{rid}')[1]
f1, f2 = [f['code'] for f in r['round']['flights']]
a, c = [f['players'][0]['id'] for f in r['round']['flights']]
post = lambda code, **i: call('POST', f'live/{code}/scores', {'items': [i]})
ok(post(r['code'], unit=a, hole=0, strokes=4)[0] == 403, 'Zuschauer darf nicht schreiben')
s, d = post(f1.lower(), unit=a, hole=0, strokes=4)
ok(d['units'][0]['scores'] == {'0': 4}, d)
post(f1, unit=a, hole=0, strokes=9, age=600)
post(f1, unit=c, hole=0, strokes=1)
ok(post(f1, unit=a, hole=1, strokes=99)[0] == 422, 'unsinniger Score')
v = call('GET', f"live/{r['code']}")[1]
ok(v['units'] == [] and v['board']['netto'][0]['points'] == 3 and all(x['thru'] == 0 for x in v['board']['netto'][1:]), v)
ok(call('GET', f"live/{r['code']}", q=f"&v={v['version']}")[1].get('same'), 'Version')
call('GET', f'live/{f1}', q='&d=handy1')
ok(list(org('GET', f'rounds/{rid}')[1]['phones'].values()) == [1, 0], 'Handys')
# 30 gleichzeitige Eingaben: nichts darf verloren gehen
res = []
b = r['round']['flights'][0]['players'][1]['id']
ts = [threading.Thread(target=lambda u=u, h=h: res.append(post(f1, unit=u, hole=h, strokes=5)[0])) for u in (a, b) for h in range(2, 17)]
[t.start() for t in ts]; [t.join() for t in ts]
d = call('GET', f'live/{f1}')[1]
ok(set(res) == {200} and [len(u['scores']) for u in d['units']] == [16, 15] and d['version'] == v['version'] + 30, (res, d['version']))
post(f1, unit=a, hole=2, strokes=None)
ok('2' not in call('GET', f'live/{f1}')[1]['units'][0]['scores'], 'Score löschen')
# Bearbeiten behält Links und Scores
body['flights'] = r['round']['flights'][:1]
ok(org('PUT', f'rounds/{rid}', body)[0] == 200, 'Bearbeiten')
ok(call('GET', f'live/{f1}')[1]['units'][0]['scores']['0'] == 4 and call('GET', f'live/{f2}')[0] == 404, 'Links')
org('POST', f'rounds/{rid}/finish', {'finished': True})
ok(post(f1, unit=a, hole=1, strokes=4)[0] == 409, 'abgeschlossen')
ok(org('POST', 'rounds', dict(body, format='fourball_match'))[0] == 422, 'Teamgröße')
# Abschlag nur mit Tabelle: Index außerhalb wird abgelehnt
course = [x for x in org('GET', 'courses')[1] if x['id'] == 'demo'][0]
course['tees'] = [dict(id='t', name='Tab', par=73, table=[{'from': 0, 'to': 12.5, 'ch': 5}])]
cid = org('POST', 'courses', course)[1]['id']
one = lambda hi: org('POST', 'rounds', dict(body, course=cid, flights=[dict(players=[dict(name='A', hi=hi, tee='t', gender='W')])]))
s, r2 = one(10)
ok(s == 200 and one(20)[0] == 422, r2)
for bad in (dict(course, holes=course['holes'][:10]), dict(course, country='de'), dict(course, name=['x']), dict(course, tees=[])):
    ok(org('POST', 'courses', bad)[0] == 422, bad)
for p in (f'rounds/{rid}', f"rounds/{r2['id']}", f'courses/{cid}'):
    ok(org('DELETE', p)[0] == 200, p)
ok(call('GET', f'live/{f1}')[0] == 404 and org('GET', f'rounds/{rid}')[0] == 404, 'gelöscht')
# Admin: PIN ändern meldet andere Geräte ab
ok(call('GET', 'admin')[0] == 401 and call('GET', 'backup')[0] == 401, 'Admin ohne Anmeldung')
s, d = org('GET', 'admin')
ok(s == 200 and d['open'] == [], d)
ok(org('GET', 'backup')[1]['courses'][0]['id'] == 'demo', 'Sicherung')
if not d['pinInConfig']:
    T2 = call('POST', 'login', {'pin': PIN})[1]['token']
    ok(org('POST', 'pin', {'old': 'falsch', 'new': 'neue-pin-1'})[0] == 403, 'PIN ändern mit falscher PIN')
    ok(org('POST', 'pin', {'old': PIN, 'new': 'neue-pin-1'})[0] == 200, 'PIN ändern')
    ok(call('GET', 'courses', token=T2)[0] == 401 and org('GET', 'courses')[0] == 200, 'andere Geräte abgemeldet')
    ok(org('POST', 'pin', {'old': 'neue-pin-1', 'new': PIN})[0] == 200, 'PIN zurück')
org('POST', 'logout')
ok(org('GET', 'admin')[0] == 401, 'abgemeldet')
print('Alle Tests bestanden')
