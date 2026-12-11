"""Einladung geöffnet: Zeitpunkt beim ersten Aufruf mit dem persönlichen Zugang. python tests/opened_test.py [url] [PIN]"""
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


A = call('POST', 'login', {'pin': PIN})[1]['token']
mail = f'owner{random.randint(10000, 99999)}@example.org'
O = call('POST', 'register', dict(name='Owner Test', email=mail, password='geheim-123', consent=True, terms=True))[1]['token']
day = dict(course='demo', date='2027-10-01', format='stableford', scoring='stableford', allowance=95, time='09:00', gap=10, startTee=1, holes='all', name='Opened', me=dict(plays=False))
rid = call('POST', 'rounds', day, O)[1]['id']
g = call('GET', 'rounds/' + rid, token=O)[1]
invite = g['invite']
for first, email in (('Anna', f'anna{random.randint(1000, 9999)}@example.org'), ('Ben', f'ben{random.randint(1000, 9999)}@example.org'), ('Carl', None)):
    call('POST', f'rounds/{rid}/squad', dict(first=first, last='Test', hi=12, gender='M', **({'email': email} if email else {})), O)
g = call('GET', 'rounds/' + rid, token=O)[1]
pid = {p['first']: p for p in g['squad']}
ok(all(p.get('opened') is None for p in g['squad']), 'anfangs nichts geöffnet', [p.get('opened') for p in g['squad']])

# Anna meldet sich an (bekommt ihren persönlichen Zugang)
s, j = call('POST', 'join/' + invite, dict(email=pid['Anna']['email'], hi=12))
ok(s == 200 and 'secret' in j, 'Anmeldung Anna', j)
secret = j.get('secret')
# Anna öffnet die Einladung
s, r = call('GET', 'join/' + invite, player=secret); ok(s == 200 and r.get('me'), 'Einladung Anna', s)
g = call('GET', 'rounds/' + rid, token=O)[1]
anna = [p for p in g['squad'] if p['first'] == 'Anna'][0]
ok(isinstance(anna.get('opened'), int) and abs(anna['opened'] - __import__('time').time()) < 120, 'Zeitpunkt gesetzt', anna.get('opened'))
first = anna['opened']
# nochmal öffnen ändert den Zeitpunkt nicht
call('GET', 'join/' + invite, player=secret)
g = call('GET', 'rounds/' + rid, token=O)[1]
ok([p for p in g['squad'] if p['first'] == 'Anna'][0]['opened'] == first, 'erster Aufruf zählt')
# ohne persönlichen Zugang (Gast) wird niemand markiert
call('GET', 'join/' + invite)
g = call('GET', 'rounds/' + rid, token=O)[1]
ok([p['opened'] for p in g['squad'] if p['first'] == 'Ben'] == [None] and [p['opened'] for p in g['squad'] if p['first'] == 'Carl'] == [None], 'Gast markiert niemanden')
# Kader-Zeitpunkt wird der Organisator-Sicht gezeigt; Mitspieler ohne Konto bleibt auf null
ok(all(k in g['squad'][0] for k in ('opened',)), 'Feld im Kader')
print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
