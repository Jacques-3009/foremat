"""Spielformen: Kategorien, an/aus und eigene Spielformen des Admins. python tests/formats_test.py [http://127.0.0.1:8012] [PIN]"""
import json, random, sys, urllib.request, urllib.error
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
adm = lambda m, p, b=None: call(m, p, b, A)
s, st = adm('GET', 'formats')
ok(s == 200 and len([e for e in st['list'] if not e['custom']]) == 16, 'sechzehn feste Spielformen', s)
cats = {e['key']: e['cat'] for e in st['list']}
ok(cats['both'] == 'single' and cats['stableford'] == 'single' and cats['scramble'] == 'team' and cats['fourball'] == 'team', 'Kategorien vorbelegt', cats)
mail = f'otto{random.randint(1000, 9999)}@example.org'
O = call('POST', 'register', dict(name='Otto Org', email=mail, password='geheim-123', consent=True, terms=True))[1]['token']
ok(call('GET', 'formats', token=O)[0] == 403 and call('POST', 'formats', {}, O)[0] == 403 and call('GET', 'formats')[0] == 401, 'nur der Admin')


def cfg(lst):
    return {'builtin': {e['key']: {'cat': e['cat'], 'off': e['off']} for e in lst if not e['custom']}, 'custom': [e for e in lst if e['custom']]}


def custom(**k):
    return dict(dict(id=None, name='X', cat='fun', base='both', info='', allowance=95, teamSize=None, scoring=None, off=False, custom=True), **k)


base = st['list']
for bad, why in ((custom(name='Scramble'), 'Name wie feste Form'), (custom(base='skins'), 'Basis nicht freigegeben'), (custom(base='scramble', teamSize=3), 'Teamgröße'),
                 (custom(base='fourball', scoring=[]), 'keine Zählweise'), (custom(name='x' * 41), 'Name zu lang'), (custom(cat='spass'), 'Kategorie'), (custom(allowance=120), 'Vorgabe')):
    ok(adm('POST', 'formats', cfg(base + [bad]))[0] == 422, 'abgelehnt:', why)
ok(adm('POST', 'formats', cfg(base + [custom(name='A'), custom(name='a')]))[0] == 422, 'doppelter Name')
ok(adm('POST', 'formats', cfg([dict(e, off=True) for e in base]))[0] == 422, 'nicht alle aus')

# eigene Spielform je fester Regel, dazu Kategorie ändern
SC = {'both': 'mixed', 'brutto': 'stroke', 'stableford': 'stableford', 'aggregate': None, 'bestball': 'stableford', 'fourball': 'stableford', 'greensome': 'stableford', 'foursomes': 'stroke', 'scramble': 'stableford'}
mine = [custom(name=f'Eigene {k}', base=k, cat='fun', info=f'Info {k}', allowance=77, **({'teamSize': 4} if k == 'scramble' else {'scoring': ['stableford']} if k == 'fourball' else {})) for k in SC]
s, st = adm('POST', 'formats', cfg([dict(e, cat='fun') if e['key'] == 'greensome' else e for e in base] + mine))
ok(s == 200 and len([e for e in st['list'] if e['custom']]) == 9, 'eigene gespeichert', s, st if s != 200 else '')
ok([e for e in st['list'] if e['key'] == 'greensome'][0]['cat'] == 'fun', 'Kategorie geändert')
me = call('GET', 'me', token=O)[1]
ok(len(me['formatList']) == 25 and me['formatCats']['fun'].startswith('Sonder'), 'Organisator bekommt die Liste')
custom_of = {e['base']: e for e in st['list'] if e['custom']}
ids = [e['key'] for e in st['list'] if e['custom']]
ok(all(k.startswith('v') for k in ids) and len(set(ids)) == 9, 'Ids')
# erneutes Speichern behält die Ids
s, st2 = adm('POST', 'formats', cfg(st['list']))
ok([e['key'] for e in st2['list'] if e['custom']] == ids, 'Ids bleiben')

