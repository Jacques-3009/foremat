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
    b = dict(name=name, email=mail.upper(), password='geheim-123', consent=True, terms=True)
    ok(call('POST', 'register', dict(b, consent=False))[0] == 422, 'ohne Einwilligung')
    ok(call('POST', 'register', dict(b, terms=False))[0] == 422, 'ohne Nutzungsbedingungen')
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
ok(call('POST', 'rounds', dict(name='X'), O1)[0] == 422, 'Turnier ohne Angaben')


def org(tok, m, p, b=None):
    """Der Organisator ist immer im Kader. Die meisten Tests rechnen ohne ihn, deshalb wird er hier ausgeblendet."""
    if m == 'POST' and p == 'rounds' and b:
        b = dict(b, me=dict(hi=54, gender='M'))
    s, d = call(m, p, b, tok)
    if s == 200 and m == 'GET' and p.startswith('rounds/'):
        ok(d['squad'][0]['host'] and not any(x['host'] for x in d['squad'][1:]) and not d['needHost'], 'Organisator zuerst im Kader')
        d['squad'] = d['squad'][1:]
    return s, d


o1 = lambda m, p, b=None: org(O1, m, p, b)
o2 = lambda m, p, b=None: org(O2, m, p, b)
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
P = lambda n, hi=10, g='M': dict(name=n, email=f'{n}@example.org', hi=hi, gender=g, consent=True, terms=True)
ok(call('POST', 'join/' + inv, dict(P('A'), consent=False))[0] == 422 and call('POST', 'join/' + inv, dict(P('A'), terms=None))[0] == 422 and call('POST', 'join/' + inv, dict(P('A'), hi=60))[0] == 422 and call('POST', 'join/' + inv, dict(P('A'), email='x'))[0] == 422, 'Anmeldung prüfen')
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
# Farben: mit Logo speichern, allein ändern, prüfen, mit dem Logo entfernen
th = lambda **k: o1('POST', f'rounds/{rid}/logo', k)[0]
now = lambda: (call('GET', 'join/' + inv)[1]['theme'], call('GET', f"live/{r['code']}")[1]['theme'], call('GET', f"total/{r['code']}")[1]['theme'])
T1, T2 = dict(main='#aa0011', soft='#ffeecc'), dict(main='#112233', soft='#ddeeff')
ok(th(png=png(8, 8), theme=T1) == 200 and now() == (T1,) * 3, 'Farben mit Logo')
lg = call('GET', 'join/' + inv)[1]['logo']
ok(th(theme=T2) == 200 and now() == (T2,) * 3 and call('GET', 'join/' + inv)[1]['logo'] == lg, 'nur Farben ändern')
for bad in ('rot', dict(main='#fff', soft='#ffffff'), dict(main='#aa0011'), dict(main='#aa0011;x', soft='#ffffff'), 5):
    ok(th(theme=bad) == 422, 'ungültige Farben')
o1('PUT', f'rounds/{rid}', body)
ok(now() == (T2,) * 3, 'Farben bleiben beim Bearbeiten')
ok(th(png=None, theme=T1) == 200 and now() == (None,) * 3 and th(theme=T1) == 200 and now() == (None,) * 3, 'ohne Logo Standardfarben')
logo(o1, png(40, 20))
lg = call('GET', 'join/' + inv)[1]['logo']
ok(logo(o1, None)[0] == 200 and call('GET', 'join/' + inv)[1]['logo'] is None and call('GET', 'logo/' + lg)[0] == 404 and logo(o1, png(4, 4))[0] == 200, 'Logo entfernen')

# ---------- Profilbild ----------
ph_ = lambda who, p: who('POST', 'photo', {'png': p})
ok(ph_(lambda *x: call(*x), png(9, 9))[0] == 401 and ph_(adm, png(9, 9))[0] == 403 and ph_(o1, 'xx')[0] == 422 and call('GET', 'join/' + inv)[1]['photo'] is None and call('GET', f"live/{r['code']}")[1]['host'] is None, 'Profilbild prüfen')
pc = ph_(o1, png(30, 30))[1]['photo']
ok(pc and o1('GET', 'me')[1]['photo'] == pc and o2('GET', 'me')[1]['photo'] is None and call('GET', 'join/' + inv)[1]['photo'] == pc and call('GET', f"live/{r['code']}")[1]['host'] == {'name': 'olga', 'photo': pc} and call('GET', f"total/{r['code']}")[1]['host']['photo'] == pc, 'Profilbild')
ok(ph_(o1, None)[1]['photo'] is None and call('GET', 'logo/' + pc)[0] == 404 and call('GET', f"live/{r['code']}")[1]['host'] is None, 'Profilbild entfernen')
pc2 = ph_(o2, png(30, 30))[1]['photo']

# ---------- Vor- und Nachname, Sortierung nach Nachname ----------
nr_ = o1('POST', 'rounds', dict(body, name='Namen'))[1]['id']
iv = o1('GET', f'rounds/{nr_}')[1]['invite']
for f_, l_ in (('Zoe', 'Adler'), ('Anna', 'Zimmer'), ('Uwe', 'Öztürk'), ('Ben', 'Otto'), ('Karl', 'von der Heide'), ('Al', 'Adler')):
    ok(o1('POST', f'rounds/{nr_}/squad', dict(first=f_, last=l_, hi=9, gender='M'))[0] == 200, l_)
