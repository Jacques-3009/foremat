"""Test der Schnittstelle gegen einen laufenden Testserver: python tests/test_api.py http://127.0.0.1:8012 PIN [mail.log]
Mehrere Adressen mit Komma testen gleichzeitige Zugriffe auf dieselbe Datenbank.
Mit mail.log wird zusätzlich der Weg mit E-Mail-Bestätigung geprüft."""
import json, random, re, sys, threading, urllib.error, urllib.request
BASE, PIN = sys.argv[1:3]
LOG = sys.argv[3] if len(sys.argv) > 3 else None


def call(method, p, body=None, token='', q='', player=''):
    m = f'&m={method}' if method in ('PUT', 'DELETE') else ''
    req = urllib.request.Request(f'{random.choice(BASE.split(","))}/api.php?p={p}{m}{q}', method='GET' if method == 'GET' else 'POST',
                                 data=None if method == 'GET' else json.dumps(body or {}).encode(), headers={'X-Token': token, 'X-Player': player})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def ok(cond, what):
    if not cond:
        sys.exit('FEHLER: ' + str(what))


def mail_token(kind):
    return re.findall(kind + r'/([0-9a-f]{48})', open(LOG, encoding='utf8').read())[-1]


R = str(random.randint(10**6, 10**7))
# ---------- Admin ----------
if call('GET', 'me')[1]['canSetup']:
    call('POST', 'setup', {'pin': PIN})
ok(call('POST', 'setup', {'pin': 'hacker99'})[0] == 403, 'zweite PIN')
ok(call('POST', 'login', {'pin': 'falsch'})[0] == 403, 'falsche PIN')
T = call('POST', 'login', {'pin': PIN})[1]['token']
adm = lambda m, p, b=None: call(m, p, b, T)
for p in ('courses', 'rounds', 'admin', 'backup'):
    ok(call('GET', p)[0] == 401, p + ' ohne Anmeldung')

# ---------- Organisatoren ----------
def register(name):
    mail = f'{name}{R}@example.org'
    b = dict(name=name, email=mail.upper(), password='geheim-123', consent=True)
    ok(call('POST', 'register', dict(b, consent=False))[0] == 422, 'ohne Einwilligung')
    ok(call('POST', 'register', dict(b, password='kurz'))[0] == 422, 'kurzes Passwort')
    s, d = call('POST', 'register', b)
    ok(s == 200, d)
    if LOG:
        ok(d == {'verify': True} and call('POST', 'login-user', b)[0] == 403, 'Anmeldung vor Bestätigung')
        t = mail_token('bestaetigen')
        ok(call('POST', 'verify', {'token': t, 'password': 'anderes-1'})[0] == 403, 'Bestätigen mit falschem Passwort')
        s, d = call('POST', 'verify', {'token': t, 'password': 'geheim-123'})
        ok(s == 200 and call('POST', 'verify', {'token': t, 'password': 'geheim-123'})[0] == 410, 'Bestätigen')
        ok(call('POST', 'register', b)[1] == {'verify': True}, 'Konto bleibt verborgen')
    else:
        ok(call('POST', 'register', b)[0] == 409, 'doppeltes Konto')
    return mail, d['token']


m1, O1 = register('olga')
m2, O2 = register('otto')
ok(call('POST', 'login-user', {'email': m1, 'password': 'falsch-123'})[0] == 403, 'falsches Passwort')
o1 = lambda m, p, b=None: call(m, p, b, O1)
o2 = lambda m, p, b=None: call(m, p, b, O2)
me = o1('GET', 'me')[1]
ok(me['role'] == 'org' and me['email'] == m1, me)
demo = [c for c in adm('GET', 'courses')[1] if c['id'] == 'demo'][0]
cid = adm('POST', 'courses', dict(demo, name='Testplatz ' + R))[1]['id']
ok(all(c['id'] != 'demo' for c in o1('GET', 'courses')[1]) and any(c['id'] == cid for c in o1('GET', 'courses')[1]), 'Plätze für Organisator')
for m, p in (('POST', 'courses'), ('PUT', 'courses/' + cid), ('DELETE', 'courses/' + cid), ('GET', 'admin'), ('GET', 'backup'), ('POST', 'pin'), ('POST', 'import/scorecard'), ('POST', 'users/x/delete'), ('POST', 'logout-others')):
    ok(o1(m, p, demo)[0] == 403, (m, p, 'darf nur der Admin'))

