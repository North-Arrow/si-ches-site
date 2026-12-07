"""One-off: write pipeline/assignment_overrides.csv from the Findings Report export.

Two tract pairs share a boundary where several pins sit within 15 ft of the line. rebuild.py
(scripts/rev_20261114) resolved them by finding the split of those pins that reproduces the
published counts. This repeats that search once and freezes the answer as ObjectID -> tract,
so the nightly job never has to search again. New pins are assigned by the plain rules.

  python pipeline/derive_overrides.py "si_climate_health_equity_survey_0 6.csv"
"""
import itertools, sys
from pathlib import Path
import pandas as pd
import geopandas as gpd
sys.path.insert(0, str(Path(__file__).resolve().parent))
import run

HERE = Path(__file__).resolve().parent
ov = HERE / "assignment_overrides.csv"
if ov.exists():
    ov.unlink()
qs = run.catalog()
df = run.load_csv(sys.argv[1], qs)
df = df[~df.objectid.isin(run.EXCLUDE_OIDS)].reset_index(drop=True)
df = run.assign(df)
M = run.measures(df)
ref = pd.read_csv(HERE / "reference" / "published_tracts.csv", dtype={"geoid": str}).set_index("geoid")
COLS = ["flood_yearly", "flood_multi_yr", "flood_3yr", "heat_4plus_days", "hot_home", "partial_no_ac", "low_shade"]
sig = lambda idx: tuple(int(M.loc[idx, c].sum()) for c in COLS) + (len(idx),)
target = lambda g: tuple(int(ref.loc[g, c + "_k"]) for c in COLS) + (int(ref.loc[g, "n_resp"]),)

tr = gpd.read_file(HERE / "geo" / "tracts_assign.geojson").to_crs(run.CRS).set_index("geoid")
pts = gpd.GeoSeries(gpd.points_from_xy(df.x, df.y), crs=4326).to_crs(run.CRS)
rows = []
for a, b in [("36085006400", "36085007002"), ("36085031901", "36085032300")]:
    line = tr.loc[a, "geometry"].boundary.intersection(tr.loc[b, "geometry"].boundary)
    cand = df.index[df.geoid.isin([a, b]) & (pts.distance(line) < 15)].tolist()
    base_a = [i for i in df.index[df.geoid == a] if i not in cand]
    base_b = [i for i in df.index[df.geoid == b] if i not in cand]
    sols = [S for r in range(len(cand) + 1) for S in itertools.combinations(cand, r)
            if sig(base_a + list(S)) == target(a) and sig(base_b + [c for c in cand if c not in S]) == target(b)]
    print(a, b, "candidates", len(cand), "solutions", len(sols))
    for c in cand:
        rows.append({"objectid": int(df.at[c, "objectid"]), "geoid": a if c in sols[0] else b})
pd.DataFrame(rows).to_csv(ov, index=False)
print(f"wrote {ov.name}: {len(rows)} pins")
