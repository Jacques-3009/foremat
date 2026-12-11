"""Platzprüfung (lib/courses.php course_check). python tests/coursecheck_test.py [http://127.0.0.1:8012] [PIN]"""
import json, math, sys, urllib.request, urllib.error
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
demo = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == 'demo'][0]
PAR = sum(h['par'] for h in demo['holes'])


def check(c, cid='neu'):
    s, r = call('POST', f'courses/{cid}/check', c, A); ok(s == 200, 'Prüfung', s, r)
    return r if s == 200 else []


def has(res, level, part):
    return any(x['level'] == level and part in x['text'] for x in res)


def rnd(x): return math.floor(x + .5 + 1e-7)


def table(cr, slope, par, half=False):
    """Vorgabentabelle wie vom DGV: Index-Bereiche je Course Handicap"""
    rows, hi = [], -4.0
    while hi <= 54 + 1e-9:
        ch = rnd((hi / 2 if half else hi) * slope / 113 + cr - par)
        if rows and rows[-1]['ch'] == ch: rows[-1]['to'] = round(hi, 1)
        else: rows.append(dict(from_=round(hi, 1), to=round(hi, 1), ch=ch))
        hi = round(hi + .1, 1)
    return [dict(**{'from': r['from_']}, to=r['to'], ch=r['ch']) for r in rows]


tee = lambda **k: dict(dict(name='Gelb', gender='M', cr=71.2, slope=128, par=PAR, lengths=[], table=[]), **k)
base = dict(demo, tees=[tee(), tee(name='Rot', gender='W', cr=73.0, slope=130)])

# 1. sauberer Platz, auch mit passender Tabelle: keine Fehler und nichts zu prüfen
r = check(dict(base, tees=[tee(table=table(71.2, 128, PAR)), tee(name='Rot', gender='W', cr=73.0, slope=130)]))
ok(not [x for x in r if x['level'] != 'info'], 'sauberer Platz', r)
ok(not [x for x in check(demo, 'demo') if x['level'] != 'info'], 'Beispielplatz')
# 9 Löcher: Tabelle mit ungerundetem halbem Index (wie DGV) passt zur Formel
nine = dict(base, holes=demo['holes'][:9], tees=[tee(cr=35.6, slope=128, par=sum(h['par'] for h in demo['holes'][:9]), table=table(35.6, 128, sum(h['par'] for h in demo['holes'][:9]), True)), tee(name='Rot', gender='W', cr=36.5, slope=130, par=sum(h['par'] for h in demo['holes'][:9]))])
r = check(nine); ok(not [x for x in r if x['level'] != 'info'], '9 Löcher mit DGV-Tabelle', r)

# 2. Tabelle: Überschneidung, Lücke, fallender Wert, falscher Abschlag
t = table(71.2, 128, PAR)
over = [dict(x) for x in t]; over[5]['to'] = over[6]['from'] + .2
r = check(dict(base, tees=[tee(table=over)])); ok(has(r, 'error', 'steht in zwei Zeilen'), 'Überschneidung', r)
gap = [dict(x) for x in t]; del gap[10]
r = check(dict(base, tees=[tee(table=gap)])); ok(has(r, 'warn', 'fehlt in der Tabelle'), 'Lücke mit CR/Slope', r)
r = check(dict(base, tees=[tee(cr=None, slope=None, table=gap)])); ok(has(r, 'error', 'können nicht starten'), 'Lücke ohne CR/Slope', r)
down = [dict(x) for x in t]; down[20]['ch'] = down[19]['ch'] - 3
r = check(dict(base, tees=[tee(table=down)])); ok(has(r, 'error', 'fällt bei Index'), 'fallender Course Handicap', r)
r = check(dict(base, tees=[tee(table=table(74.0, 135, PAR))])); ok(has(r, 'warn', 'anderen Abschlag'), 'Tabelle eines anderen Abschlags', r)
one = [dict(x) for x in t]; one[15]['ch'] += 1; one[15]['ch'] = max(one[15]['ch'], one[14]['ch'])
r = check(dict(base, tees=[tee(table=one)])); ok(has(r, 'warn', 'weicht von der Formel'), 'eine falsche Zeile', r)
short = [x for x in t if x['to'] <= 40]
r = check(dict(base, tees=[tee(table=short)])); ok(has(r, 'info', 'endet bei Index'), 'Tabelle endet früh', r)

