"""Build the static (non-survey) map files the site reads.

Run once, and again only if a boundary source changes. Inputs live outside the
repo (raw/); outputs go to docs/data/geo/.

  python pipeline/prep_static.py RAW_DIR

RAW_DIR holds:
  si_tracts_2020.geojson   NYC Open Data 2020 Census Tracts (63ge-mke6), Staten Island
  si_nta_2020.geojson      NYC Open Data 2020 NTAs (9nt8-h7nd), Staten Island
  NYC_State_Assembly_Districts.geojson, NYC_State_Senate_Districts.geojson,
  NYC_City_Council_Districts.geojson, NYC_Congressional_Districts.geojson
                           NYC DCP boundaries (shoreline-clipped), services5.arcgis.com
"""
import json, sys
from pathlib import Path
import geopandas as gpd
import pandas as pd
import shapely

RAW = Path(sys.argv[1])
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "data" / "geo"
PIPE_GEO = ROOT / "pipeline" / "geo"
OUT.mkdir(parents=True, exist_ok=True); PIPE_GEO.mkdir(parents=True, exist_ok=True)
CRS = 2263  # NY Long Island ftUS, same as rebuild.py
FOCUS = {"SI0107": "MH–A–G", "SI0201": "G–A–SB–DH", "SI0202": "ND–MB"}
SIMPLIFY_FT = 15

DISTRICTS = [  # (file, id field, key, label prefix)
    ("NYC_State_Assembly_Districts", "AssemDist", "assembly", "Assembly District"),
    ("NYC_State_Senate_Districts", "StSenDist", "senate", "State Senate District"),
    ("NYC_City_Council_Districts", "CounDist", "council", "City Council District"),
    ("NYC_Congressional_Districts", "CongDist", "congress", "Congressional District"),
]


def valid(g):
    g = g.to_crs(CRS)
    g["geometry"] = shapely.make_valid(g.geometry.values)
    return g


def write(g, path, cols, simplify=True):
    g = g[cols + ["geometry"]].copy()
    if simplify:
        g["geometry"] = g.geometry.simplify(SIMPLIFY_FT, preserve_topology=True)
    g = g.to_crs(4326)
    g.to_file(path, driver="GeoJSON", COORDINATE_PRECISION=5)
    print(f"{path.name}: {len(g)} features, {path.stat().st_size/1024:.0f} KB")


# Tract geometry: the Phase 3 tract layer (exactly what rebuild.py assigned pins against),
# passed as the second argument; falls back to the NYC Open Data download.
P3 = Path(sys.argv[2]) if len(sys.argv) > 2 else None
if P3:
    tr = valid(gpd.read_file(P3)[["geoid", "tract", "nta2020", "nta_name", "geometry"]])
    tr["ct2020"] = tr["tract"].astype(str)
    tr["ntaname"] = tr["nta_name"]
else:
    tr = valid(gpd.read_file(RAW / "si_tracts_2020.geojson"))
    tr["tract"] = (tr.ct2020.astype(int) / 100).map(lambda v: f"{v:g}")
tr["focus"] = tr.nta2020.isin(FOCUS)
tr["nta_short"] = tr.nta2020.map(FOCUS).fillna("")
land = shapely.make_valid(tr.union_all())

# Unsimplified tracts for the pipeline's pin-to-tract assignment.
tr[["geoid", "tract", "nta2020", "ntaname", "geometry"]].to_crs(4326).to_file(
    PIPE_GEO / "tracts_assign.geojson", driver="GeoJSON")

# Districts, clipped to Staten Island land.
dist_frames, tract_dist = [], {g: {} for g in tr.geoid}
for fname, idf, key, prefix in DISTRICTS:
    d = valid(gpd.read_file(RAW / f"{fname}.geojson"))
    d = d[d.intersects(land)].copy()
    d["geometry"] = d.geometry.intersection(land)
    d = d[d.geometry.area > 1e5].copy()  # drop slivers under ~0.004 sq mi
    d["type"] = key
    d["district"] = d[idf].astype(int).astype(str)
    d["label"] = prefix + " " + d["district"]
    d["id"] = key + "-" + d["district"]
    dist_frames.append(d[["id", "type", "district", "label", "geometry"]])
    # tract -> district shares (by land area)
    ov = gpd.overlay(tr[["geoid", "geometry"]], d[["district", "geometry"]], how="intersection")
    ov["a"] = ov.area
    for geoid, grp in ov.groupby("geoid"):
        share = (grp.groupby("district").a.sum() / tr.loc[tr.geoid == geoid].area.iloc[0]).sort_values(ascending=False)
        tract_dist[geoid][key] = {k: round(float(v), 3) for k, v in share.items() if v >= 0.01}
    print(key, sorted(d.district.tolist(), key=int))

dists = gpd.GeoDataFrame(pd.concat(dist_frames), crs=CRS)
dists[["id", "type", "district", "label", "geometry"]].to_crs(4326).to_file(
    PIPE_GEO / "districts_assign.geojson", driver="GeoJSON")
write(dists, OUT / "districts.geojson", ["id", "type", "district", "label"])

# Majority-area district for each tract (used by the dashboard's district filter).
for key in [k for _, _, k, _ in DISTRICTS]:
    tr[key] = tr.geoid.map(lambda g: next(iter(tract_dist[g].get(key, {})), ""))
tr["split"] = tr.geoid.map(lambda g: any(sorted(v.values())[-2] >= 0.05 for v in tract_dist[g].values() if len(v) > 1))
write(tr.drop(columns=["nta_name"], errors="ignore").rename(columns={"ntaname": "nta_name"}), OUT / "tracts.geojson",
      ["geoid", "tract", "nta2020", "nta_name", "nta_short", "focus", "assembly", "senate", "council", "congress", "split"])

nta = valid(gpd.read_file(RAW / "si_nta_2020.geojson"))
nta["focus"] = nta.nta2020.isin(FOCUS)
nta["nta_short"] = nta.nta2020.map(FOCUS).fillna("")
write(nta.rename(columns={"ntaname": "nta_name"}), OUT / "ntas.geojson", ["nta2020", "nta_name", "nta_short", "focus"])

(OUT / "tract_districts.json").write_text(json.dumps(tract_dist, separators=(",", ":")))
print("split tracts:", int(tr.split.sum()), "of", len(tr))
