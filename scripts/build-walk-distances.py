#!/usr/bin/env python3
"""Walking distance from the house to every place, over the real road and path network.

Downloads the roads and paths of the Gastein valley from Overture Maps (OpenStreetMap-based,
public S3 bucket, no key needed), runs Dijkstra from the house and writes
public/data/walk-from-house.json: { "<place id>": <metres> }.

Run after scripts/build-ski-graph.ts whenever places.json changes, and commit the result:

    pip install pyarrow shapely
    python3 scripts/build-walk-distances.py

Behind a proxy, pass it on with HTTPS_PROXY (e.g. http://127.0.0.1:3128).
"""
import heapq
import json
import math
import os

import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
from shapely import wkb

RELEASE = os.environ.get('OVERTURE_RELEASE', '2026-11-18.0')
BBOX = (12.95, 47.02, 13.26, 47.27)  # lng/lat: Sportgastein … Dorfgastein and Großarl
# Not walkable (the Gasteiner Bundesstraße has no pavement for most of its length).
SKIP = {'motorway', 'trunk'}
PLACES = 'public/data/places.json'
OUT = 'public/data/walk-from-house.json'
R = 6371008.8


def dist(a, b):
    """Metres between (lng, lat) points."""
    dlat = math.radians(b[1] - a[1])
    dlng = math.radians(b[0] - a[0])
    h = math.sin(dlat / 2) ** 2 + math.cos(math.radians(a[1])) * math.cos(math.radians(b[1])) * math.sin(dlng / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def load_segments():
    proxy = os.environ.get('HTTPS_PROXY') or os.environ.get('https_proxy')
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2', proxy_options=proxy or None)
    d = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/', filesystem=s3, format='parquet')
    x0, y0, x1, y1 = BBOX
    f = (
        (pc.field('bbox', 'xmin') < x1) & (pc.field('bbox', 'xmax') > x0)
        & (pc.field('bbox', 'ymin') < y1) & (pc.field('bbox', 'ymax') > y0)
        & (pc.field('subtype') == 'road')
    )
    return d.to_table(columns=['class', 'geometry'], filter=f).to_pydict()


def main():
    seg = load_segments()
    key = lambda c: (round(c[0], 7), round(c[1], 7))
    adj = {}
    for cls, geom in zip(seg['class'], seg['geometry']):
        if cls in SKIP:
            continue
        coords = [key(c) for c in wkb.loads(geom).coords]
        for a, b in zip(coords, coords[1:]):
            d = dist(a, b)
            adj.setdefault(a, []).append((b, d))
            adj.setdefault(b, []).append((a, d))
    nodes = list(adj)
    print(f'{len(seg["class"])} segments, {len(nodes)} points')

    places = json.load(open(PLACES))
    house = next(p for p in places if p['kind'] == 'house')
    hpos = (house['lng'], house['lat'])
    start = min(nodes, key=lambda n: dist(n, hpos))

    best = {start: dist(start, hpos)}
    queue = [(best[start], start)]
    while queue:
        d, n = heapq.heappop(queue)
        if d > best[n]:
            continue
        for m, w in adj[n]:
            if d + w < best.get(m, math.inf):
                best[m] = d + w
                heapq.heappush(queue, (d + w, m))

    reached = list(best)
    out = {}
    for p in places:
        if p['kind'] == 'house':
            continue
        pos = (p['lng'], p['lat'])
        # The way in from the street is not always mapped: walk straight to the nearest reachable point.
        n = min(reached, key=lambda r: dist(r, pos))
        out[p['id']] = round(best[n] + dist(n, pos))
    json.dump(out, open(OUT, 'w'), indent=1, sort_keys=True)
    print(f'{len(out)} places → {OUT}')


if __name__ == '__main__':
    main()
