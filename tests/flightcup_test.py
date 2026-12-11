"""Flight gegen Flight (jeder Flight ist ein Team). python tests/flightcup_test.py [http://127.0.0.1:8012] [PIN]"""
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
PAR = [h['par'] for h in demo['holes']]


def day(fmt, **k):
    return dict(dict(course='demo', date='2027-07-01', format=fmt, allowance=100, time='09:00', gap=10, startTee=1, holes='all'), **k)


def setup(days, n=12, **k):
    body = dict(name='Flights', flightCup=True, **k, **({'days': days} if len(days) > 1 else days[0]))
    s, r = call('POST', 'rounds', body, A); ok(s == 200, 'anlegen', r)
    rid = r['id']
    for i in range(n): call('POST', f'rounds/{rid}/squad', dict(first=f'S{i:02d}', last='Spieler', hi=10 + i, gender='M'), A)
    return rid


def start(rid, sizes):
    g = call('GET', 'rounds/' + rid, token=A)[1]
    ids = [p['id'] for p in g['squad'] if not p['host']]
    fl, i = [], 0
    for s_ in sizes: fl.append({'players': [{'id': x} for x in ids[i:i + s_]]}); i += s_
    s, x = call('POST', f'rounds/{rid}/flights', {'flights': fl}, A); ok(s == 200, 'Flights', x)
    s, x = call('POST', f'rounds/{rid}/start', {}, A); ok(s == 200, 'Start', x)
    g = call('GET', 'rounds/' + rid, token=A)[1]
    return [f['code'] for f in g['round']['flights']], g['code']


def play(codes, better):
    """Flight k spielt um better(k) Schläge besser als Par+2 auf jedem Loch"""
    for k, fc in enumerate(codes):
        lv = call('GET', 'live/' + fc, token=A)[1]
        for u in lv['units']:
            s, x = call('POST', f'live/{fc}/scores', {'items': [dict(unit=u['id'], hole=h, strokes=max(1, PAR[h] + 2 - better(k) if h < 6 else PAR[h] + 2)) for h in range(18)]}, A)
            ok(s == 200, 'Scores', x)


CASES = [('fourball', dict(scoring='stableford')), ('fourball', dict(scoring='stroke')), ('bestball', dict(scoring='stableford', teamSize=2)), ('bestball', dict(scoring='stableford', teamSize=4)),
         ('greensome', dict(scoring='stableford')), ('foursomes', dict(scoring='stroke')), ('scramble', dict(scoring='stableford', teamSize=4)), ('scramble', dict(scoring='stroke', teamSize=2)),
         ('aggregate', {})]
for fmt, extra in CASES:
    rid = setup([day(fmt, **extra)])
    r = call('GET', 'rounds/' + rid, token=A)[1]['round']
    ok(r['flightCup'] is True and r['teamCup'] == 0, fmt, 'Einstellung gespeichert')
    codes, code = start(rid, [4, 4, 4])
    play(codes, lambda k: [1, 3, 2][k])  # Flight 2 am besten, dann 3, dann 1
    st = call('GET', 'live/' + code)[1]
    fc = st.get('flightCup')
    ok(fc and fc['kind'] == 'flight' and len(fc['teams']) == 3, fmt, extra, 'Flightwertung', st.get('flightCup'))
    if fc:
        ok([t['name'] for t in fc['teams']] == ['Flight 2', 'Flight 3', 'Flight 1'] and [t['pos'] for t in fc['teams']] == [1, 2, 3], fmt, extra, 'Reihenfolge', fc['teams'])
        units = 1 if extra.get('teamSize') == 4 else 4 if fmt == 'aggregate' else 2
        units = 4 if fmt == 'aggregate' else units
        ok(all(len(t['players']) == units for t in fc['teams']), fmt, extra, 'Einheiten je Flight', [len(t['players']) for t in fc['teams']])
        ok(fc['type'] == ('stroke' if extra.get('scoring') == 'stroke' else 'stableford'), fmt, extra, 'Zählweise', fc['type'])
    print('ok' if not fails else '..', fmt, extra)

# Summe und Streichergebnis, ungleich große Flights, Einzelform
for score in ('sum', 'drop', 'avg'):
    rid = setup([day('stableford', scoring='stableford')], n=7, teamScore=score)
    codes, code = start(rid, [4, 3])
    play(codes, lambda k: 0)
    fc = call('GET', 'live/' + code)[1]['flightCup']
    v = {t['name']: t['value'] for t in fc['teams']}
    got = {t['name']: [p['value'] for p in t['players']] for t in fc['teams']}
    exp = {k: {'sum': sum(x), 'drop': sum(x) - min(x), 'avg': round(sum(x) / len(x), 1)}[score] for k, x in got.items()}
    ok(v == exp and sorted(len(x) for x in got.values()) == [3, 4], score, 'Wert', v, exp)
    if score == 'drop': ok(sum(p['dropped'] for t in fc['teams'] for p in t['players']) == 2, 'je Flight ein Streichergebnis')
    ok(fc['teams'][0]['value'] >= fc['teams'][1]['value'], score, 'Reihenfolge')
