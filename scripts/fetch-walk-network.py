"""Downloads the streets and footpaths of the Gastein valley for walking routes.

Source: Overture Maps transportation segments (derived from OpenStreetMap, ODbL), read straight from their
public S3 bucket, so no Overpass server is needed. Writes data/walk-segments.json; commit it, then run
`npx tsx scripts/build-walk-graph.ts`.

Usage: pip install pyarrow && python3 scripts/fetch-walk-network.py [release]
"""

import json
import sys

import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as pfs
from shapely import wkb

BUCKET = "overturemaps-us-west-2"
# Sportgastein … Dorfgastein, valley floor and the slopes beside it.
BBOX = {"xmin": 13.04, "xmax": 13.17, "ymin": 47.05, "ymax": 47.255}
# Never walked: motorways and their ramps. Everything else is a street, a lane or a path.
SKIP = {"motorway", "trunk"}


def latest_release(s3: pfs.S3FileSystem) -> str:
    infos = s3.get_file_info(pfs.FileSelector(f"{BUCKET}/release/"))
    return sorted(i.base_name for i in infos if i.type == pfs.FileType.Directory)[-1]


def main() -> None:
    s3 = pfs.S3FileSystem(anonymous=True, region="us-west-2")
    release = sys.argv[1] if len(sys.argv) > 1 else latest_release(s3)
    data = ds.dataset(f"{BUCKET}/release/{release}/theme=transportation/type=segment/", filesystem=s3, format="parquet")
    keep = (
        (pc.field("bbox", "xmin") > BBOX["xmin"])
        & (pc.field("bbox", "xmax") < BBOX["xmax"])
        & (pc.field("bbox", "ymin") > BBOX["ymin"])
        & (pc.field("bbox", "ymax") < BBOX["ymax"])
        & (pc.field("subtype") == "road")
    )
    rows = data.to_table(columns=["class", "geometry", "connectors"], filter=keep).to_pylist()

    connector_ids: dict[str, int] = {}
    segments = []
    for r in rows:
        if r["class"] in SKIP:
            continue
        line = wkb.loads(r["geometry"])
        coords = [[round(lat, 6), round(lng, 6)] for lng, lat in line.coords]
        cons = [[connector_ids.setdefault(c["connector_id"], len(connector_ids)), round(c["at"], 6)] for c in r["connectors"] or []]
        segments.append([r["class"], coords, cons])

    out = {"source": f"Overture Maps {release}, transportation/segment (OpenStreetMap, ODbL)", "segments": segments}
    with open("data/walk-segments.json", "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"{len(segments)} segments, {len(connector_ids)} connectors from release {release}")


if __name__ == "__main__":
    main()