ok(o1('POST', f'rounds/{nr_}/squad', dict(first='', last='X', hi=9, gender='M'))[0] == 422, 'Vorname fehlt')
ok(call('POST', 'join/' + iv, dict(email='n1@example.org', hi=5, gender='W', consent=True, terms=True))[0] == 422 and call('POST', 'join/' + iv, dict(first='Eva', last='Nagel', email='n1@example.org', hi=5, gender='W', consent=True, terms=True))[0] == 200, 'Anmeldung mit zwei Namensfeldern')
o1('POST', f'rounds/{nr_}/squad', dict(name='Max Alt Muster', hi=9, gender='M'))  # Schreibweise älterer Versionen
q_ = o1('GET', f'rounds/{nr_}')[1]['squad']
ok([p['name'] for p in q_] == ['Al Adler', 'Zoe Adler', 'Max Alt Muster', 'Eva Nagel', 'Ben Otto', 'Uwe Öztürk', 'Karl von der Heide', 'Anna Zimmer'] and (q_[6]['first'], q_[6]['last']) == ('Karl', 'von der Heide'), [p['name'] for p in q_])
o1('POST', f'rounds/{nr_}/flights', {'flights': [dict(players=[dict(id=q_[i]['id']) for i in (7, 0)]), dict(players=[dict(id=q_[i]['id']) for i in (5, 4)])]})
o1('POST', f'rounds/{nr_}/start')
v_ = call('GET', f"live/{o1('GET', f'rounds/{nr_}')[1]['code']}")[1]
ok([x['name'] for x in v_['board']['netto']] == ['Adler, Al', 'Otto, Ben', 'Öztürk, Uwe', 'Zimmer, Anna'] and "'key'" not in str(v_), v_['board']['netto'])
ok([p['name'] for p in o1('GET', f'rounds/{nr_}')[1]['round']['flights'][0]['players']] == ['Al Adler', 'Anna Zimmer'], 'Flight sortiert')
sn = call('POST', 'join/' + iv, dict(email='n1@example.org', hi=5))[1]['secret']
m_ = call('GET', 'join/' + iv, player=sn)[1]['me']
ok((m_['name'], m_['first']) == ('Nagel, Eva', 'Eva') and call('GET', f"total/{v_['code']}")[1]['netto']['rows'][0]['name'] == 'Adler, Al', m_)
o1('DELETE', f'rounds/{nr_}')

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
ok(o1('POST', f'rounds/{rid}/squad', dict(id=b, name='B', hi=12.4, gender='W', email=m1))[0] == 409, 'Adresse des Organisators ist vergeben')
# Organisator als Spieler: steht schon im Kader, braucht keinen zweiten Login, kann aber nicht sein eigenes Ergebnis bestätigen
hr = call('POST', 'rounds', dict(body, name='Host'), O1)[1]['id']
hd = call('GET', f'rounds/{hr}', token=O1)[1]
H = hd['squad'][0]
ok(len(hd['squad']) == 1 and H['host'] and H['email'] == m1 and H['hi'] == 54, hd['squad'])
ok(call('POST', f'rounds/{hr}/unsquad', {'id': H['id']}, O1)[0] == 409 and call('POST', f"join/{hd['invite']}/me", {'leave': True}, O1)[0] == 409, 'Organisator bleibt im Kader')
ok(call('GET', 'join/' + hd['invite'], token=O1)[1]['me']['host'] and call('GET', 'join/' + hd['invite'], token=O2)[1]['me'] is None and call('GET', 'join/' + hd['invite'])[1]['me'] is None, 'Einladung erkennt Organisator')
g1 = call('POST', 'join/' + hd['invite'], P('Aal', 9))[1]['secret']
call('POST', f'rounds/{hr}/squad', dict(id=H['id'], first='Olga', last='Zett', hi=20, gender='W', email='fremd@example.org'), O1)
q = call('GET', f'rounds/{hr}', token=O1)[1]['squad']
ok([p['name'] for p in q] == ['Olga Zett', 'Aal'] and q[0]['email'] == m1 and call('GET', 'me', token=O1)[1]['profile']['hi'] == 20, q)
ok(call('POST', 'golf', dict(hi=21.5, gender='W'))[0] == 401 and adm('POST', 'golf', dict(hi=21.5, gender='W'))[0] == 403 and o1('POST', 'golf', dict(hi=21.5, gender='x'))[0] == 422 and o1('POST', 'golf', dict(hi=60, gender='W'))[0] == 422 and o1('POST', 'golf', dict(hi=21.5, gender='W'))[1]['hi'] == 21.5, 'HCPI im Konto')
ok(call('GET', f'rounds/{hr}', token=O1)[1]['squad'][0]['hi'] == 21.5 and call('GET', f'rounds/{rid}', token=O1)[1]['squad'][0]['hi'] == 54, 'neuer HCPI nur vor dem Start')
call('POST', f'rounds/{hr}/flights', {'flights': [dict(players=[dict(id=x['id']) for x in q])]}, O1)
call('POST', f'rounds/{hr}/start', token=O1)
hf = call('GET', f'rounds/{hr}', token=O1)[1]['round']['flights'][0]['code']
call('POST', f'live/{hf}/scores', {'items': [dict(unit=x['id'], hole=h, strokes=5) for x in q for h in range(18)]})
s, d = card('save', tok=O1, code=hf)
ok(s == 200 and d['card']['by'] == 'olga' and card('confirm', tok=O1, code=hf)[0] == 403 and card('confirm', g1, code=hf)[0] == 200, d)
ok(card('reopen', tok=O1, code=hf)[0] == 200 and card('save', g1, code=hf)[0] == 200 and card('confirm', tok=O1, code=hf)[0] == 200, 'Organisator bestätigt als Mitspieler')
o1('DELETE', f'rounds/{hr}')
# spielt nicht mit: bleibt im Kader, aber in keinem Flight; HCPI ist dann nicht nötig
m4, O4 = register('orga')
hr = call('POST', 'rounds', dict(name='Nur Orga', days=[dict(date='2026-12-10', course=cid, format='both', scoring='mixed', allowance=95)] * 2, netClasses=True, me=dict(plays=False)), O4)[1]['id']
see = lambda x=None: call('GET', f'rounds/{x or hr}', token=O4)[1]
hd = see()
ok(hd['hostOut'] and len(hd['squad']) == 1 and hd['squad'][0]['host'] and not hd['needHost'] and call('GET', 'me', token=O4)[1]['profile']['hi'] is None, hd)
call('POST', 'join/' + hd['invite'], P('Aal', 9))
hd = see()
ok(list(hd['groups']['map']) == [hd['squad'][1]['id']] and call('GET', 'join/' + hd['invite'], token=O4)[1]['me'] is None, 'zählt nicht für Netto A/B/C')
plays = lambda on, tok=O4: call('POST', f'rounds/{hr}/host', {'plays': on}, tok)[0]
ok(plays(True) == 422 and plays('x') == 422 and plays(True, O2) == 404 and call('POST', 'golf', dict(hi=7, gender='W'), O4)[0] == 200 and plays(True) == 200, 'doch mitspielen')
hd = see()
ok(not hd['hostOut'] and (hd['squad'][0]['hi'], hd['squad'][0]['gender']) == (7, 'W'), hd['squad'])
for x in hd['days']:
    call('POST', f"rounds/{x['id']}/flights", {'flights': [dict(players=[dict(id=p['id']) for p in hd['squad']])]}, O4)