# 3. Abschläge und Längen
r = check(dict(base, tees=[tee(par=PAR - 2), tee()])); ok(has(r, 'warn', 'Par des Abschlags') and has(r, 'warn', 'zweimal'), 'Par und doppelter Abschlag', r)
r = check(dict(base, tees=[tee(cr=88.0)])); ok(has(r, 'warn', 'weit vom Par') and has(r, 'info', 'keinen Abschlag für Damen'), 'CR und Damen', r)
lens = [{3: 150, 4: 350, 5: 480}[h['par']] for h in demo['holes']]
r = check(dict(base, tees=[tee(lengths=lens)])); ok(not has(r, 'info', 'Länge passt nicht'), 'passende Längen', r)
lens[[h['par'] for h in demo['holes']].index(3)] = 450
r = check(dict(base, tees=[tee(lengths=lens)])); ok(has(r, 'info', 'Länge passt nicht'), 'verrutschte Längen', r)

# 4. Prüfen speichert nichts, und Fehler bei der Eingabe kommen als 422
n = len(call('GET', 'courses', token=A)[1]); check(base); ok(len(call('GET', 'courses', token=A)[1]) == n, 'Prüfen speichert nicht')
s, r = call('POST', 'courses/neu/check', dict(base, holes=demo['holes'][:5]), A); ok(s == 422, 'ungültiger Platz', s)

# 5. 3 × 9-Anlage: Runden untereinander
L = {'A': demo['holes'][:9], 'B': demo['holes'][9:]}
def rd(combo, crs, **k):
    hs = [dict(h) for x in combo for h in L[x]]
    if len(combo) == 2:
        for i, h in enumerate(hs): h['si'] = demo['holes'][i]['si']
    else:
        order = sorted(range(9), key=lambda i: demo['holes'][i + (9 if combo == 'B' else 0)]['si'])
        for r_, i in enumerate(order): hs[i]['si'] = r_ + 1
    p = sum(h['par'] for h in hs)
    return dict(dict(name='Anlage ' + combo, country='DE', unit='m', holes=hs, tees=[tee(cr=crs, slope=128, par=p), tee(name='Rot', gender='W', cr=crs + (2 if len(combo) == 2 else 1), slope=130, par=p)], group='Prüfanlage', combo=combo), **k)
ids = {c: call('POST', 'courses', rd(c, cr), A)[1]['id'] for c, cr in [('A', 35.5), ('B', 35.7), ('AB', 71.2)]}
res = call('GET', 'courses/alle/check', token=A)[1]
ok(not [x for c in ids.values() for x in res[c] if x['level'] != 'info'], 'stimmige Anlage', [res[c] for c in ids.values()])
r = check(rd('AB', 73.5), ids['AB']); ok(has(r, 'warn', 'passt nicht zu den Schleifen'), 'CR der Runde passt nicht zu den Schleifen', r)
bad = rd('B', 35.7); j = next(i for i in range(1, 9) if bad['holes'][i]['par'] != bad['holes'][0]['par']); bad['holes'][0]['par'], bad['holes'][j]['par'] = bad['holes'][j]['par'], bad['holes'][0]['par']
r = check(bad, ids['B']); ok(has(r, 'warn', 'anderes Par'), 'Par einer Schleife abweichend', r)
sw = rd('A', 35.5); sw['holes'][0]['si'], sw['holes'][1]['si'] = sw['holes'][1]['si'], sw['holes'][0]['si']
r = check(sw, ids['A']); ok(has(r, 'warn', 'Reihenfolge des Stroke Index'), 'Stroke Index der Schleife', r)

print('OK' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
