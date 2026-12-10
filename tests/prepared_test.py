"""Vorbereitete Spieler: Organisator oder Admin trägt nur Vor- und Nachnamen ein, der Spieler ergänzt bei der Anmeldung per Link HCPI, Wertung und E-Mail.
Für alle Spielformen, mehrtägige Turniere, Turniere vom Admin und vom Organisator. Braucht einen frischen Testserver mit PIN 1234test:
  FOREMAT_DATA=<ordner> php -S 127.0.0.1:8012 -t web
  python tests/prepared_test.py"""
import json, random, sys, urllib.error, urllib.request

B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8012') + '/api.php?p='


def call(p, b=None, t='', pl='', m=None):
    r = urllib.request.Request(B + p + (f'&m={m}' if m else ''), data=None if b is None else json.dumps(b).encode(), headers={'X-Token': t, 'X-Player': pl})
    try:
        return json.load(urllib.request.urlopen(r))
    except urllib.error.HTTPError as e:
        return {'ERR': e.code, **json.load(e)}


fails = []
def check(ok, *what):
    if not ok: fails.append(what)


A = call('login', {'pin': '1234test'})['token']
FMT = call('me')['formats']
demo = [c for c in call('courses', t=A) if c['id'] == 'demo'][0]
cid = call('courses', dict(demo, name='Vorbereitet'), A)['id']
O = call('register', dict(first='Olga', last='Org', email=f'o{random.randint(1, 10**9)}@example.org', password='geheim-123', consent=True, terms=True))['token']
CASES = [('both', {}), ('brutto', {}), ('stableford', {}), ('aggregate', {}), ('bestball', {'teamSize': 2}), ('bestball', {'teamSize': 4}), ('fourball', {}), ('fourball', {'scoring': 'match'}),
         ('greensome', {}), ('foursomes', {}), ('scramble', {'teamSize': 2}), ('scramble', {'teamSize': 4}), ('multi', {}), ('admin', {})]
n = 0
for fmt, extra in CASES:
    n += 1
    multi, admin = fmt == 'multi', fmt == 'admin'
    f = 'stableford' if multi or admin else fmt
    F = FMT[f]
    sc = extra.get('scoring', F['scoring'][0] if isinstance(F.get('scoring'), list) else F.get('scoring'))
    al = F.get('matchAllowance') if sc == 'match' else F.get('sizes', {}).get(str(extra.get('teamSize')), F['allowance'])
    day = {k: v for k, v in dict(date='2027-07-01', course=cid, format=f, scoring=sc, allowance=al, time='10:00', gap=10, startTee=1, **{k: v for k, v in extra.items() if k != 'scoring'}).items() if v is not None}
    tok = A if admin else O
    body = dict(name=f'Vorb {fmt} {extra}', **(dict(days=[day, dict(day, date='2027-07-02')]) if multi else day))
    if not admin: body['me'] = dict(hi=20, gender='M')
    rid = call('rounds', body, tok)['id']
    inv = call('rounds/' + rid, t=tok)['invite']
    # nur Namen eintragen
    for first, last in (('Anna', 'Müller'), ('Bernd', 'Schulz'), ('Carla', 'Weiß'), ('Dirk', 'Kühn')):
        x = call(f'rounds/{rid}/squad', dict(first=first, last=last, hi='', gender='', email=''), tok)
        check('ERR' not in x, fmt, extra, 'eintragen', first, x)
    sq = {p['first']: p for p in call('rounds/' + rid, t=tok)['squad']}
    check(all(sq[k]['pending'] for k in ('Anna', 'Bernd', 'Carla', 'Dirk')), fmt, extra, 'pending fehlt')
    four = [sq[k]['id'] for k in ('Anna', 'Bernd', 'Carla', 'Dirk')]
    x = call(f'rounds/{rid}/flights', {'flights': [dict(players=[dict(id=i) for i in four])]}, tok)
    check('ERR' not in x, fmt, extra, 'flights', x)
    st = call(f'rounds/{rid}/start', {}, tok)
    check(st.get('ERR') == 422 and 'fehlen noch HCPI' in st.get('detail', ''), fmt, extra, 'Start trotz fehlender Angaben', st)
    # Anmeldung per Link: andere Schreibweise, Damen-Wertung
    secs = {}
    for first, last, g, hi in (('anna', 'MUELLER', 'W', 12.3), ('Bernd', 'Schulz', 'M', 8.0), ('Carla', 'Weiss', 'W', 30.1), ('Dirk', 'Kühn', 'M', 17.4)):
        j = call('join/' + inv, dict(first=first.capitalize() if first == 'anna' else first, last=last.capitalize(), email=f'{first.lower()}{n}@example.org', hi=hi, gender=g, consent=True, terms=True))
        check('secret' in j, fmt, extra, 'anmelden', first, j)
        secs[first] = j.get('secret')
    g = call('rounds/' + rid, t=tok)
    check(len(g['squad']) == (4 if admin else 5), fmt, extra, 'doppelte Einträge', [p['name'] for p in g['squad']])
    check(not any(p['pending'] for p in g['squad']), fmt, extra, 'noch pending')
    anna = [p for p in g['squad'] if p['first'] == 'Anna'][0]
    check(anna['hi'] == 12.3 and anna['gender'] == 'W' and anna['email'] == f'anna{n}@example.org', fmt, extra, 'Anna nicht ergänzt', anna)
    fl = g['round']['flights'][0]['players']
    check(sorted(p['id'] for p in fl) == sorted(four), fmt, extra, 'Flight verändert')
    pa = ([p for p in fl if p["id"] == anna["id"]] or [{}])[0]
    if not pa: print(fails); break
    tees = {t['id']: t for t in g['round']['course']['tees']}
    check(pa['hi'] == 12.3 and pa['gender'] == 'W' and tees.get(pa.get('tee'), {}).get('gender') in ('W', None), fmt, extra, 'Flight-Daten Anna', pa)
    if multi:
        d2 = call('rounds/' + g['days'][1]['id'], t=tok)
        check(d2['squad'] and not any(p['pending'] for p in d2['squad']), fmt, extra, 'Tag 2')
    # eingeladene Seite kennt Anna als angemeldet
    me = call('join/' + inv, pl=secs['anna'])
    check((me.get('me') or {}).get('name'), fmt, extra, 'Einladung ohne me', me)
    st = call(f'rounds/{rid}/start', {}, tok)
    check('ERR' not in st, fmt, extra, 'Start', st)
    print('ok' if not fails else 'FEHLER', fmt, extra)

