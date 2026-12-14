"""Füllt ein Turnier auf einem LOKALEN Testserver mit zufälligen Scores: alle Löcher, alle Spieltage.

Nur für Testserver gedacht. Das Skript verweigert jede Adresse außerhalb von 127.0.0.1 / localhost.

Aufruf (Testserver laufen lassen, z. B. mit php -S 127.0.0.1:8012 -t web, FOREMAT_DATA auf eine Testdatenbank):
    python tests/simulate_round.py --root <TURNIER-ID> [--base http://127.0.0.1:8012] [--pin 1234test]

Für jeden Spieltag des Turniers:
  - wird der Tag gestartet, falls er noch im Entwurf ist,
  - bekommt jeder Spieler in jedem Flight Schläge für alle gespielten Löcher (Par plus eine zufällige Abweichung),
  - wird der Tag beendet (mit --no-finish nicht).
Die Schläge sind zufällig, aber mit --seed reproduzierbar.
"""
import argparse
import json
import random
import sys
import urllib.error
import urllib.parse
import urllib.request

# Abweichung vom Par je Loch und ihre Gewichte: meist Par oder Bogey, selten Doppelbogey oder mehr
DEVIATIONS = [(-1, 15), (0, 40), (1, 30), (2, 10), (3, 5)]


def call(base, token, path, body=None, method=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(f"{base}/api.php?p={urllib.parse.quote(path, safe='/')}", data=data, method=method or ('GET' if body is None else 'POST'))
    req.add_header('Content-Type', 'application/json')
    if token:
        req.add_header('X-Token', token)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise SystemExit(f"Fehler {e.code} bei {path}: {e.read()[:300].decode('utf8', 'replace')}")


def strokes_for(par, rng):
    deviation = rng.choices([d for d, _ in DEVIATIONS], weights=[w for _, w in DEVIATIONS])[0]
    return max(1, par + deviation)


def fill_flight(base, token, code, rng):
    live = call(base, token, f'live/{code}')
    par = {i: h['par'] for i, h in enumerate(live['course']['holes'])}  # Löcher sind ab 0 nummeriert
    played = live.get('played') or list(par.keys())
    items = []
    for u in live['units']:
        for hole in played:
            items.append({'unit': u['id'], 'hole': hole, 'strokes': strokes_for(par[hole], rng)})
    # höchstens 200 Einträge je Anfrage
    for i in range(0, len(items), 200):
        call(base, token, f'live/{code}/scores', {'items': items[i:i + 200]})
    return len(live['units']), len(items)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--root', required=True, help='ID des Turniers (die Turnier-ID aus der Adresse)')
    ap.add_argument('--base', default='http://127.0.0.1:8012')
    ap.add_argument('--pin', default='1234test')
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--no-finish', action='store_true', help='Spieltage nicht beenden')
    args = ap.parse_args()

    host = urllib.parse.urlparse(args.base).hostname
    if host not in ('127.0.0.1', 'localhost'):
        sys.exit('Abbruch: Das Skript läuft nur gegen einen lokalen Testserver (127.0.0.1 oder localhost).')

    token = call(args.base, None, 'login', {'pin': args.pin})['token']
    rng = random.Random(args.seed)
    root = call(args.base, token, f'rounds/{args.root}')
    days = root['days']
    print(f"Turnier {root['round']['name']}: {len(days)} Spieltag(e)")

    for n, day in enumerate(days, start=1):
        detail = call(args.base, token, f"rounds/{day['id']}")
        if detail['state'] == 'draft':
            call(args.base, token, f"rounds/{day['id']}/start", {})
        flights = detail['round']['flights']
        total_units = total_items = 0
        for f in flights:
            units, items = fill_flight(args.base, token, f['code'], rng)
            total_units += units
            total_items += items
        if not args.no_finish:
            call(args.base, token, f"rounds/{day['id']}/finish", {})
        print(f"Tag {n}: {len(flights)} Flight(s), {total_units} Spieler, {total_items} Scores eingetragen"
              f"{'' if args.no_finish else ', beendet'}")


if __name__ == '__main__':
    main()
