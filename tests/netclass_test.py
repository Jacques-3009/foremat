"""Nettoklassen: eine, zwei oder drei Klassen, automatisch oder mit festen HCPI-Grenzen. Für alle Spielformen mit Nettowertung,
mehrtägige Turniere (Gesamtwertung) und Damen/Herren getrennt. Braucht einen frischen Testserver mit PIN 1234test:
  FOREMAT_DATA=<ordner> php -S 127.0.0.1:8012 -t web
  python tests/netclass_test.py"""
import json, sys, urllib.error, urllib.request

B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8012') + '/api.php?p='
PIN = sys.argv[2] if len(sys.argv) > 2 else '1234test'


def call(p, b=None, t='', m=None):
    r = urllib.request.Request(B + p + (f'&m={m}' if m else ''), data=None if b is None else json.dumps(b).encode(), headers={'X-Token': t})
    try:
        return json.load(urllib.request.urlopen(r))
    except urllib.error.HTTPError as e:
        return {'ERR': e.code, **json.load(e)}


fails = []
def check(ok, *what):
    if not ok: fails.append(what)


A = call('login', {'pin': PIN})['token']
FMT = call('me')['formats']
demo = [c for c in call('courses', t=A) if c['id'] == 'demo'][0]
cid = call('courses', dict(demo, name='Klassenplatz'), A)['id']
HI = [2.0, 5.5, 8.0, 12.0, 12.1, 15.0, 18.4, 22.0, 24.0, 24.1, 30.0, 36.0]  # 12 Herren
SETS = [  # (Einstellungen, erwartete Klasse je HCPI)
    (dict(netCount=1, netLimits=None), 'AAAAAAAAAAAA'),
    (dict(netCount=2, netLimits=None), 'AAAAAABBBBBB'),
    (dict(netCount=3, netLimits=None), 'AAAABBBBCCCC'),
    (dict(netCount=2, netLimits=[18.4]), 'AAAAAAABBBBB'),
    (dict(netCount=3, netLimits=[12.0, 24.0]), 'AAAABBBBBCCC'),
]
CASES = [(f, x) for f, x in (('both', {}), ('stableford', {}), ('aggregate', {}), ('bestball', {'teamSize': 2}), ('bestball', {'teamSize': 4}), ('fourball', {}),
                              ('greensome', {}), ('foursomes', {}), ('scramble', {'teamSize': 2}), ('scramble', {'teamSize': 4}))] + [('multi', {})]
for fmt, extra in CASES:
    multi = fmt == 'multi'
    f = 'stableford' if multi else fmt
    F = FMT[f]
    sc = F['scoring'][0] if isinstance(F.get('scoring'), list) else F.get('scoring')
    al = F.get('sizes', {}).get(str(extra.get('teamSize')), F['allowance'])
    day = dict(date='2027-07-01', course=cid, format=f, scoring=sc, allowance=al, time='10:00', gap=10, startTee=1, **extra)
    for k, (cfg, want) in enumerate(SETS):
        body = dict(name=f'K {fmt}{extra} {k}', netClasses=True, netJoint=False, **cfg, **(dict(days=[day, dict(day, date='2027-07-02')]) if multi else day))
        r = call('rounds', body, A)
        if 'ERR' in r: fails.append((fmt, extra, cfg, 'anlegen', r)); continue
        rid = r['id']
        for i, h in enumerate(HI): call(f'rounds/{rid}/squad', dict(first=f'H{i:02d}', last='Herr', hi=h, gender='M'), A)
        call(f'rounds/{rid}/squad', dict(first='Dora', last='Dame', hi=20.0, gender='W'), A)
        g = call('rounds/' + rid, t=A)
        names = {p['id']: p['first'] for p in g['squad']}
        got = ''.join(g['groups']['map'][pid][-1] for pid in sorted(g['groups']['map'], key=lambda x: names[x]) if names[pid].startswith('H'))
        check(got == want, fmt, extra, cfg, 'Einteilung', got, 'erwartet', want)
        dame = 'W' + ('B' if cfg['netLimits'] and cfg['netLimits'][0] < 20 else 'A')  # Dame allein: automatisch A, feste Grenzen nach HCPI 20
        check(g['groups']['map'][[p for p, n in names.items() if n == 'Dora'][0]] == dame, fmt, extra, cfg, 'Dame', g['groups'])
        if k == 4:
            lab = g['groups']['labels']
            check(lab.get('MA') == 'Herren Netto A (HCPI bis 12,0)' and lab.get('MB') == 'Herren Netto B (HCPI 12,1 bis 24,0)' and lab.get('MC') == 'Herren Netto C (HCPI ab 24,1)', fmt, extra, 'Texte', lab)
            # Flights, Start, Gesamtwertung bzw. Live-Wertung tragen die Klassen
            ids = [p['id'] for p in g['squad']]
            fl = [dict(players=[dict(id=i) for i in ids[j:j + 4]]) for j in range(0, 12, 4)]
            x = call(f'rounds/{rid}/flights', {'flights': fl}, A)
            check('ERR' not in x, fmt, extra, 'flights', x)
            st = call(f'rounds/{rid}/start', {}, A)
            check('ERR' not in st, fmt, extra, 'start', st)
            code = g['code']
            live = call('live/' + code)
            check(set(live.get('groups', {}).get('labels', live.get('groups') or {})) >= {'MA', 'MB', 'MC'}, fmt, extra, 'Live-Klassen', live.get('groups'))
            if multi:
                tot = call('total/' + code)
                check(tot.get('groups') and 'MA' in tot['groups'], fmt, extra, 'Gesamt-Klassen', tot.get('groups'))
            # nachträglich ändern: eine Klasse
            upd = dict(body, netCount=1, netLimits=None)
            for key in ('days',): upd.pop(key, None)
            if multi: upd.update(day)
            x = call('rounds/' + rid, upd, A, m='PUT')
            check('ERR' not in x, fmt, extra, 'ändern', x)
            g = call('rounds/' + rid, t=A)
            check(set(g['groups']['map'].values()) <= {'MA', 'WA'}, fmt, extra, 'nach Änderung', set(g['groups']['map'].values()))
    print('ok' if not fails else 'FEHLER', fmt, extra)

# ungültige Eingaben
bad = dict(name='Falsch', date='2027-07-01', course=cid, format='stableford', scoring='stableford', allowance=100, netClasses=True)
for cfg in (dict(netCount=4), dict(netCount=3, netLimits=[24.0, 12.0]), dict(netCount=3, netLimits=[12.0]), dict(netCount=2, netLimits=['x'])):
    r = call('rounds', dict(bad, **cfg), A)
    check(r.get('ERR') == 422, 'ungültig angenommen', cfg, r)
# ältere Turniere ohne netCount: wie bisher drei Klassen
print('\nFEHLER:' if fails else '\nAlle Tests bestanden', *fails, sep='\n')
sys.exit(1 if fails else 0)
