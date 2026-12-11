"""27-Loch-Anlagen (3 × 9, Runden A+B, A+C, B+C, A, B, C). python tests/facility_test.py [http://127.0.0.1:8012] [PIN]"""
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
demo = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == 'demo'][0]
LOOP = {'A': demo['holes'][:9], 'B': demo['holes'][9:], 'C': demo['holes'][:9]}


def course(combo, **k):
    if len(combo) == 2:
        holes = LOOP[combo[0]] + LOOP[combo[1]]
        holes = [dict(par=h['par'], si=i + 1) for i, h in enumerate(holes)]
    else:
        holes = [dict(par=h['par'], si=i + 1) for i, h in enumerate(LOOP[combo])]
    par = sum(h['par'] for h in holes)
    tees = [dict(name='Gelb', gender='M', cr=36.0 * len(holes) / 9, slope=130, par=par, lengths=[], table=[])]
    return dict(dict(name=f'Testanlage, Platz {combo}', country='DE', unit='m', holes=holes, tees=tees, group='Testanlage', combo=combo), **k)


ids = {}
for c in ['AB', 'AC', 'BC', 'A', 'B', 'C']:
    s, r = call('POST', 'courses', course(c), A); ok(s == 200, 'anlegen', c, r)
    ids[c] = r.get('id')
lst = {x['id']: x for x in call('GET', 'courses', token=A)[1]}
ok(all(lst[ids[c]].get('group') == 'Testanlage' and lst[ids[c]].get('combo') == c for c in ids), 'Anlage und Runde gespeichert')
ok(len(lst[ids['A']]['holes']) == 9 and len(lst[ids['AB']]['holes']) == 18, 'Lochzahl')

# falsche Angaben
s, r = call('POST', 'courses', dict(course('A'), combo='AB'), A); ok(s == 422, 'AB mit 9 Löchern abgelehnt', s, r)
s, r = call('POST', 'courses', dict(course('A'), combo='AD'), A); ok(s == 422, 'unbekannte Runde abgelehnt', s, r)
s, r = call('POST', 'courses', dict(course('A'), group=''), A); ok(s == 422, 'leerer Anlagenname abgelehnt', s, r)
# normaler Platz bleibt ohne Anlage
s, r = call('POST', 'courses', dict(demo, name='Ohne Anlage'), A); ok(s == 200 and 'group' not in lst.get(r['id'], {}), 'normaler Platz', r)
plain = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == r['id']][0]
ok('group' not in plain and 'combo' not in plain, 'normaler Platz ohne group/combo', plain)
# bearbeiten behält die Zuordnung, ohne group fällt sie weg
s, r = call('PUT', 'courses/' + ids['BC'], course('BC', name='Testanlage, Platz B+C neu'), A); ok(s == 200, 'bearbeiten', r)
bc = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == ids['BC']][0]
ok(bc['name'].endswith('neu') and bc['combo'] == 'BC', 'bearbeitet', bc.get('combo'))

# Turniere auf den Runden: ein Tag A+B, mehrtägig A+C und Schleife B (9 Löcher), Teams
for fmt in ['stableford', 'matchplay', 'eclectic', 'scramble']:
    s, r = call('POST', 'rounds', dict(name=f'Anlage {fmt}', course=ids['AB'], date='2027-06-01', format=fmt, allowance=100 if fmt != 'eclectic' else 0, **({'scoring': 'stableford', 'teamSize': 4} if fmt == 'scramble' else {}), time='09:00', gap=10, startTee=1, holes='all'), A)
    ok(s == 200, fmt, 'auf A+B', r)
    if s == 200:
        g = call('GET', 'rounds/' + r['id'], token=A)[1]
        ok(g['holes'] == 18 and g['round']['course']['combo'] == 'AB', fmt, 'Platz im Turnier', g['holes'], g['round'].get('course', {}).get('combo'))
days = [dict(course=ids['AC'], date='2027-06-02', format='stableford', allowance=100, time='09:00', gap=10, startTee=1, holes='all'),
        dict(course=ids['B'], date='2027-06-03', format='stableford', allowance=100, time='09:00', gap=10, startTee=1, holes='all')]
s, r = call('POST', 'rounds', dict(name='Anlage mehrtägig', days=days), A); ok(s == 200, 'mehrtägig A+C und B', r)
if s == 200:
    g = call('GET', 'rounds/' + r['id'], token=A)[1]
    h = [call('GET', 'rounds/' + d['id'], token=A)[1]['holes'] for d in g['days']]
    ok(h == [18, 9], 'mehrtägig: 18 und 9 Löcher', h)

# Region: gespeichert, leer weggelassen, zu lang abgelehnt, beim Bearbeiten übernommen
s, r = call('POST', 'courses', dict(demo, name='Mit Region', region=' Hessen '), A); ok(s == 200, 'Region', r)
rc = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == r['id']][0]; ok(rc.get('region') == 'Hessen', 'Region gespeichert', rc.get('region'))
s, r2 = call('PUT', 'courses/' + r['id'], dict(demo, name='Mit Region', region=''), A)
rc = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == r['id']][0]; ok('region' not in rc, 'Region entfernt', rc.get('region'))
s, r = call('POST', 'courses', dict(demo, name='Zu lang', region='x' * 241), A); ok(s == 422, 'Region zu lang abgelehnt', s)
s, r = call('PUT', 'courses/' + ids['A'], course('A', region='Andalusien'), A)
ra = [x for x in call('GET', 'courses', token=A)[1] if x['id'] == ids['A']][0]; ok(ra.get('region') == 'Andalusien' and ra['combo'] == 'A', 'Anlage mit Region', ra)

print('OK' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