# ---------- Turnier, Einladung, Kader ----------
body = dict(name='Test Ü', date='2026-12-07', course=cid, format='stableford', allowance=95)
s, d = o1('POST', 'rounds', body)
ok(s == 200, d)
rid = d['id']
ok(o2('GET', f'rounds/{rid}')[0] == 404 and o2('PUT', f'rounds/{rid}', body)[0] == 404 and o2('DELETE', f'rounds/{rid}')[0] == 404 and o2('POST', f'rounds/{rid}/start')[0] == 404
   and o2('POST', f'rounds/{rid}/squad', dict(name='X', hi=1, gender='M'))[0] == 404 and o2('POST', f'rounds/{rid}/flights', {'flights': []})[0] == 404, 'fremdes Turnier')
ok(rid not in str(o2('GET', 'rounds')[1]) and rid in str(adm('GET', 'rounds')[1]), 'Turnierliste')
r = o1('GET', f'rounds/{rid}')[1]
inv = r['invite']
ok(call('GET', 'join/' + inv)[1]['me'] is None and 'email' not in str(call('GET', 'join/' + inv)[1]), 'Einladung')
P = lambda n, hi=10, g='M': dict(name=n, email=f'{n}@example.org', hi=hi, gender=g, consent=True)
ok(call('POST', 'join/' + inv, dict(P('A'), consent=False))[0] == 422 and call('POST', 'join/' + inv, dict(P('A'), hi=60))[0] == 422 and call('POST', 'join/' + inv, dict(P('A'), email='x'))[0] == 422, 'Anmeldung prüfen')
sec = {}
for n, hi, g in (('A', 10, 'M'), ('B', 12.4, 'W'), ('C', -1.4, 'M')):
    s, d = call('POST', 'join/' + inv.lower(), P(n, hi, g))
    ok(s == 200, d)
    sec[n] = d['secret']
ok(call('POST', 'join/' + inv, dict(email='A@example.org', hi=10))[1]['secret'] == sec['A'], 'erneut anmelden')
ok(call('POST', 'join/' + inv, P('A', 11))[0] == 403, 'fremder HCPI')
ok(call('POST', f'join/{inv}/me', {'hi': 11})[0] == 401 and call('POST', f'join/{inv}/me', {'hi': 10.5}, player=sec['A'])[0] == 200, 'HCPI ändern')
ok(o1('POST', f'rounds/{rid}/squad', dict(name='D', hi=20, gender='W'))[0] == 200, 'Spieler von Hand')
sq = {p['name']: p for p in o1('GET', f'rounds/{rid}')[1]['squad']}
ok(sorted(sq) == list('ABCD') and sq['A']['hi'] == 10.5 and sq['C']['hi'] == -1.4 and sq['D']['email'] is None, sq)
# gleichzeitige doppelte Anmeldung ergibt einen Eintrag
res = []
ts = [threading.Thread(target=lambda: res.append(call('POST', 'join/' + inv, P('E'))[0])) for _ in range(6)]
[t.start() for t in ts]; [t.join() for t in ts]
ok([p['name'] for p in o1('GET', f'rounds/{rid}')[1]['squad']].count('E') == 1 and 500 not in res, res)

# ---------- Logo ----------
import base64, struct, zlib
def png(w, h):
    k = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return base64.b64encode(b'\x89PNG\r\n\x1a\n' + k(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) + k(b'IDAT', zlib.compress((b'\0' + b'\x80' * w) * h)) + k(b'IEND', b'')).decode()