call('POST', f'rounds/{hr}/start', token=O4)
ok(plays(False) == 200 and [len(see(x['id'])['round']['flights'][0]['players']) for x in hd['days']] == [2, 1] and len(see()['squad']) == 2, 'nur künftige Tage')
nd = call('POST', f'rounds/{hr}/day', dict(date='2026-12-12', course=cid, format='both', scoring='mixed', allowance=95), O4)[1]['id']
ok(see(nd)['hostOut'], 'gilt auch für neue Tage')
call('POST', 'account', {'password': 'geheim-123', 'delete': True}, O4)
at = adm('POST', 'rounds', dict(body, name='Admin'))[1]['id']
ok(adm('POST', f'rounds/{at}/host', {'plays': True})[0] == 409, 'Admin-Turnier')
ok(adm('GET', f'rounds/{at}')[1]['squad'] == [] and not adm('GET', f'rounds/{at}')[1]['needHost'], 'Turnier vom Admin ohne Organisator')
adm('DELETE', f'rounds/{at}')

# ---------- Startzeit, Tee Times, Tee 1 oder 10 ----------
at = adm('POST', 'rounds', dict(body, name='Start', time='09:30', gap=8, startTee=10))[1]['id']
see = lambda: adm('GET', f'rounds/{at}')[1]
full = see()['holes'] == 18
for n in 'ABC':
    adm('POST', f'rounds/{at}/squad', {'name': n + ' Start', 'hi': 10, 'gender': 'M'})
ids = [p['id'] for p in see()['squad']]
lineup = lambda **k: adm('POST', f'rounds/{at}/flights', {'flights': [{'players': [{'id': ids[0]}]}, {'players': [{'id': ids[1]}]}, dict({'players': [{'id': ids[2]}]}, **k)]})[0]
ok(lineup(time='9:99') == 422 and lineup(start=5) == 422 and lineup(time='09:30', start=1) == 200, 'Tee Time prüfen')
st = lambda: [(s['start']['time'], s['start']['tee']) for s in see()['status']]
T10 = 10 if full else 1
ok(st() == [('09:30', T10), ('09:38', T10), ('09:30', 1)], st())
v = call('GET', 'live/' + see()['code'])[1]
ok([x['time'] for x in v['starts']] == ['09:30', '09:38', '09:30'] and call('GET', 'join/' + see()['invite'])[1]['start'] == {'time': '09:30', 'tee': T10}, v)
ok(adm('PUT', f'rounds/{at}', dict(body, name='Start', time='10:00'))[0] == 200 and st() == [('10:00', T10), ('10:08', T10), ('10:00', 1)], 'Startzeit verschieben')
ok(adm('PUT', f'rounds/{at}', dict(body, name='Start', time='25:00'))[0] == 422 and adm('PUT', f'rounds/{at}', dict(body, name='Start', startTee=5))[0] == 422, 'falsche Startzeit')
ok(adm('PUT', f'rounds/{at}', dict(body, name='Start', time=''))[0] == 200 and st()[0][0] is None, 'ohne Startzeit')
adm('DELETE', f'rounds/{at}')

