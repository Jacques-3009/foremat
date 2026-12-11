"""2. Organisator: der Admin benennt einen Spieler aus dem Kader. python tests/cohost_test.py [url] [PIN]"""
import json, sys, random, urllib.request, urllib.error
B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8012') + '/api.php?p='
PIN = sys.argv[2] if len(sys.argv) > 2 else '1234test'
fails = []


def call(m, p, b=None, token=None, player=None):
    q = f'&m={m}' if m in ('PUT', 'DELETE') else ''
    h = {'X-Token': token or ''}
    if player: h['X-Player'] = player
    req = urllib.request.Request(B + p + q, data=None if m == 'GET' else json.dumps(b or {}).encode(), headers=h, method='GET' if m == 'GET' else 'POST')
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def ok(c, *m):
    if not c: fails.append(m); print('FEHLER', *m)


def account(name):
    mail = f'{name.lower()}{random.randint(10000, 99999)}@example.org'
    s, r = call('POST', 'register', dict(name=f'{name} Test', email=mail, password='geheim-123', consent=True, terms=True))
    ok(s == 200 and 'token' in r, 'Konto', name, r)
    return mail, r['token']


A = call('POST', 'login', {'pin': PIN})[1]['token']
m1, O1 = account('Owner')   # legt das Turnier an
m2, O2 = account('Zweiter')  # wird 2. Organisator
m3, O3 = account('Fremd')    # hat nichts damit zu tun
day = dict(course='demo', date='2027-09-01', format='stableford', scoring='stableford', allowance=95, time='09:00', gap=10, startTee=1, holes='all')
rid = call('POST', 'rounds', dict(day, name='Co-Test', me=dict(plays=False)), O1)[1]['id']
free = f'ohnekonto{random.randint(10000, 99999)}@example.org'
for first, mail in (('Zoe', m2), ('Karl', None), ('Otto', free), ('Paul', m3)):
    s, r = call('POST', f'rounds/{rid}/squad', dict(first=first, last='Spieler', hi=12, gender='M', **({'email': mail} if mail else {})), O1); ok(s == 200, 'Kader', first, r)
g = call('GET', 'rounds/' + rid, token=A)[1]
pid = {p['first']: p['id'] for p in g['squad']}
ok(g['coHost'] is None and g['mine'] is True, 'anfangs kein 2. Organisator', g.get('coHost'))

# vorher: kein Zugriff
ok(call('GET', 'rounds/' + rid, token=O2)[0] == 404 and not [x for x in call('GET', 'rounds', token=O2)[1] if x['id'] == rid], 'vorher kein Zugriff')
# nur der Admin benennt
for tok, who in ((O1, 'Organisator'), (O2, 'Spieler mit Konto'), (O3, 'Fremder')):
    ok(call('POST', f'rounds/{rid}/cohost', {'player': pid['Zoe']}, tok)[0] in (403, 404), 'nur der Admin benennt:', who)
ok(call('POST', f'rounds/{rid}/cohost', {'player': pid['Zoe']})[0] == 401, 'ohne Anmeldung')
ok(call('POST', f'rounds/{rid}/cohost', {'player': pid['Karl']}, A)[0] == 422, 'ohne E-Mail abgelehnt')
ok(call('POST', f'rounds/{rid}/cohost', {'player': 'gibtesnicht'}, A)[0] == 404, 'unbekannter Spieler')
host = [p['id'] for p in g['squad'] if p['host']]
if host: ok(call('POST', f'rounds/{rid}/cohost', {'player': host[0]}, A)[0] == 409, 'Organisator selbst abgelehnt')
s, r = call('POST', f'rounds/{rid}/cohost', {'player': pid['Zoe']}, A); ok(s == 200, 'benennen', r)

g = call('GET', 'rounds/' + rid, token=A)[1]
ok(g['coHost'] == {'id': pid['Zoe'], 'name': g['coHost']['name'], 'account': True}, 'Anzeige für den Admin', g['coHost'])
lst = [x for x in call('GET', 'rounds', token=A)[1] if x['id'] == rid][0]
ok(lst['coHost'] and 'Zoe' in lst['coHost'], 'Turnierliste Admin', lst)
# jetzt verwaltet der 2. Organisator mit seinem Konto
s, g2 = call('GET', 'rounds/' + rid, token=O2); ok(s == 200 and g2['mine'] is False and g2['coHost']['id'] == pid['Zoe'], 'Zugriff', s)
mine = [x for x in call('GET', 'rounds', token=O2)[1] if x['id'] == rid]
ok(len(mine) == 1 and mine[0]['mine'] is False, 'in „Meine Turniere“', mine)
ok([x for x in call('GET', 'rounds', token=O1)[1] if x['id'] == rid][0]['mine'] is True, 'Organisator: mine')
s, r = call('POST', f'rounds/{rid}/squad', dict(first='Neu', last='Spieler', hi=20, gender='W'), O2); ok(s == 200, 'Kader ergänzen', r)
ids = [p['id'] for p in call('GET', 'rounds/' + rid, token=O2)[1]['squad'] if not p['host']]
s, r = call('POST', f'rounds/{rid}/flights', {'flights': [{'players': [{'id': x} for x in ids[:4]]}]}, O2); ok(s == 200, 'Flights', r)
s, r = call('PUT', 'rounds/' + rid, dict(day, name='Co-Test geändert'), O2); ok(s == 200, 'Einstellungen ändern', r)
s, r = call('POST', f'rounds/{rid}/start', {}, O2); ok(s == 200, 'starten', r)
g2 = call('GET', 'rounds/' + rid, token=O2)[1]
fc = g2['round']['flights'][0]['code']
lv = call('GET', 'live/' + fc, token=O2)[1]
ok(lv['user'] and lv['user']['org'] is True and lv.get('manage') == rid, 'Scoreeingabe als Organisator', lv.get('user'), lv.get('manage'))
s, r = call('POST', f'live/{fc}/scores', {'items': [dict(unit=lv['units'][0]['id'], hole=0, strokes=4)]}, O2); ok(s == 200, 'Score eintragen', r)
# was er nicht darf
ok(call('DELETE', 'rounds/' + rid, token=O2)[0] == 403, 'löschen nicht erlaubt')
ok(call('POST', f'rounds/{rid}/cohost', {'player': None}, O2)[0] == 403, 'sich selbst nicht zurücknehmen')
ok(call('GET', 'rounds/' + rid, token=O3)[0] == 404, 'Fremder bleibt draußen')
ok(call('GET', 'live/' + fc, token=O3)[1].get('manage') is None, 'Fremder: kein Verwalten-Knopf')
# die Anmeldung als Spieler (E-Mail und HCPI) gibt keine Organisatorrechte
s, j = call('POST', 'join/' + g2['invite'], dict(email=m2, hi=12)); ok(s == 200 and 'secret' in j, 'Spieler-Login', j)
lv = call('GET', 'live/' + fc, player=j['secret'])[1]
ok(not (lv.get('user') or {}).get('org') and lv.get('manage') is None, 'Spieler-Login ohne Organisatorrechte', lv.get('user'))