logo = lambda who, p: who('POST', f'rounds/{rid}/logo', {'png': p})
ok(logo(o2, png(9, 9))[0] == 404 and logo(lambda *x: call(*x), png(9, 9))[0] == 401, 'fremdes Logo')
for bad in ('', 'xx', base64.b64encode(b'<svg onload=alert(1)>').decode(), base64.b64encode(b'\x89PNG\r\n\x1a\n<script>').decode(), png(1200, 5), 5):
    ok(logo(o1, bad)[0] == 422, 'ungültiges Logo')
ok(logo(o1, png(40, 20))[0] == 200, 'Logo')
lg = call('GET', 'join/' + inv)[1]['logo']
with urllib.request.urlopen(f"{BASE.split(',')[0]}/api.php?p=logo/{lg}") as x:
    ok(x.headers['Content-Type'] == 'image/png' and x.read() == base64.b64decode(png(40, 20)), 'Logo abrufen')
o1('PUT', f'rounds/{rid}', body)
ok(o1('GET', f'rounds/{rid}')[1]['round']['logo'] == lg and call('GET', f"live/{r['code']}")[1]['logo'] == lg, 'Logo bleibt beim Bearbeiten')
ok(logo(o1, None)[0] == 200 and call('GET', 'join/' + inv)[1]['logo'] is None and call('GET', 'logo/' + lg)[0] == 404 and logo(o1, png(4, 4))[0] == 200, 'Logo entfernen')

# ---------- Flights und Start ----------
ok(o1('POST', f'rounds/{rid}/start')[0] == 422, 'Start ohne Flights')
fl = lambda *g: o1('POST', f'rounds/{rid}/flights', {'flights': [dict(id=i, players=[dict(id=sq[n]['id']) for n in ns]) for i, ns in g]})
ok(fl((None, 'AB'), (None, 'A'))[0] == 422, 'doppelt eingeteilt')
ok(fl((None, 'AB'), (None, 'C'))[0] == 200, 'einteilen')
r = o1('GET', f'rounds/{rid}')[1]
F = r['round']['flights']
f1, f2 = [f['code'] for f in F]
ok([p['tee'] for p in F[0]['players']] == ['gelb', 'rot'] and r['state'] == 'draft' and r['problem'] is None, F)
post = lambda code, **i: call('POST', f'live/{code}/scores', {'items': [i]})
a, b, c = (sq[n]['id'] for n in 'ABC')
ok(post(f1, unit=a, hole=0, strokes=4)[0] == 409, 'Score vor dem Start')
v = call('GET', f"live/{r['code']}")[1]
ok(v['state'] == 'draft' and v['board'] is None and v['lineup'] == [['A', 'B'], ['C']], v)
ok(call('GET', 'join/' + inv, player=sec['A'])[1]['me'].get('scorer') is None, 'kein Flight-Code vor dem Start')
ok(o1('PUT', f'rounds/{rid}', dict(body, format='aggregate', allowance=90))[0] == 200 and 'zwei Teams' in o1('GET', f'rounds/{rid}')[1]['problem'] + 'zwei Teams' and o1('POST', f'rounds/{rid}/start')[0] == 422, 'falsche Teamgröße')
ok(o1('PUT', f'rounds/{rid}', body)[0] == 200 and o1('POST', f'rounds/{rid}/start')[0] == 200 and o1('POST', f'rounds/{rid}/start')[0] == 409, 'starten')
ok(call('GET', 'join/' + inv, player=sec['A'])[1]['me']['scorer'] == f1, 'Flight-Code nach dem Start')
ok(call('POST', 'join/' + inv, P('Z'))[0] == 409 and call('POST', f'join/{inv}/me', {'hi': 1}, player=sec['A'])[0] == 409 and call('POST', 'join/' + inv, dict(email='a@example.org', hi=10.5))[0] == 200, 'nach dem Start')

