"""Beispielturnier im Testsystem anlegen und Handy-Ansichten fotografieren."""
import json, os, subprocess, sys, urllib.parse, urllib.request
from PIL import Image
W = os.path.dirname(os.path.abspath(__file__)).replace('\\', '/')
B = 'http://127.0.0.1:8012/'
CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'


def c(m, p, b=None, t=''):
    r = urllib.request.Request(B + 'api.php?p=' + p, data=None if m == 'GET' else json.dumps(b or {}).encode(), headers={'X-Token': t})
    return json.load(urllib.request.urlopen(r))


A = c('POST', 'setup', {'pin': 'test-pin-lokal'})['token']
demo = [x for x in c('GET', 'courses', t=A) if x['id'] == 'demo'][0]
cid = c('POST', 'courses', dict(demo, name='Golfclub Musterland'), A)['id']
O = c('POST', 'register', dict(first='Olga', last='Beispiel', email='olga@example.org', password='geheim-123', consent=True))['token']
D = lambda n: dict(date=f'2027-05-{n}', course=cid, format='both', scoring='mixed', allowance=95, time='10:00', gap=10)
P = [('Anna', 'Adler', 8.4, 'W'), ('Ben', 'Busch', 12.1, 'M'), ('Cora', 'Dorn', 15.7, 'W'), ('Dirk', 'Ernst', 18.2, 'M'), ('Eva', 'Frey', 21.5, 'W'), ('Finn', 'Hahn', 24.9, 'M'), ('Gina', 'Lang', 5.2, 'W'), ('Hans', 'Roth', 28.3, 'M')]


def tournament(n_days, joined=8):
    r = c('POST', 'rounds', dict(name='Frühlings-Cup', netClasses=True, netJoint=True, tiebreak='hard', days=[D(14 + i) for i in range(n_days)]), O)['id']
    d = c('GET', 'rounds/' + r, t=O)
    sec = [c('POST', 'join/' + d['invite'], dict(first=f, last=l, hi=h, gender=g, email=f'{f}@example.org', consent=True))['secret'] for f, l, h, g in P[:joined]]
    d = c('GET', 'rounds/' + r, t=O)
    return r, d, sec, {p['first']: p['id'] for p in d['squad']}


def play(day, ids, holes=18, start=True):
    g = [[ids[p[0]] for p in P[s:s + 4]] for s in (0, 4)]
    c('POST', f'rounds/{day}/flights', {'flights': [{'players': [{'id': i} for i in x]} for x in g]}, O)
    if not start:
        return None
    c('POST', f'rounds/{day}/start', t=O)
    fl = c('GET', f'rounds/{day}', t=O)['round']['flights']
    for k, f in enumerate(fl):
        c('POST', f"live/{f['code']}/scores", {'items': [dict(unit=i, hole=h, strokes=q['par'] + (1 if (h * 5 + j * 3 + k) % 18 < P[k * 4 + j][2] * .95 else 0)) for j, i in enumerate(g[k]) for h, q in enumerate(demo['holes'][:holes])]})
    return [f['code'] for f in fl]


shots = []
r0, d0, s0, i0 = tournament(1, 6)                                   # Vorbereitung: Kader und Einteilung
g = [[i0[p[0]] for p in P[:4]], [i0[p[0]] for p in P[4:6]]]
c('POST', f'rounds/{r0}/flights', {'flights': [{'players': [{'id': i} for i in x]} for x in g]}, O)
r1, d1, s1, i1 = tournament(1)                                      # läuft, 4 Löcher gespielt
f1 = play(r1, i1, 4)
r2, d2, s2, i2 = tournament(1)                                      # alle Löcher eingetragen, Anna hat gespeichert
f2 = play(r2, i2)
req = urllib.request.Request(B + f'api.php?p=live/{f2[0]}/card', data=b'{"do":"save"}', headers={'X-Player': s2[0]})
urllib.request.urlopen(req).read()
r3, d3, s3, i3 = tournament(2)                                      # beendet
for x in d3['days']:
    play(x['id'], i3)
    c('POST', f"rounds/{x['id']}/finish", t=O)
pl = lambda d, s: {'player:' + d['invite']: s}
for name, ls, h, sel, off in (
    ('o_neu', {'token': O}, '#/neu', '', 0),
    ('o_einladen', {'token': O}, f'#/turnier/{r0}', 'h2:Spielpartner einladen', 12),
    ('o_flights', {'token': O}, f'#/turnier/{r0}', 'h2:Flights', 12),
    ('o_sieger', {}, f"#/gesamt/{d3['code']}", '', 0),
    ('p_anmelden', {}, f"#/einladung/{d0['invite']}", 'h2:Jetzt anmelden', 14),
    ('p_dabei', pl(d1, s1[0]), f"#/einladung/{d1['invite']}", 'h2:Hallo', 60),
    ('p_eingabe', pl(d1, s1[0]), f'#/f/{f1[0]}', 'h1:Fr', 14),
    ('p_bestaetigen', pl(d2, s2[1]), f'#/f/{f2[0]}', 'button:Ergebnis best', 560),
    ('p_rangliste', {}, f"#/live/{d1['code']}", 'h1:Fr', 14),
):
    q = urllib.parse.urlencode(dict(ls=json.dumps(ls), h=h, sel=sel, off=off))
    out = f'{W}/s_{name}.png'
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-first-run', f'--user-data-dir={W}/chr_{name}', '--hide-scrollbars', '--force-device-scale-factor=2', '--window-size=600,900', '--virtual-time-budget=9000',
                    f'--screenshot={out}', B + 'frame.html?' + q], stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL, timeout=90)
    Image.open(out).convert('RGB').crop((0, 0, 780, 1480)).save(out)
    shots.append(out)
s = Image.new('RGB', (len(shots) * 270, 500), '#777')
for k, f in enumerate(shots):
    s.paste(Image.open(f).resize((260, 493)), (k * 270, 3))
s.save(W + '/shots.png')
print(len(shots))