demo = [x for x in adm('GET', 'courses')[1] if x['id'] == 'demo'][0]
cid = adm('POST', 'courses', dict(demo, name='Formplatz'))[1]['id']
SC = {'both': 'mixed', 'brutto': 'stroke', 'stableford': 'stableford', 'aggregate': None, 'bestball': 'stableford', 'fourball': 'stableford', 'greensome': 'stableford', 'foursomes': 'stroke', 'scramble': 'stableford'}
for b, e in custom_of.items():
    day = dict(course=cid, date='2027-08-01', format=e['key'], scoring=SC[b], teamSize=(4 if b == 'scramble' else 2 if b == 'bestball' else None), allowance=77, time='09:00', gap=10, startTee=1)
    s, r = call('POST', 'rounds', dict(day, name=f'T {b}', me=dict(plays=False), netClasses=True, teamCup=2), O)
    ok(s == 200, b, 'anlegen', r)
    if s != 200: continue
    rid = r['id']
    g = call('GET', 'rounds/' + rid, token=O)[1]
    ok(g['round']['format'] == b and g['round']['variant'] == e['key'] and g['round']['formatName'] == e['name'], b, 'gespeichert', {k: g['round'].get(k) for k in ('format', 'variant', 'formatName')})
    ok(g['days'][0]['format'] == e['name'] and g['days'][0]['formatKey'] == e['key'] and g['days'][0]['formatBase'] == b, b, 'Tagesliste')
    lst = call('GET', 'rounds', token=O)[1]
    ok([x for x in lst if x['id'] == rid][0]['format'] == e['name'], b, 'Turnierliste')
    inv = call('GET', 'join/' + g['invite'])[1]
    ok(inv['format'] == e['name'] and inv['info'] == e['info'], b, 'Einladung')
    for i in range(8): call('POST', f'rounds/{rid}/squad', dict(first=f'S{i}', last='T', hi=4 + i * 3, gender='M'), O)
    pid = [p['id'] for p in call('GET', 'rounds/' + rid, token=O)[1]['squad'] if not p['host']]
    team = b in ('bestball', 'fourball', 'greensome', 'foursomes', 'aggregate') or b == 'scramble'
    fl = [{'players': [dict(id=x, **({'team': (1 if b == 'scramble' else 1 + k // 2)} if team else {})) for k, x in enumerate(pid[j:j + 4])]} for j in (0, 4)]
    s, x = call('POST', f'rounds/{rid}/flights', {'flights': fl}, O); ok(s == 200, b, 'Flights', x)
    s, x = call('POST', f'rounds/{rid}/start', {}, O); ok(s == 200, b, 'Start', x)
    g = call('GET', 'rounds/' + rid, token=O)[1]
    for f in g['round']['flights']:
        lv = call('GET', 'live/' + f['code'], token=O)[1]
        call('POST', f"live/{f['code']}/scores", {'items': [dict(unit=u['id'], hole=h, strokes=random.randint(3, 6)) for u in lv['units'] for h in range(18)]}, O)
    s, lv = call('GET', 'live/' + g['code'])
    ok(s == 200 and lv['format'].startswith(e['name']) and lv.get('board'), b, 'Rangliste', s, lv.get('detail'))
    # Bearbeiten mit derselben Spielform geht, Zählweise muss erlaubt sein
    s, x = call('PUT', 'rounds/' + rid, dict(day, name=f'T {b} neu'), O); ok(s == 200, b, 'bearbeiten', x)
    print('ok' if not fails else '..', b)

# Einschränkungen der eigenen Spielform
sc, fb = custom_of['scramble'], custom_of['fourball']
d0 = dict(course=cid, date='2027-08-02', allowance=90, time='09:00', gap=10, startTee=1, name='Grenzen', me=dict(plays=False))
ok(call('POST', 'rounds', dict(d0, format=sc['key'], scoring='stableford', teamSize=2), O)[0] == 422, 'feste Teamgröße')
ok(call('POST', 'rounds', dict(d0, format=fb['key'], scoring='match'), O)[0] == 422, 'Zählweise nicht erlaubt')
ok(call('POST', 'rounds', dict(d0, format='gibtsnicht', scoring='stableford'), O)[0] == 422, 'unbekannte Spielform')

# Abschalten: neu nicht mehr wählbar, bestehendes Turnier bleibt bearbeitbar
s, r = call('POST', 'rounds', dict(d0, format='both', scoring='mixed', name='Vorher'), O)
rid = r['id']
lst = adm('GET', 'formats')[1]['list']
adm('POST', 'formats', cfg([dict(e, off=True) if e['key'] in ('both', sc['key']) else e for e in lst]))
ok(call('POST', 'rounds', dict(d0, format='both', scoring='mixed'), O)[0] == 422, 'abgeschaltet: neu nicht')
ok(call('POST', 'rounds', dict(d0, format=sc['key'], scoring='stableford', teamSize=4), O)[0] == 422, 'eigene abgeschaltet: neu nicht')
ok(call('PUT', 'rounds/' + rid, dict(d0, format='both', scoring='mixed', name='Nachher'), O)[0] == 200, 'abgeschaltet: bestehendes bleibt')

# Löschen: Turniere behalten Name und Regel
t = [x for x in call('GET', 'rounds', token=O)[1] if x['name'] == 'T fourball neu'][0]
lst = adm('GET', 'formats')[1]['list']
adm('POST', 'formats', cfg([dict(e, off=False) for e in lst if e['key'] != fb['key']]))
g = call('GET', 'rounds/' + t['id'], token=O)[1]
ok(g['round']['formatName'] == fb['name'] and call('GET', 'live/' + g['code'])[0] == 200, 'gelöschte Spielform bleibt im Turnier')
s, x = call('PUT', 'rounds/' + t['id'], dict(course=cid, date='2027-08-01', format=fb['key'], scoring='stableford', allowance=80, time='09:00', gap=10, startTee=1, name='Weiter'), O)
ok(s == 200 and call('GET', 'rounds/' + t['id'], token=O)[1]['round']['formatName'] == fb['name'], 'bearbeiten nach dem Löschen', x)

# Mehrtägig: Tag 1 eigene Spielform, Tag 2 feste
dd = dict(course=cid, allowance=95, time='09:00', gap=10, startTee=1)
s, r = call('POST', 'rounds', dict(name='Zwei Tage', me=dict(plays=False), days=[dict(dd, date='2027-09-01', format=custom_of['stableford']['key'], scoring='stableford', counts=True), dict(dd, date='2027-09-02', format='stableford', scoring='stableford', counts=True)]), O)
ok(s == 200, 'mehrtägig', r)
g = call('GET', 'rounds/' + r['id'], token=O)[1]
ok([x['format'] for x in g['days']] == [custom_of['stableford']['name'], 'Nur Netto (Stableford)'], 'Tage mit eigenen Namen', [x['format'] for x in g['days']])
print('Alle Tests bestanden' if not fails else f'{len(fails)} Fehler')