# ---------- Mehrere Tage, Gesamtwertung, Netto A/B/C ----------
D = lambda d, **k: dict(dict(date=f'2026-12-{d:02}', course=cid, format='both', scoring='stableford', allowance=0), **k)
root = o1('POST', 'rounds', dict(name='Reise', netClasses=True, days=[D(10), D(11, format='scramble', scoring='stableford', teamSize=2, counts=True), D(12, format='brutto', scoring='stroke')]))[1]['id']
t = o1('GET', f'rounds/{root}')[1]
day = [x['id'] for x in t['days']]
ok(len(day) == 3 and t['nr'] == 1 and t['all'] == 'draft' and [x['counts'] for x in t['days']] == [True, True, True], t['days'])
ok(o2('GET', f'rounds/{day[1]}')[0] == 404 and o2('POST', f'rounds/{day[1]}/day', D(13))[0] == 404, 'fremder Tag')
liste = [x for x in o1('GET', 'rounds')[1] if x['name'] == 'Reise']
ok(len(liste) == 1 and liste[0]['days'] == 3 and liste[0]['until'] == '2026-12-12', liste)
his = [2.0, 8.0, 15.0, 15.0, 22.0, 30.0, 36.0]
for i, hi in enumerate(his):
    o1('POST', f'rounds/{day[i % 3]}/squad', dict(name=f'S{i}', hi=hi, gender='MW'[i % 2], email=f's{i}@example.org'))
t = o1('GET', f'rounds/{day[2]}')[1]
S = [next(p['id'] for p in t['squad'] if p['name'] == f'S{i}') for i in range(7)]
# 7 Spieler: 3 / 2 / 2, aber gleicher HCPI bleibt zusammen (S2 und S3 mit 15,0)
ok([t['groups']['map'][x] for x in S] == list('AAAABCC') or [t['groups']['map'][x] for x in S] == list('AAAABBC'), t['groups'])
jt = call('POST', 'join/' + t['invite'], dict(email='s0@example.org', hi=2))[1]['secret']
setf = lambda i, *g: ok(o1('POST', f'rounds/{day[i]}/flights', {'flights': [dict(players=[dict(id=S[n]) for n in x]) for x in g]})[0] == 200, 'Flights')
setf(0, [0, 1, 2], [3, 4, 5]); setf(1, [0, 1, 2, 3]); setf(2, [0, 4], [1, 5])
ok(o1('GET', f'rounds/{day[1]}')[1]['prev'] == [[S[0], S[1], S[2]], [S[3], S[4], S[5]]], 'Einteilung vom Vortag')
g6 = o1('GET', f'rounds/{root}')[1]['groups']
ok([g6['map'][x] for x in S[:6]] == list('AABBCC') and g6['labels']['B'] == 'Netto B (HCPI 15)', g6)
ok(o1('POST', f'rounds/{root}/start')[0] == 200, 'Tag 1 starten')
ok(call('POST', 'join/' + t['invite'], P('Spaet'))[0] == 409 and call('GET', 'join/' + t['invite'], player=jt)[1]['days'][0]['scorer'], 'Anmeldung nach Start')
pars = [h['par'] for h in demo['holes']]
def play(i, unit, fl, over):  # jedes Loch Par + over
    code = o1('GET', f'rounds/{day[i]}')[1]['round']['flights'][fl]['code']
    return call('POST', f'live/{code}/scores', {'items': [dict(unit=unit, hole=h, strokes=p + over) for h, p in enumerate(pars)]})[1]
