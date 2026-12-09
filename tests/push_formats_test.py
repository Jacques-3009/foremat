"""Benachrichtigungen in allen Spielformen (Erinnerung 1 Stunde und 15 Minuten vorher, Turnierstart, Ergebnis bestätigen).
Braucht das Python-Paket cryptography und einen frischen Testserver mit PIN 1234test:
  FOREMAT_PUSH_TEST=http://127.0.0.1:9555 FOREMAT_DATA=<ordner> php -S 127.0.0.1:8012 -t web
  python tests/push_formats_test.py <ordner>/foremat-php.db"""
import base64, json, random, sqlite3, sys, threading, time, urllib.error, urllib.request
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization, hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

B = 'http://127.0.0.1:8012/api.php?p='
DB = sys.argv[1]
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
KEYS, GOT = {}, []


def hk(salt, ikm, info, n):
    return HKDF(hashes.SHA256(), n, salt, info).derive(ikm)


class H(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        priv, pub, auth = KEYS[self.path]
        salt, kid = body[:16], body[21:86]
        shared = priv.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), kid))
        ikm = hk(auth, shared, b'WebPush: info\0' + pub + kid, 32)
        txt = AESGCM(hk(salt, ikm, b'Content-Encoding: aes128gcm\0', 16)).decrypt(hk(salt, ikm, b'Content-Encoding: nonce\0', 12), body[86:], None)
        GOT.append((self.path, json.loads(txt.rstrip(b'\0')[:-1])))
        self.send_response(201); self.end_headers()

    def log_message(self, *a):
        pass


threading.Thread(target=HTTPServer(('127.0.0.1', 9555), H).serve_forever, daemon=True).start()


def call(p, b=None, t='', pl='', m=None):
    u = B + p + (f'&m={m}' if m else '')
    r = urllib.request.Request(u, data=None if b is None else json.dumps(b).encode(), headers={'X-Token': t, 'X-Player': pl})
    try:
        return json.load(urllib.request.urlopen(r))
    except urllib.error.HTTPError as e:
        return {'ERR': e.code, **json.load(e)}


def tick():
    c = sqlite3.connect(DB); c.execute("UPDATE foremat_meta SET v='0' WHERE k='tick'"); c.commit(); c.close()
    call('tick'); time.sleep(1.5)


def sub(path):
    priv = ec.generate_private_key(ec.SECP256R1())
    pub = priv.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    auth = random.randbytes(16)
    KEYS[path] = (priv, pub, auth)
    return dict(endpoint='http://127.0.0.1:9555' + path, keys=dict(p256dh=b64(pub), auth=b64(auth)))


A = call('login', {'pin': '1234test'})['token']
FMT = call('me')['formats']
demo = [c for c in call('courses', t=A) if c['id'] == 'demo'][0]
cid = call('courses', dict(demo, name='Formatplatz'), A)['id']
O = call('register', dict(first='Olga', last='Org', email=f'o{random.randint(1, 10**9)}@example.org', password='geheim-123', consent=True, terms=True))['token']
hm = lambda m: (datetime.now() + timedelta(minutes=m)).strftime('%H:%M')
today = datetime.now().strftime('%Y-%m-%d')
tomorrow = (datetime.now() + timedelta(days=1)).strftime('%Y-%m-%d')
CASES = [('both', {}), ('brutto', {}), ('stableford', {}), ('aggregate', {}), ('bestball', {'teamSize': 2}), ('bestball', {'teamSize': 4}), ('fourball', {}), ('fourball', {'scoring': 'match'}),
         ('greensome', {}), ('foursomes', {}), ('scramble', {'teamSize': 2}), ('scramble', {'teamSize': 4}), ('multi', {}), ('admin', {})]
