"""Einzelmatch: Brutto in Stableford-Punkten, Netto, Putts/Bunker/Strafen je Loch, Konto-Auswertung. python tests/einzel_test.py [url] [PIN]"""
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
PAR = [h['par'] for h in [x for x in call('GET', 'courses', token=A)[1] if x['id'] == 'demo'][0]['holes']]
day = dict(course='demo', date='2027-08-01', format='both', scoring='mixed', allowance=0, time='09:00', gap=10, startTee=1, holes='all', name='Einzel')

# 1. Einzelmatch nur mit Brutto + Netto
s, r = call('POST', 'rounds', dict(day, format='stableford', einzel=True, scoring='stableford'), A)
ok(s == 422, 'Einzelmatch mit Nur Netto abgelehnt', s, r)

# 2. Turnier mit zwei Spielern, einer davon mit Konto (gleiche E-Mail im Kader)
mail = f'einzel{random.randint(10000, 99999)}@example.org'
O = call('POST', 'register', dict(name='Einzel Spieler', email=mail, password='geheim-123', consent=True, terms=True))[1]['token']
s, r = call('POST', 'rounds', dict(day, einzel=True), A); ok(s == 200, 'Einzelmatch anlegen', r)
rid = r['id']
call('POST', f'rounds/{rid}/squad', dict(first='E00', last='Spieler', hi=10, gender='M', email=mail), A)
call('POST', f'rounds/{rid}/squad', dict(first='E01', last='Spieler', hi=10, gender='M', email=f'e01{random.randint(10000, 99999)}@example.org'), A)
g = call('GET', 'rounds/' + rid, token=A)[1]
ids = {p['first']: p['id'] for p in g['squad'] if not p['host']}
s, x = call('POST', f'rounds/{rid}/flights', {'flights': [{'players': [dict(id=ids['E00']), dict(id=ids['E01'])]}]}, A); ok(s == 200, 'Flights', x)
s, x = call('POST', f'rounds/{rid}/start', {}, A); ok(s == 200, 'Start', x)
fc = call('GET', 'rounds/' + rid, token=A)[1]['round']['flights'][0]['code']
units = {u['name']: u['id'] for u in call('GET', 'live/' + fc, token=A)[1]['units']}
e00 = [u for u in call('GET', 'live/' + fc, token=A)[1]['units'] if 'E00' in u['name']][0]['id']
e01 = [u for u in call('GET', 'live/' + fc, token=A)[1]['units'] if 'E01' in u['name']][0]['id']

# 3. Ergebnisse: E00 spielt Par, E01 Bogey
items = [dict(unit=e00, hole=h, strokes=PAR[h]) for h in range(18)] + [dict(unit=e01, hole=h, strokes=PAR[h] + 1) for h in range(18)]
s, x = call('POST', f'live/{fc}/scores', {'items': items}, A); ok(s == 200, 'Scores', x)

# 4. Statistik: freiwillig, je Loch nur was eingetragen wird
s, x = call('POST', f'live/{fc}/stats', {'items': [dict(unit=e00, hole=0, putts=2, bunker=1, pen=0), dict(unit=e00, hole=1, putts=3, bunker=None, pen=None)]}, A)
ok(s == 200, 'Statistik speichern', x)
lv = call('GET', 'live/' + fc, token=A)[1]
st = [u for u in lv['units'] if u['id'] == e00][0]['stats']
ok(st.get('0') == {'putts': 2, 'bunker': 1, 'pen': 0} and st.get('1') == {'putts': 3}, 'Statistik je Loch', st)
# Nachträglich nur Bunker: vorhandene Putts bleiben
call('POST', f'live/{fc}/stats', {'items': [dict(unit=e00, hole=0, putts=2, bunker=4, pen=1)]}, A)
lv = call('GET', 'live/' + fc, token=A)[1]
st = [u for u in lv['units'] if u['id'] == e00][0]['stats']
ok(st.get('0') == {'putts': 2, 'bunker': 4, 'pen': 1} and st.get('1') == {'putts': 3}, 'Statistik überschreibt nur das eigene Loch', st)

# 5. Brutto in Stableford-Punkten, Netto gleiche Vorgabe 0
b = lv['board']
ok(b.get('type') == 'stableford' and b.get('grossType') == 'stableford', 'Brutto als Punkte', b.get('type'), b.get('grossType'))
gross = {r['name']: r['points'] for r in b['brutto']}
e0 = [v for k, v in gross.items() if 'E00' in k][0]
e1 = [v for k, v in gross.items() if 'E01' in k][0]
ok(e0 == 36 and e1 == 18, 'Brutto-Punkte: Par 2, Bogey 1', gross)
stats = {r['name']: r for r in b.get('stats', [])}
s00 = [v for k, v in stats.items() if 'E00' in k][0]
ok(s00['putts'] == 5 and s00['bunker'] == 4 and s00['pen'] == 1 and s00['holes'] == 2, 'Statistik-Summe', s00)

# 5b. Gesamtwertung: Brutto und Netto in Punkten, Statistik je Spieler
t = call('GET', 'total/' + g['code'])[1]
row = [r for r in t.get('einzel', []) if 'E00' in r['name']]
ok(row and row[0]['brutto'] == 36 and row[0]['netto'] == 36 and row[0]['putts'] == 5 and row[0]['holes'] == 2, 'Gesamtwertung Einzelmatch', t.get('einzel'))

# 6. Eine Runde ohne Einzelmatch bleibt unverändert
s, r2 = call('POST', 'rounds', dict(day, name='Normal', einzel=False), A); rid2 = r2['id']
call('POST', f'rounds/{rid2}/squad', dict(first='N00', last='Spieler', hi=10, gender='M'), A)
g2 = call('GET', 'rounds/' + rid2, token=A)[1]
nid = [p['id'] for p in g2['squad'] if p['first'] == 'N00'][0]
call('POST', f'rounds/{rid2}/flights', {'flights': [{'players': [dict(id=nid)]}]}, A)
call('POST', f'rounds/{rid2}/start', {}, A)
fc2 = call('GET', 'rounds/' + rid2, token=A)[1]['round']['flights'][0]['code']
lv2 = call('GET', 'live/' + fc2, token=A)[1]
ok('stats' not in lv2['board'] and not lv2.get('einzel'), 'Ohne Einzelmatch keine Statistik')

# 7. Konto: die Ergebnisse stehen im Konto des Spielers
c = call('GET', 'einzel', token=O)[1]['rounds']
ok(len(c) == 1 and c[0]['brutto'] == 36 and c[0]['putts'] == 5 and c[0]['statHoles'] == 2, 'Konto zeigt Einzelmatch', c)
ok(c[0]['course']['name'] and c[0]['course']['id'] == 'demo' and c[0]['nine'] is False, 'Platz und 18 Loch im Konto', c[0])
ok(call('GET', 'einzel', token=A)[0] != 200, 'Admin hat kein Spielerkonto und keine Liste')

print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