# Gleichstand: ohne Vorgabe gleiche Punkte
rid = setup([day('stableford', scoring='stableford', allowance=0)], n=8)
codes, code = start(rid, [4, 4]); play(codes, lambda k: 1)
fc = call('GET', 'live/' + code)[1]['flightCup']
ok([t['pos'] for t in fc['teams']] == [1, 1], 'Gleichstand teilt den Platz', fc['teams'])

# Teamwertung und Flightwertung schließen sich aus; Lochspiel ohne Flightwertung
s, r = call('POST', 'rounds', dict(name='x', flightCup=True, teamCup=2, **day('fourball', scoring='stableford')), A)
g = call('GET', 'rounds/' + r['id'], token=A)[1]['round']; ok(g['teamCup'] == 0 and g['flightCup'], 'nur eine Teamwertung')
rid = setup([day('fourball', scoring='match')], n=8)
codes, code = start(rid, [4, 4])
ok('flightCup' not in call('GET', 'live/' + code)[1], 'Vierball-Lochspiel ohne Flightwertung')
# vor dem ersten Ergebnis: alle Flights ohne Wert
rid = setup([day('scramble', scoring='stableford', teamSize=4)], n=8)
codes, code = start(rid, [4, 4])
fc = call('GET', 'live/' + code)[1]['flightCup']; ok(fc and all(t['value'] is None and t['pos'] is None for t in fc['teams']), 'vor dem Spiel ohne Wert', fc)
# Einstellung ändern: aus und wieder an
s, x = call('PUT', 'rounds/' + rid, dict(name='Flights', flightCup=False, **day('scramble', scoring='stableford', teamSize=4)), A)
ok(s == 200 and not call('GET', 'rounds/' + rid, token=A)[1]['round']['flightCup'], 'ausschalten', x)

# Mehrtägig: Tag 1 Scramble 4er, Tag 2 Vierball; Teams = Flights von Tag 1, Gesamt = Summe der Tage
rid = setup([day('scramble', scoring='stableford', teamSize=4), day('fourball', scoring='stableford', date='2027-07-02')], n=8)
t = call('GET', 'rounds/' + rid, token=A)[1]
d1, d2 = [x['id'] for x in t['days']]
c1, code1 = start(d1, [4, 4]); play(c1, lambda k: [2, 1][k])
ok(call('GET', 'rounds/' + d2, token=A)[1]['round']['flightCup'], 'Tag 2 übernimmt die Einstellung')
c2, code2 = start(d2, [4, 4]); play(c2, lambda k: [0, 3][k])
a = {x['name']: x['value'] for x in call('GET', 'live/' + code1)[1]['flightCup']['teams']}
b = {x['name']: x['value'] for x in call('GET', 'live/' + code2)[1]['flightCup']['teams']}
tot = call('GET', 'total/' + code1)[1].get('flightCup')
ok(tot and tot['days'] == 2 and {x['name']: x['value'] for x in tot['teams']} == {k: round(a[k] + b[k], 1) for k in a}, 'Gesamt = Summe der Tage', tot, a, b)
# Tag 2 mit getauschten Flights: Spieler zählen weiter für ihren Flight von Tag 1
rid = setup([day('stableford', scoring='stableford'), day('stableford', scoring='stableford', date='2027-07-02')], n=8)
t = call('GET', 'rounds/' + rid, token=A)[1]
d1, d2 = [x['id'] for x in t['days']]
start(d1, [4, 4])
g = call('GET', 'rounds/' + d2, token=A)[1]
ids = [p['id'] for p in g['squad'] if not p['host']]
call('POST', f'rounds/{d2}/flights', {'flights': [{'players': [{'id': x} for x in ids[4:]]}, {'players': [{'id': x} for x in ids[:4]]}]}, A)
call('POST', f'rounds/{d2}/start', {}, A)
codes = [f['code'] for f in call('GET', 'rounds/' + d2, token=A)[1]['round']['flights']]
play(codes, lambda k: [3, 0][k])  # neuer Flight 1 = Spieler von Flight 2 aus Tag 1
fc = call('GET', 'live/' + call('GET', 'rounds/' + d2, token=A)[1]['code'])[1]['flightCup']
ok(fc['teams'][0]['name'] == 'Flight 2', 'Team nach Flight von Tag 1', fc['teams'])

print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
sys.exit(1 if fails else 0)