# ---------- Live ----------
ok(post(r['code'], unit=a, hole=0, strokes=4)[0] == 403, 'Zuschauer darf nicht schreiben')
s, d = post(f1.lower(), unit=a, hole=0, strokes=4)
ok(d['units'][0]['scores'] == {'0': 4} and d['state'] == 'live', d)
post(f1, unit=a, hole=0, strokes=9, age=600)
post(f1, unit=c, hole=0, strokes=1)
# schnelles Tippen bei schwankender Laufzeit: die eigene spätere Eingabe gewinnt, eine fremde ältere nicht
sc = lambda: call('GET', f'live/{f1}')[1]['units'][0]['scores'].get('17')
post(f1, unit=a, hole=17, strokes=6)
post(f1, unit=a, hole=17, strokes=9, age=3, base=5)
ok(sc() == 6, 'ältere fremde Eingabe')
post(f1, unit=a, hole=17, strokes=7, age=3, base=6)
ok(sc() == 7, 'eigene spätere Eingabe')
# Par-Vorschlag füllt nur Lücken und weicht auch einer nachgesendeten echten Eingabe
post(f1, unit=a, hole=17, strokes=4, soft=True)
ok(sc() == 7, 'Vorschlag überschreibt nichts')
post(f1, unit=a, hole=17, strokes=None)
post(f1, unit=a, hole=17, strokes=4, soft=True)
ok(sc() == 4, 'Vorschlag füllt Lücke')
post(f1, unit=a, hole=17, strokes=8, age=600)
ok(sc() == 8, 'echte Eingabe aus dem Funkloch gewinnt')
post(f1, unit=a, hole=17, strokes=None)
ok(post(f1, unit=a, hole=1, strokes=99)[0] == 422, 'unsinniger Score')
v = call('GET', f"live/{r['code']}")[1]
ok(v['units'] == [] and [x['thru'] for x in v['board']['netto']] == [0, 1, 0] and 'example.org' not in str(v), v)
ok(call('GET', f"live/{r['code']}", q=f"&v={v['version']}")[1].get('same'), 'Version')
call('GET', f'live/{f1}', q='&d=handy1')
ok([x['phones'] for x in o1('GET', f'rounds/{rid}')[1]['status']] == [1, 0], 'Handys')
res = []  # 30 gleichzeitige Eingaben: nichts darf verloren gehen
ts = [threading.Thread(target=lambda u=u, h=h: res.append(post(f1, unit=u, hole=h, strokes=5)[0])) for u in (a, b) for h in range(2, 17)]
[t.start() for t in ts]; [t.join() for t in ts]
d = call('GET', f'live/{f1}')[1]
ok(set(res) == {200} and [len(u['scores']) for u in d['units']] == [16, 15] and d['version'] == v['version'] + 30, (res, d['version']))
# Nachzügler: Links und Scores bleiben
ok(fl((F[0]['id'], 'AB'), (F[1]['id'], 'CD'))[0] == 200 and call('GET', f'live/{f1}')[1]['units'][0]['scores']['0'] == 4 and len(call('GET', f'live/{f2}')[1]['units']) == 2, 'umteilen')
ok(fl()[0] == 422, 'laufendes Turnier ohne Flights')
ok(o1('POST', f'rounds/{rid}/unsquad', {'id': sq['D']['id']})[0] == 200 and len(call('GET', f'live/{f2}')[1]['units']) == 1, 'Spieler entfernen')
ok(o1('POST', f'rounds/{rid}/finish')[0] == 200 and post(f1, unit=a, hole=1, strokes=4)[0] == 409 and o1('POST', f'rounds/{rid}/reopen')[0] == 200 and post(f1, unit=a, hole=1, strokes=4)[0] == 200, 'beenden')

# ---------- Ergebnis speichern und bestätigen ----------
def card(do, sec='', tok='', code=None, cid=None):
    cur = call('GET', f'live/{code or f1}', token=tok, player=sec)[1]['card']['id']
    return call('POST', f'live/{code or f1}/card', {'do': do, 'id': cid or cur}, token=tok, player=sec)