# Sonderfälle in einem Turnier vom Admin
rid = call('rounds', dict(name='Sonderfälle', date='2027-07-03', course=cid, format='both', scoring='stroke', allowance=100, time='10:00', gap=10, startTee=1), A)['id']
inv = call('rounds/' + rid, t=A)['invite']
call(f'rounds/{rid}/squad', dict(first='Eva', last='Mit Mail', hi='', gender='', email='eva@example.org'), A)
call(f'rounds/{rid}/squad', dict(first='Max', last='Muster', hi='', gender='', email=''), A)
j = call('join/' + inv, dict(first='Evi', last='Anders', email='eva@example.org', hi=5, gender='W', consent=True, terms=True))
check('secret' in j, 'Mail-Treffer', j)
j = call('join/' + inv, dict(first='Max', last='Muster', email='max2@example.org', hi=9, gender='M', consent=True, terms=True))
j2 = call('join/' + inv, dict(first='Max', last='Muster', email='max3@example.org', hi=11, gender='M', consent=True, terms=True))
sq = call('rounds/' + rid, t=A)['squad']
check(len(sq) == 3, 'zweiter Max wird neuer Eintrag', [(p['name'], p['email']) for p in sq])
check([p['email'] for p in sq if p['first'] == 'Evi'] == ['eva@example.org'], 'Eva per Mail ergänzt', sq)
# Admin ergänzt selbst
call(f'rounds/{rid}/squad', dict(first='Zoe', last='Selbst', hi='', gender='', email=''), A)
z = [p for p in call('rounds/' + rid, t=A)['squad'] if p['first'] == 'Zoe'][0]
call(f'rounds/{rid}/squad', dict(id=z['id'], first='Zoe', last='Selbst', hi=22.2, gender='W', email=''), A)
z = [p for p in call('rounds/' + rid, t=A)['squad'] if p['first'] == 'Zoe'][0]
check(not z['pending'] and z['hi'] == 22.2, 'Admin ergänzt HCPI', z)
print('\nFEHLER:' if fails else '\nAlle Tests bestanden', *fails, sep='\n')
sys.exit(1 if fails else 0)