# Wechsel auf einen Spieler ohne Konto: der alte verliert die Rechte sofort
s, r = call('POST', f'rounds/{rid}/cohost', {'player': pid['Otto']}, A); ok(s == 200, 'wechseln', r)
ok(call('GET', 'rounds/' + rid, token=O2)[0] == 404, 'alter 2. Organisator ohne Zugriff')
ok(call('GET', 'rounds/' + rid, token=A)[1]['coHost']['account'] is False, 'Hinweis: noch kein Konto')
# E-Mail im Kader geändert: Benennung verfällt
call('POST', f'rounds/{rid}/cohost', {'player': pid['Paul']}, A)
ok(call('GET', 'rounds/' + rid, token=O3)[0] == 200, 'Paul ist 2. Organisator')
s, r = call('POST', f'rounds/{rid}/squad', dict(id=pid['Paul'], first='Paul', last='Spieler', hi=12, gender='M', email=m2), O1)
ok(s in (200, 409), 'E-Mail ändern', s, r)
s, r = call('POST', f'rounds/{rid}/squad', dict(id=pid['Paul'], first='Paul', last='Spieler', hi=12, gender='M', email=f'neu{random.randint(1000, 9999)}@example.org'), O1); ok(s == 200, 'E-Mail ändern', r)
ok(call('GET', 'rounds/' + rid, token=A)[1]['coHost'] is None and call('GET', 'rounds/' + rid, token=O3)[0] == 404, 'Benennung verfällt bei neuer E-Mail')
# zurücknehmen und Spieler entfernen
call('POST', f'rounds/{rid}/cohost', {'player': pid['Zoe']}, A)
s, r = call('POST', f'rounds/{rid}/cohost', {'player': None}, A); ok(s == 200 and call('GET', 'rounds/' + rid, token=O2)[0] == 404, 'zurücknehmen')
rid2 = call('POST', 'rounds', dict(day, name='Co-Test 2', me=dict(plays=False)), O1)[1]['id']
p2 = call('POST', f'rounds/{rid2}/squad', dict(first='Zoe', last='Spieler', hi=12, gender='M', email=m2), O1)
z = [p['id'] for p in call('GET', 'rounds/' + rid2, token=A)[1]['squad'] if p['email'] == m2][0]
call('POST', f'rounds/{rid2}/cohost', {'player': z}, A)
ok(call('GET', 'rounds/' + rid2, token=O2)[0] == 200 and call('GET', 'rounds/' + rid, token=O2)[0] == 404, 'gilt nur für das benannte Turnier')
call('POST', f'rounds/{rid2}/unsquad', {'id': z}, O1)
ok(call('GET', 'rounds/' + rid2, token=O2)[0] == 404 and call('GET', 'rounds/' + rid2, token=A)[1]['coHost'] is None, 'aus dem Kader entfernt: Rechte weg')
# mehrtägig: gilt für alle Tage
rid3 = call('POST', 'rounds', dict(name='Co-Test 3', me=dict(plays=False), days=[day, dict(day, date='2027-09-02')]), O1)[1]['id']
call('POST', f'rounds/{rid3}/squad', dict(first='Zoe', last='Spieler', hi=12, gender='M', email=m2), O1)
g3 = call('GET', 'rounds/' + rid3, token=A)[1]
z = [p['id'] for p in g3['squad'] if p['email'] == m2][0]
d2 = g3['days'][1]['id']
s, r = call('POST', f'rounds/{d2}/cohost', {'player': z}, A); ok(s == 200, 'benennen über Tag 2', r)
ok(all(call('GET', 'rounds/' + x['id'], token=O2)[0] == 200 for x in g3['days']), 'beide Tage erreichbar')
ok(call('DELETE', 'rounds/' + d2, token=O2)[0] == 403, 'Tag löschen nicht erlaubt')
ok(call('DELETE', 'rounds/' + rid3, token=O1)[0] == 200, 'Organisator löscht')

print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