fails = []
for fmt, extra in CASES:
    multi, admin = fmt == 'multi', fmt == 'admin'
    tag = fmt + ''.join(f'-{k}{v}' for k, v in extra.items())
    f = 'both' if multi or admin else fmt
    F = FMT[f]; sc = extra.get('scoring', F['scoring'][0] if isinstance(F.get('scoring'), list) else F.get('scoring'))
    al = F.get('matchAllowance') if sc == 'match' else F.get('sizes', {}).get(str(extra.get('teamSize')), F['allowance'])
    day = dict(date=today, course=cid, format=f, scoring=sc, allowance=al, time=hm(59), gap=10, startTee=1, **{k: v for k, v in extra.items() if k != 'scoring'})
    day = {k: v for k, v in day.items() if v is not None}
    body = dict(name=f'Test {fmt} {extra}', **(dict(days=[day, dict(day, date=tomorrow, format='scramble', scoring='stableford', allowance=100, teamSize=4)]) if multi else day))
    tok = A if admin else O
    if not admin:
        body['me'] = dict(hi=20, gender='M')
    r = call('rounds', body, tok)
    if 'ERR' in r:
        fails.append((fmt, extra, 'anlegen', r)); continue
    rid = r['id']; rr = call('rounds/' + rid, t=tok); inv = rr['invite']
    sec, ids = {}, []
    for n in ('Anna', 'Ben', 'Cora', 'Dirk'):
        j = call('join/' + inv, dict(first=n, last='Test', email=f'{n}@example.org', hi=15, gender='M', consent=True, terms=True))
        sec[n] = j['secret']
        x = call(f'join/{inv}/push', dict(sub=sub(f'/{tag}/{n}'), tz='Europe/Berlin', on=True), pl=sec[n])
        if 'ERR' in x: fails.append((fmt, extra, 'push an', n, x))
    if not admin:  # Organisator spielt mit und schaltet über sein Login ein
        x = call(f'join/{inv}/push', dict(sub=sub(f'/{tag}/Olga'), tz='Europe/Berlin', on=True), t=O)
        if 'ERR' in x: fails.append((fmt, extra, 'push Organisator', x))
    sq = {p['name'].split(',')[-1].strip() if ',' in p['name'] else p['name'].split()[0]: p['id'] for p in call('rounds/' + rid, t=tok)['squad']}
    four = [sq[n] for n in ('Anna', 'Ben', 'Cora', 'Dirk')]
    if not admin:  # 4er-Flights: Organisator ersetzt Dirk, Dirk im zweiten Flight allein ist nur bei Einzel erlaubt
        four = [sq['Olga'], sq['Anna'], sq['Ben'], sq['Cora']]
    fl = [dict(players=[dict(id=i) for i in four])]
    x = call(f'rounds/{rid}/flights', {'flights': fl}, tok)
    if 'ERR' in x: fails.append((fmt, extra, 'flights', x)); continue
    GOT.clear()
    tick()
    hour = {p.rsplit('/', 1)[1]: m for p, m in GOT}
    # Start auf 16 Minuten vorziehen
    cur = call('rounds/' + rid, t=tok)['round']
    edit = dict(body); edit.pop('me', None)
    if multi:  # Tag 1 eines mehrtägigen Turniers bearbeiten
        x = call('rounds/' + rid, dict(day, name=body['name'], time=hm(16)), tok, m='PUT')
    else:
        edit['time'] = hm(16)
        x = call('rounds/' + rid, edit, tok, m='PUT')
    if 'ERR' in x: fails.append((fmt, extra, 'Zeit ändern', x))
    GOT.clear(); tick()
    soon = {p.rsplit('/', 1)[1]: m for p, m in GOT}
    GOT.clear()
    x = call(f'rounds/{rid}/start', {}, tok)
    if 'ERR' in x: fails.append((fmt, extra, 'start', x))
    time.sleep(1.5)
    started = {p.rsplit('/', 1)[1]: m for p, m in GOT}
    fcode = call('rounds/' + rid, t=tok)['round']['flights'][0]['code']
    st = call('live/' + fcode)
    call(f'live/{fcode}/scores', {'items': [dict(unit=u['id'], hole=h, strokes=5) for u in st['units'] for h in range(18)]}, tok)
    GOT.clear()
    x = call(f'live/{fcode}/card', {'do': 'save'}, pl=sec['Anna'])
    if 'ERR' in x: fails.append((fmt, extra, 'speichern', x))
    time.sleep(1.5)
    conf = {p.rsplit('/', 1)[1]: m for p, m in GOT}
    who = ['Anna', 'Ben', 'Cora', 'Dirk'] if admin else ['Olga', 'Anna', 'Ben', 'Cora']
    print(f'\n== {fmt} {extra}')
    print('  1 Std :', sorted(hour), '|', next(iter(hour.values()), {}).get('body', '-'))
    print('  15 Min:', sorted(soon), '|', next(iter(soon.values()), {}).get('title', '-'))
    print('  Start :', sorted(started))
    print('  Bestät:', sorted(conf))
    for name, got, want in (('1 Std', hour, who), ('15 Min', soon, who), ('Start', started, who), ('Bestätigen', conf, [w for w in who if w != 'Anna'])):
        if sorted(got) != sorted(want): fails.append((fmt, extra, name, sorted(got), 'erwartet', sorted(want)))
print('\nFEHLER:' if fails else '\nAlles bestanden', *fails, sep='\n')