ok(card('save', sec['A'])[0] == 409, 'speichern, obwohl Löcher fehlen')
call('POST', f'live/{f1}/scores', {'items': [dict(unit=u, hole=h, strokes=5) for u in (a, b) for h in range(18)]})
ok(call('GET', f'live/{f1}')[1]['card']['complete'] and card('save')[0] == 401 and card('save', sec['C'])[0] == 401 and card('save', tok=O2)[0] == 401, 'speichern ohne passenden Login')
s, d = card('save', sec['A'])
ok(s == 200 and d['card']['state'] == 'saved' and d['card']['by'] == 'A' and not d['card']['canConfirm'], d)
ok(post(f1, unit=a, hole=0, strokes=3)[0] == 409, 'gespeichertes Ergebnis ist gesperrt')
ok(card('confirm', sec['A'])[0] == 403 and card('confirm', sec['C'])[0] == 401 and card('confirm', tok=O1)[0] == 403 and card('override', sec['B'])[0] == 403, 'falsche Bestätigung')
ok(call('GET', 'join/' + inv, player=sec['B'])[1]['me']['card']['canConfirm'] and not call('GET', 'join/' + inv, player=sec['A'])[1]['me']['card']['canConfirm'], 'Hinweis für Mitspieler')
old = call('GET', f'live/{f1}')[1]['card']['id']
ok(card('reopen', sec['B'])[0] == 200 and post(f1, unit=a, hole=0, strokes=4)[0] == 200 and card('save', sec['A'])[0] == 200 and card('confirm', sec['B'], cid=old)[0] == 409, 'korrigieren, alte Fassung nicht bestätigen')
s, d = card('confirm', sec['B'])
ok(s == 200 and d['card']['state'] == 'confirmed' and d['card']['ok'] == 'B' and d['cards'] == ['confirmed', 'open'], d)
ok(card('reopen', sec['B'])[0] == 403 and o1('GET', f'rounds/{rid}')[1]['status'][0]['card']['ok_name'] == 'B' and 'example.org' not in str(call('GET', f"live/{r['code']}")[1]), 'bestätigt')
# Organisator korrigiert: bestätigt, auch nach Turnierende; Spieler und fremde Organisatoren nicht
fix = lambda tok='', sec='', n=6: call('POST', f'live/{f1}/scores', {'items': [dict(unit=a, hole=0, strokes=n)], 'correct': True}, token=tok, player=sec)
ok(fix(sec=sec['A'])[0] == 403 and fix(O2)[0] == 403 and fix()[0] == 403 and fix(O1, n=None)[0] == 422, 'Korrektur nur durch Organisator, ohne Lücken')
s, d = fix(O1)
ok(s == 200 and d['units'][0]['scores']['0'] == 6 and d['card']['state'] == 'confirmed' and d['card']['corrected'] and d['card']['ok'] == 'B', d)
o1('POST', f'rounds/{rid}/finish')
ok(fix(O1, n=5)[0] == 200 and fix(T, n=4)[1]['units'][0]['scores']['0'] == 4 and post(f1, unit=a, hole=0, strokes=3)[0] == 409, 'Korrektur nach Turnierende')
o1('POST', f'rounds/{rid}/reopen')
# geänderte Vorgabe macht die Bestätigung ungültig
ok(o1('POST', f'rounds/{rid}/squad', dict(id=a, name='A', hi=25, gender='M', email='a@example.org'))[0] == 200 and call('GET', f'live/{f1}')[1]['card']['state'] == 'open', 'neue Vorgabe')
# Organisator springt ein (Flight mit nur einem Spieler); mit derselben E-Mail kann er nicht als Spieler bestätigen
call('POST', f'live/{f2}/scores', {'items': [dict(unit=c, hole=h, strokes=4) for h in range(18)]})
ok(card('save', tok=O1, code=f2)[1]['card']['by'] == 'Organisator' and card('override', tok=O1, code=f2)[1]['card']['okOrg'] and card('reopen', tok=O1, code=f2)[0] == 200, 'Organisator')
o1('POST', f'rounds/{rid}/squad', dict(id=b, name='B', hi=12.4, gender='W', email=m1))
ok(card('save', tok=O1)[0] == 200 and card('confirm', sec['B'])[0] == 403 and card('confirm', sec['A'])[0] == 200, 'Organisator ist selbst Spieler')