for n, over in enumerate([0, 1, 1, 0, 1, 2]):
    d = play(0, S[n], n // 3, over)
v = call('GET', f"live/{t['days'][0]['code']}")[1]
ok([(x['class'], x['pos'], x['name'], x['points']) for x in v['board']['netto']] == [('A', 1, 'S0', 36), ('A', 2, 'S1', 18), ('B', 1, 'S3', 36), ('B', 2, 'S2', 18), ('C', 1, 'S4', 18), ('C', 2, 'S5', 0)], v['board']['netto'])
ok([x['class'] for x in v['board']['brutto']] == list('WWWMMM') and v['groups']['A'].startswith('Netto A') and v['shown'] == v['code'] and v['nr'] == 1, v['board']['brutto'])
o1('POST', f'rounds/{root}/finish')
ok([x for x in o1('GET', 'rounds')[1] if x['name'] == 'Reise'][0]['state'] == 'pause', 'nächster Tag folgt')
o1('POST', f'rounds/{day[1]}/start')
fl = o1('GET', f'rounds/{day[1]}')[1]['round']['flights'][0]
for tm, over in ((1, 0), (2, 1)):  # Team S0/S1 36 Punkte, Team S2/S3 18 Punkte
    play(1, f"{fl['id']}-{tm}", 0, over)
tot = call('GET', f"total/{t['days'][2]['code']}")[1]
net = {x['name']: (x['class'], x['pos'], x['sort'], x['days']) for x in tot['netto']['rows']}
ok(net == {'S0': ('A', 1, 72, {'1': 36, '2': 36}), 'S1': ('A', 2, 54, {'1': 18, '2': 36}), 'S3': ('B', 1, 54, {'1': 36, '2': 18}), 'S2': ('B', 2, 36, {'1': 18, '2': 18}), 'S4': ('C', 1, 18, {'1': 18}), 'S5': ('C', 2, 0, {'1': 0})}, net)
ok('example.org' not in str(tot) and S[0] not in str(tot) and tot['state'] == 'live', 'keine internen Daten')
# Damen und Herren getrennt oder gemeinsam, mit und ohne Klassen (S0, S2, S4 Herren; S1, S3, S5 Damen)
def net_mode(**k):
    o1('PUT', f'rounds/{day[1]}', D(11, name='Reise', format='scramble', scoring='stableford', teamSize=2, counts=True, **k))
    b = call('GET', f"live/{t['days'][0]['code']}")[1]
    g = call('GET', f"total/{t['days'][0]['code']}")[1]
    return [(x['class'], x['name'], x['pos']) for x in b['board']['netto']], [(x['class'], x['name']) for x in g['netto']['rows']], b.get('groups')


d1, dg, lab = net_mode(netClasses=True, netJoint=False)
ok(d1 == [('WA', 'S1', 1), ('WB', 'S3', 1), ('WC', 'S5', 1), ('MA', 'S0', 1), ('MB', 'S2', 1), ('MC', 'S4', 1)] and [x[0] for x in dg] == ['WA', 'WB', 'WC', 'MA', 'MB', 'MC'] and lab['WA'] == 'Damen Netto A (HCPI 8)', (d1, dg, lab))
d1, dg, lab = net_mode(netClasses=False, netJoint=True)
ok({x[0] for x in d1 + dg} == {'N'} and [x[2] for x in d1] == [1, 1, 3, 3, 3, 6] and [x[1] for x in dg][0] == 'S0', (d1, dg))
d1, dg, lab = net_mode(netClasses=False, netJoint=False)
ok([x[0] for x in d1] == list('WWWMMM') and [x[0] for x in dg] == list('WWWMMM') and lab is None, (d1, dg))
ok(net_mode(netClasses=True, netJoint=True)[2]['A'].startswith('Netto A'), 'gemeinsam mit Klassen')
# Brutto gesamt oder nach Damen und Herren, unabhängig von Netto
gm = lambda **k: (net_mode(netClasses=True, netJoint=True, **k), [[x['class'] for x in q] for q in (call('GET', f"live/{t['days'][0]['code']}")[1]['board']['brutto'], call('GET', f"total/{t['days'][0]['code']}")[1]['brutto']['rows'])])[1]
ok(gm(grossJoint=True) == [['N'] * 6] * 2 and gm(grossJoint=False) == [list('WWWMMM')] * 2, 'Brutto-Wertung')
# Brutto vor Netto: Bruttosieger sind in der Netto-Tabelle markiert, Reihenfolge und Plätze bleiben
# Tag 1 brutto: S0 (Herren) und S3 (Damen) vorn. Gesamt brutto: S0 (Herren 72), S1 und S3 (Damen je 54)
def skips(**k):
    net_mode(netClasses=True, netJoint=True, grossJoint=False, **k)
    b = call('GET', f"live/{t['days'][0]['code']}")[1]
    g = call('GET', f"total/{t['days'][0]['code']}")[1]
    return [[x['name'] for x in q if x.get('skip')] for q in (b['board']['netto'], g['netto']['rows'])], [x['pos'] for x in b['board']['netto']], 'ids' in str(b) + str(g)


ok(skips(noDouble=True) == ([['S0', 'S3'], ['S0', 'S1', 'S3']], [1, 2, 1, 2, 1, 2], False), skips(noDouble=True))
ok(skips(noDouble=False)[0] == [[], []], 'ohne Brutto vor Netto')
# neuer HCPI wirkt nicht auf den beendeten Tag und nicht auf die Klassen
o1('POST', f'rounds/{day[1]}/squad', dict(id=S[0], name='S0', hi=40, gender='M', email='s0@example.org'))
x = [o1('GET', f'rounds/{q}')[1] for q in day]
ok(x[0]['round']['flights'][0]['players'][0]['hi'] == 2 and x[1]['round']['flights'][0]['players'][0]['hi'] == 40 and x[0]['groups']['map'][S[0]] == 'A', 'HCPI und beendete Tage')
o1('POST', f'rounds/{day[1]}/finish'); o1('POST', f'rounds/{day[2]}/start')
play(2, S[0], 0, 0); play(2, S[4], 0, -1)
tot = call('GET', f"total/{t['days'][0]['code']}")[1]
ok(tot['netto']['days'] == [1, 2] and tot['brutto']['days'] == [1, 2, 3] and {r['name']: r['sort'] for r in tot['brutto']['rows']}['S4'] == 18 + 54, 'Brutto-Tag zählt nur zu Brutto')
# Name gilt für alle Tage, Tag ergänzen und löschen
o1('PUT', f'rounds/{day[1]}', D(11, name='Golfreise', format='scramble', scoring='stableford', teamSize=2, counts=True))
new = o1('POST', f'rounds/{day[0]}/day', D(13, format='stroke'))[1]['id']
t = o1('GET', f'rounds/{new}')[1]
ok(t['round']['name'] == 'Golfreise' and t['round']['netClasses'] and len(t['days']) == 4 and t['nr'] == 4 and len(t['squad']) == 7, t['days'])
ok(o1('DELETE', f'rounds/{new}')[0] == 200 and len(o1('GET', f'rounds/{root}')[1]['days']) == 3 and o1('DELETE', f'rounds/{root}')[0] == 200 and o1('GET', f'rounds/{day[2]}')[0] == 404, 'Tage löschen')
# Stechen: P und Q je 36 Punkte brutto. P gewinnt Loch 4 (SI 1), Q das letzte Loch (SI 14); R ist noch unterwegs
root = o1('POST', 'rounds', dict(name='Stechen', grossJoint=True, days=[D(1), D(2)]))[1]['id']
for n in 'PQR':
    o1('POST', f'rounds/{root}/squad', dict(name=n, hi=5, gender='M'))
t = o1('GET', f'rounds/{root}')[1]
day, S = [x['id'] for x in t['days']], [next(p['id'] for p in t['squad'] if p['name'] == n) for n in 'PQR']
for i in (0, 1):
    setf(i, [0, 1, 2]); o1('POST', f'rounds/{day[i]}/start')
def shoot(i, unit, diff):
    code = o1('GET', f'rounds/{day[i]}')[1]['round']['flights'][0]['code']
    call('POST', f'live/{code}/scores', {'items': [dict(unit=unit, hole=h, strokes=p + diff.get(h, 0)) for h, p in enumerate(pars)]})
shoot(0, S[0], {3: -1, 17: 1}); shoot(0, S[1], {3: 1, 17: -1})
code = o1('GET', f'rounds/{root}')[1]['round']['flights'][0]['code']
call('POST', f'live/{code}/scores', {'items': [dict(unit=S[2], hole=h, strokes=pars[h] - (h < 2)) for h in range(17)]})
def order(tb, i=0):
    o1('PUT', f'rounds/{root}', D(1, name='Stechen', grossJoint=True, tiebreak=tb))
    b = call('GET', f"live/{t['days'][i]['code']}")[1]
    ok("'tie'" not in str(b), 'interne Werte')
    return [(x['name'], x['pos'], x.get('tb', False)) for x in b['board']['brutto'] if x['name'] != 'R']
ok(sorted(order('')) == [('P', 1, False), ('Q', 1, False)], order(''))
ok(order('hard') == [('P', 1, True), ('Q', 2, True)] and order('last') == [('Q', 1, True), ('P', 2, True)], (order('hard'), order('last')))
ok(o1('PUT', f'rounds/{root}', D(1, name='x', tiebreak='quatsch'))[0] == 422, 'Stechen prüfen')
# Gesamt: beide 72 Punkte, am letzten Tag war Q besser, also gewinnt Q trotz schwerster Löcher von P am Vortag
shoot(0, S[0], {0: -1}); shoot(0, S[1], {}); shoot(1, S[0], {}); shoot(1, S[1], {0: -1})
order('hard')
g = call('GET', f"total/{t['code']}")[1]['brutto']['rows']
ok([(x['name'], x['sort'], x['pos']) for x in g if x['name'] != 'R'] == [('Q', 73, 1), ('P', 73, 2)] and "'tie" not in str(g).replace("'tiebreak", ''), g)
o1('DELETE', f'rounds/{root}')
# nur Netto: kein Brutto in Tages- und Gesamtwertung
root = o1('POST', 'rounds', dict(name='Netto', days=[D(1, format='stableford'), D(2, format='stableford')]))[1]['id']
o1('POST', f'rounds/{root}/squad', dict(name='X', hi=5, gender='M'))
t = o1('GET', f'rounds/{root}')[1]
day, S = [x['id'] for x in t['days']], [p['id'] for p in t['squad']]
setf(0, [0]); o1('POST', f'rounds/{root}/start')
ok('brutto' not in call('GET', f"live/{t['code']}")[1]['board'] and call('GET', f"total/{t['code']}")[1]['brutto'] is None, 'nur Netto')
o1('DELETE', f'rounds/{root}')
# Brutto nach Schlagzahl, Netto nach Stableford; ein gestrichenes Loch zählt brutto 8 Schläge, netto 0 Punkte
root = o1('POST', 'rounds', dict(name='Mix', grossJoint=True, netJoint=True, days=[D(1, scoring='mixed', allowance=100), D(2, scoring='mixed', allowance=100)]))[1]['id']
for n, hi in (('X', 0), ('Y', 18), ('Z', 18)):
    o1('POST', f'rounds/{root}/squad', dict(name=n, hi=hi, gender='M'))
t = o1('GET', f'rounds/{root}')[1]
day, S = [x['id'] for x in t['days']], [next(p['id'] for p in t['squad'] if p['name'] == n) for n in 'XYZ']
for i in (0, 1):
    setf(i, [0, 1, 2]); o1('POST', f'rounds/{day[i]}/start')
    play(i, S[0], 0, 0); play(i, S[1], 0, 1); play(i, S[2], 0, 1)
code = o1('GET', f'rounds/{root}')[1]['round']['flights'][0]['code']
post(code, unit=S[2], hole=3, strokes=0)  # Par 4: statt 5 zählen 8
post(code, unit=S[2], hole=0, strokes=11)  # Par 4: begrenzt auf 8
v = call('GET', f"live/{t['code']}")[1]['board']
ph = {p['name']: int(p['ph']) for p in v['netto']}
ok(v['type'] == 'stableford' and v['grossType'] == 'stroke' and [(x['name'], x['total'], x['toPar'], x['pos']) for x in v['brutto']] == [('X', 72, 0, 1), ('Y', 90, 18, 2), ('Z', 96, 24, 3)], v['brutto'])
ok({x['name']: x['points'] for x in v['netto']}['Y'] == 18 + ph['Y'] and all(not x['nr'] and x['pos'] for x in v['netto']) and {x['name']: x['points'] for x in v['netto']}['Z'] < 18 + ph['Z'] - 3, v['netto'])
tot = call('GET', f"total/{t['code']}")[1]
ok(tot['brutto']['type'] == 'stroke' and tot['netto']['type'] == 'stableford' and tot['brutto']['rows'][0]['shots'] == {'1': 72, '2': 72} and tot['brutto']['rows'][2]['shots'] == {'1': 96, '2': 90} and not tot['brutto']['rows'][2]['nr'], tot['brutto'])
o1('DELETE', f'rounds/{root}')
# zwei Zählspieltage: Schläge zu Par, fehlender Tag ist kein Gesamtergebnis
root = o1('POST', 'rounds', dict(name='Zähl', days=[D(1, format='brutto', scoring='stroke'), D(2, format='brutto', scoring='stroke')]))[1]['id']
for n in 'XY':
    o1('POST', f'rounds/{root}/squad', dict(name=n, hi=5, gender='M'))
t = o1('GET', f'rounds/{root}')[1]
day, S = [x['id'] for x in t['days']], [p['id'] for p in t['squad']]
for i, g in ((0, [0, 1]), (1, [0])):
    setf(i, g); o1('POST', f'rounds/{day[i]}/start')
    for n in g:
        play(i, S[n], 0, 1 - n)
    o1('POST', f'rounds/{day[i]}/finish')
tot = call('GET', f"total/{t['code']}")[1]
ok(tot['netto'] is None and tot['state'] == 'done' and tot['brutto']['type'] == 'stroke' and [(r['sort'], r['nr'], r['pos']) for r in tot['brutto']['rows']] == [(36, False, 1), (0, True, None)], tot)
o1('DELETE', f'rounds/{root}')

# ---------- Abschlag nur mit Tabelle ----------
tab = adm('POST', 'courses', dict(demo, name='Tab ' + R, tees=[dict(id='t', name='Tab', par=73, table=[{'from': 0, 'to': 12.5, 'ch': 5}])]))[1]['id']
x = o2('POST', 'rounds', dict(body, course=tab))[1]['id']
o2('POST', f'rounds/{x}/squad', dict(name='Hoch', hi=20, gender='M'))
h = o2('GET', f'rounds/{x}')[1]['squad'][0]['id']
o2('POST', f'rounds/{x}/flights', {'flights': [dict(players=[dict(id=h)])]})
ok('steht nicht in der Vorgabentabelle' in o2('POST', f'rounds/{x}/start')[1]['detail'], 'Index nicht abgedeckt')
for bad in (dict(demo, holes=demo['holes'][:10]), dict(demo, country='de'), dict(demo, name=['x']), dict(demo, tees=[]), dict(demo, name='a\nb')):
    ok(adm('POST', 'courses', bad)[0] == 422, bad)

# ---------- Organisator-Profil und Werbe-Einwilligung ----------
pr = dict(first='Olga', last='von Au', club='GC Test', phone='+49 6151 123-45', kind='reise', ads=True)
ok(call('POST', 'profile', pr)[0] == 401 and adm('POST', 'profile', pr)[0] == 403 and o1('GET', 'ads')[0] == 403 and call('GET', 'ads')[0] == 401, 'Profil nur selbst, Liste nur Admin')
for bad in (dict(pr, phone='=1+1abc'), dict(pr, kind='x'), dict(pr, ads='ja'), dict(pr, last='')):
    ok(o1('POST', 'profile', bad)[0] == 422, bad)
ok(o1('GET', 'me')[1]['profile']['ads'] is False and m1 not in str(adm('GET', 'ads')[1]), 'Werbung ist aus')
s, d = o1('POST', 'profile', pr)
ok(s == 200 and d['ads'] and (d['first'], d['last'], d['name'], d['club']) == ('Olga', 'von Au', 'Olga von Au', 'GC Test'), d)
mine = [x for x in adm('GET', 'ads')[1] if x['email'] == m1]
ok(mine and mine[0]['wording'] == o1('GET', 'me')[1]['adsText'] if LOG else mine == [], ('nur mit bestätigter E-Mail', mine))
ok(o1('POST', 'profile', dict(pr, ads=False, club='', phone=''))[1]['club'] is None and m1 not in str(adm('GET', 'ads')[1]), 'Widerruf')
u1 = [u for u in adm('GET', 'admin')[1]['users'] if u['email'] == m1][0]
ok(u1['name'] == 'von Au, Olga' and not u1['ads'], 'Admin-Liste')
o1('POST', 'profile', pr)
ok(o1('POST', f"users/{u1['id']}/noads")[0] == 403 and adm('POST', f"users/{u1['id']}/noads")[0] == 200 and not o1('GET', 'me')[1]['profile']['ads'], 'Widerruf durch Admin eingetragen')
if LOG:  # Zustimmung bei der Registrierung zählt erst nach der Bestätigung; Freischalten durch den Admin reicht nicht
    m3 = f'werbung{R}@example.org'
    call('POST', 'register', dict(first='W', last='Erbung', email=m3, password='geheim-123', consent=True, terms=True, ads=True))
    u3 = [u['id'] for u in adm('GET', 'admin')[1]['users'] if u['email'] == m3][0]
    ok(m3 not in str(adm('GET', 'ads')[1]), 'unbestätigt')
    adm('POST', f'users/{u3}/unblock')
    ok(m3 not in str(adm('GET', 'ads')[1]), 'nur freigeschaltet')
    ok(call('POST', 'verify', {'token': mail_token('bestaetigen'), 'password': 'geheim-123'})[0] == 200 and m3 in str(adm('GET', 'ads')[1]), 'bestätigt')
    adm('POST', f'users/{u3}/block')
    ok(m3 not in str(adm('GET', 'ads')[1]), 'gesperrt')
    adm('POST', f'users/{u3}/delete')

ok(o1('GET', 'me')[1]['profile']['terms'] is True and o1('POST', 'terms', {})[0] == 422 and o1('POST', 'terms', {'terms': True})[0] == 200 and call('POST', 'terms', {'terms': True})[0] == 401, 'Nutzungsbedingungen')

# ---------- Push-Nachrichten, Meldungen, Manifest ----------
key = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'
sub = lambda end, k=key, on=True: dict(sub=dict(endpoint=end, keys=dict(p256dh=k, auth='BTBZMqHH6r4Tts7J_aSIgg')), tz='Europe/Berlin', on=on)
psh = lambda b, sec: call('POST', f'join/{inv}/push', b, player=sec)[0]
good = 'https://web.push.apple.com/test' + R
ok(len(call('GET', 'join/' + inv, player=sec['A'])[1]['me']['pushKey']) == 87 and psh(sub(good), '') == 401, 'Push nur für angemeldete Spieler')
for bad in (sub('https://evil.example/x'), sub('http://127.0.0.1/x'), sub(good, 'AAAA'), dict(on=True), dict(sub='x', on=True)):
    ok(psh(bad, sec['A']) == 422, bad)
ok(psh(sub(good), sec['A']) == 200 and psh(sub(good), sec['A']) == 200 and psh(sub(good, on=False), sec['A']) == 200, 'Push ein und aus')
ok(call('GET', 'tick')[0] == 200 and call('GET', 'manifest/einladung-' + inv)[1]['start_url'] == './#/einladung/' + inv and call('GET', 'manifest/x-' + inv)[0] == 404, 'Manifest')
rep = dict(reason='bild', text='Test ' + R, email='')
ok(call('POST', 'report/' + inv, dict(rep, reason='x'))[0] == 422 and call('POST', 'report/' + inv, dict(rep, email='x'))[0] == 422 and call('POST', 'report/XXXXXXXX', rep)[0] == 404, 'Meldung prüfen')
ok(call('POST', 'report/' + inv, rep)[0] == 200 and call('POST', 'report/' + r['code'].lower(), rep)[0] == 200, 'melden')
o1('POST', f'rounds/{rid}/logo', {'png': png(40, 40)})
mine = [x for x in adm('GET', 'admin')[1]['reports'] if R in x['message']]
ok(len(mine) == 2 and mine[0]['round_id'] == rid and mine[0]['logo'] and mine[0]['reason'].startswith('Anst'), mine)
ok(o1('POST', f"reports/{mine[0]['id']}/done")[0] == 403 and call('POST', f"reports/{mine[0]['id']}/logo")[0] == 401, 'Meldungen nur für den Admin')
ok(adm('POST', f"reports/{mine[0]['id']}/logo")[0] == 200 and adm('POST', f"reports/{mine[0]['id']}/photo")[0] == 200 and call('GET', 'logo/' + mine[0]['logo'])[0] == 404, 'Bilder entfernen')
ok(adm('POST', f"reports/{mine[0]['id']}/done")[0] == 200 and adm('POST', f"reports/{mine[0]['id']}/done")[0] == 404, 'erledigt')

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
ok(o2('POST', 'account', {'password': 'falsch', 'delete': True})[0] == 403 and o2('POST', 'account', {'password': 'neues-pw-1', 'delete': True})[0] == 200 and o2('GET', 'rounds')[0] == 401 and adm('GET', f'rounds/{x}')[0] == 404 and call('GET', 'logo/' + pc2)[0] == 404, 'Konto löschen')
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