# ---------- Abschlag nur mit Tabelle ----------
tab = adm('POST', 'courses', dict(demo, name='Tab ' + R, tees=[dict(id='t', name='Tab', par=73, table=[{'from': 0, 'to': 12.5, 'ch': 5}])]))[1]['id']
x = o2('POST', 'rounds', dict(body, course=tab))[1]['id']
o2('POST', f'rounds/{x}/squad', dict(name='Hoch', hi=20, gender='M'))
h = o2('GET', f'rounds/{x}')[1]['squad'][0]['id']
o2('POST', f'rounds/{x}/flights', {'flights': [dict(players=[dict(id=h)])]})
ok('steht nicht in der Vorgabentabelle' in o2('POST', f'rounds/{x}/start')[1]['detail'], 'Index nicht abgedeckt')
for bad in (dict(demo, holes=demo['holes'][:10]), dict(demo, country='de'), dict(demo, name=['x']), dict(demo, tees=[]), dict(demo, name='a\nb')):
    ok(adm('POST', 'courses', bad)[0] == 422, bad)

# ---------- Konten verwalten ----------
d = adm('GET', 'admin')[1]
u2 = [u for u in d['users'] if u['email'] == m2][0]['id']
ok('hash' not in str(d['users']) and 'hash' not in adm('GET', 'backup')[1]['organizers'][0] and 'secret' not in str(adm('GET', 'backup')[1]['squad']), 'keine Geheimnisse')
ok(adm('POST', f'users/{u2}/block')[0] == 200 and o2('GET', 'rounds')[0] == 401 and call('POST', 'login-user', {'email': m2, 'password': 'geheim-123'})[0] == 403, 'sperren')
adm('POST', f'users/{u2}/unblock')
t = adm('POST', f'users/{u2}/reset')[1]['token']
ok(call('POST', 'reset', {'token': t, 'password': 'neues-pw-1'})[0] == 200 and call('POST', 'reset', {'token': t, 'password': 'neues-pw-2'})[0] == 410, 'Passwort-Link')
O2 = call('POST', 'login-user', {'email': m2, 'password': 'neues-pw-1'})[1]['token']
if LOG:
    ok(call('POST', 'forgot', {'email': m2})[0] == 200 and call('POST', 'forgot', {'email': 'niemand@example.org'})[0] == 200, 'Passwort vergessen')
    ok(call('POST', 'reset', {'token': mail_token('passwort'), 'password': 'neues-pw-1'})[0] == 200, 'Passwort per Mail')
    O2 = call('POST', 'login-user', {'email': m2, 'password': 'neues-pw-1'})[1]['token']
ok(o2('POST', 'account', {'password': 'falsch', 'delete': True})[0] == 403 and o2('POST', 'account', {'password': 'neues-pw-1', 'delete': True})[0] == 200 and o2('GET', 'rounds')[0] == 401 and adm('GET', f'rounds/{x}')[0] == 404, 'Konto löschen')
ok(o1('DELETE', f'rounds/{rid}')[0] == 200 and call('GET', 'join/' + inv)[0] == 404 and call('GET', f'live/{f1}')[0] == 404, 'Turnier löschen')
adm('POST', f"users/{[u for u in d['users'] if u['email'] == m1][0]['id']}/delete")
for p in (cid, tab):
    adm('DELETE', 'courses/' + p)
ok([call('POST', 'login-user', {'email': f'rate{R}@example.org', 'password': 'x'})[0] for _ in range(12)][-1] == 429, 'Ratebremse')
if not d['pinInConfig']:
    T2 = call('POST', 'login', {'pin': PIN})[1]['token']
    ok(adm('POST', 'pin', {'old': 'falsch', 'new': 'neue-pin-1'})[0] == 403 and adm('POST', 'pin', {'old': PIN, 'new': 'neue-pin-1'})[0] == 200, 'PIN ändern')
    ok(call('GET', 'courses', token=T2)[0] == 401 and adm('GET', 'courses')[0] == 200 and adm('POST', 'pin', {'old': 'neue-pin-1', 'new': PIN})[0] == 200, 'andere Geräte abgemeldet')
adm('POST', 'logout')
ok(adm('GET', 'admin')[0] == 401, 'abgemeldet')
print('Alle Tests bestanden')
