"""SI CHES live survey pipeline: Survey123 -> aggregated, suppressed JSON for the public site.

Nothing at respondent level leaves this script. It prints totals only (GitHub Actions
logs on a public repo are public), and writes only docs/data/survey/live.json.

Usage
  python pipeline/run.py --source arcgis            # nightly job (needs SURVEY_LAYER_URL and AGOL_API_KEY,
                                                    #   or AGOL_USER + AGOL_PASS)
  python pipeline/run.py --source csv --csv FILE    # from a Survey123 CSV export
  add --check-only to run the validation gate without writing; --force to skip the differencing guard
  (use --force only for the one manual refresh after collection closes).

Rules (agreed for the Findings Report, Nov 2026)
  * Tract assignment as in scripts/rev_20261114/rebuild.py: pins more than 200 ft off land are unusable;
    spatial join to 2020 tracts (EPSG:2263); a pin within 10 ft of a tract edge that landed outside the
    focus area moves into the nearest focus tract within 10 ft; pipeline/assignment_overrides.csv holds the
    boundary pins rebuild.py resolved by matching published counts.
  * Small samples: fewer than 30 answers -> marked with a dagger; fewer than 10 -> counts only, no percent.
  * Tract results only for the 23 focus tracts, and only for questions asked of everyone (no long-interview
    questions below neighborhood level).
  * Differencing guard: an area's published numbers change only when its respondent count has moved by at
    least DIFF_MIN since the last publish, so two nightly versions can't be compared to recover one person.
"""
import argparse, datetime as dt, json, os, sys
from pathlib import Path
import numpy as np
import pandas as pd
import geopandas as gpd
import shapely

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = ROOT / "docs" / "data" / "survey" / "live.json"
CRS = 2263
FOCUS = {"SI0107": "Mariner's Harbor–Arlington–Graniteville", "SI0201": "Grasmere–Arrochar–South Beach–Dongan Hills",
         "SI0202": "New Dorp–Midland Beach"}
FOCUS_SHORT = {"SI0107": "MH–A–G", "SI0201": "G–A–SB–DH", "SI0202": "ND–MB"}
EXCLUDE_OIDS = {205}          # duplicate record dropped for the Findings Report
DAGGER, COUNTS_ONLY, DIFF_MIN = 30, 10, 5
DISTRICT_TYPES = ["assembly", "senate", "council", "congress"]

# Key measures (definitions from rebuild.py meas(); heat_8plus_days from the Phase 3 tract layer)
MEASURES = {
    "flood_yearly": "Flooding at least once a year",
    "flood_multi_yr": "Flooding several times a year",
    "flood_3yr": "Street, home or yard flooded in the past 3 years",
    "heat_4plus_days": "4 or more days of unsafe heat last summer",
    "heat_8plus_days": "8 or more days of unsafe heat last summer",
    "hot_home": "Home often or sometimes dangerously hot in heat waves",
    "partial_no_ac": "Air conditioning in some rooms or none",
    "low_shade": "Very little or no shade on the block",
}


# ---------------------------------------------------------------- load
def catalog():
    return json.loads((HERE / "questions.json").read_text())["questions"]


def load_arcgis():
    import requests
    url = os.environ["SURVEY_LAYER_URL"].rstrip("/")
    # Preferred: an ArcGIS Online API key (developer credentials) whose only item access is the
    # site's view layer. Fallback: a named user's login.
    tok = os.environ.get("AGOL_API_KEY", "").strip()
    if not tok:
        r = requests.post("https://www.arcgis.com/sharing/rest/generateToken", data={
            "username": os.environ["AGOL_USER"], "password": os.environ["AGOL_PASS"],
            "referer": "https://www.arcgis.com", "expiration": 30, "f": "json"}, timeout=60).json()
        if "token" not in r:
            sys.exit("ArcGIS sign-in failed (check the AGOL_USER / AGOL_PASS secrets)")
        tok = r["token"]
    meta = requests.get(url, params={"f": "json", "token": tok}, timeout=60).json()
    if "error" in meta:
        sys.exit(f"ArcGIS layer not readable: {meta['error'].get('message')} (expired or wrong API key?)")
    oid = meta.get("objectIdField") or next(
        (f["name"] for f in meta.get("fields", []) if f.get("type") == "esriFieldTypeOID"), "objectid")
    cnt = requests.get(url + "/query", params={"where": "1=1", "returnCountOnly": "true", "f": "json", "token": tok},
                       timeout=60).json()
    print(f"layer: {meta.get('name')} | type: {meta.get('type')} | geometry: {meta.get('geometryType')} | "
          f"{len(meta.get('fields', []))} fields | records: {cnt.get('count', cnt.get('error'))}")
    page = int(meta.get("maxRecordCount", 1000))
    rows, off = [], 0
    while True:
        r = requests.get(url + "/query", params={
            "where": "1=1", "outFields": "*", "returnGeometry": "true", "outSR": 4326,
            "orderByFields": oid, "resultOffset": off, "resultRecordCount": page,
            "f": "json", "token": tok}, timeout=120).json()
        if "error" in r:
            sys.exit(f"ArcGIS query failed: {r['error'].get('message')} {r['error'].get('details', '')}")
        feats = r.get("features", [])
        for f in feats:
            a = {k.lower(): v for k, v in f["attributes"].items()}
            g = f.get("geometry") or {}
            a["x"], a["y"] = g.get("x"), g.get("y")
            rows.append(a)
        off += len(feats)
        if not feats or not r.get("exceededTransferLimit"):
            break
    if not rows:
        sys.exit("The layer returned no records. Check that the URL ends in /0, that it is the survey layer "
                 "(not a table), and that the view has no filter (view item > Settings > view definition).")
    df = pd.DataFrame(rows).rename(columns={oid.lower(): "objectid"})
    needed = ["interview_type"] + [q["id"] for q in catalog()]
    missing = [c for c in needed if c not in df.columns]
    if missing:
        print(f"  warning: {len(missing)} expected fields are not in the view: {', '.join(missing)}")
        for c in missing:
            df[c] = np.nan
    if df.x.isna().all():
        print("  warning: no point locations came back; check the view includes the layer's geometry")
    return df


def load_csv(path, qs):
    """Survey123 CSV export: headers are question labels. Map them to field names by label prefix
    (the same approach rebuild.py uses)."""
    raw = pd.read_csv(path, low_memory=False)
    out = pd.DataFrame({"objectid": raw["ObjectID"], "x": raw["x"], "y": raw["y"]})
    labels = [("interview_type", "Interview type")] + [(q["id"], q["label"]) for q in qs]
    for fid, lab in labels:
        hit = [c for c in raw.columns if isinstance(c, str) and c.strip().startswith(lab[:40])]
        out[fid] = raw[hit[0]] if hit else np.nan
        if not hit:
            print(f"  warning: no CSV column for {fid}")
    return out


# ---------------------------------------------------------------- assign
def assign(df):
    tr = gpd.read_file(HERE / "geo" / "tracts_assign.geojson").to_crs(CRS)
    tr["geometry"] = shapely.make_valid(tr.geometry.values)
    land = shapely.make_valid(tr.union_all())
    pts = gpd.GeoDataFrame(df, geometry=gpd.points_from_xy(df.x, df.y), crs=4326).to_crs(CRS)
    pts["coord_ok"] = pts.geometry.within(land.buffer(200))
    j = gpd.sjoin(pts, tr[["geoid", "geometry"]], how="left", predicate="intersects")
    pts["geoid"] = j[~j.index.duplicated()]["geoid"]
    pts.loc[~pts.coord_ok, "geoid"] = np.nan
    bnd = tr.boundary.union_all()
    on_edge = pts.geometry.distance(bnd) < 10
    ft = tr[tr.nta2020.isin(FOCUS)]
    for i in pts.index[on_edge & pts.coord_ok & ~pts.geoid.isin(set(ft.geoid))]:
        dd = ft.distance(pts.at[i, "geometry"])
        if dd.min() < 10:
            pts.at[i, "geoid"] = ft.loc[dd.idxmin(), "geoid"]
    # Boundary-pin overrides are record-level, so they stay out of the public repo: a local file
    # (git-ignored) or the ASSIGNMENT_OVERRIDES secret, as "objectid:geoid,objectid:geoid,...".
    ov, env = HERE / "assignment_overrides.csv", os.environ.get("ASSIGNMENT_OVERRIDES", "").strip()
    o = None
    if ov.exists():
        o = pd.read_csv(ov, dtype={"geoid": str}).set_index("objectid").geoid
    elif env:
        o = pd.Series({int(a): b for a, b in (x.split(":") for x in env.split(","))})
    if o is not None:
        hit = pts.objectid.isin(o.index)
        pts.loc[hit, "geoid"] = pts.loc[hit, "objectid"].map(o)
    pts["nta2020"] = pts.geoid.map(tr.set_index("geoid").nta2020)
    pts["focus"] = pts.nta2020.isin(FOCUS)
    ds = gpd.read_file(HERE / "geo" / "districts_assign.geojson").to_crs(CRS)
    for t in DISTRICT_TYPES:
        d = ds[ds["type"] == t]
        jj = gpd.sjoin(pts[pts.coord_ok][["geometry"]], d[["district", "geometry"]], how="left", predicate="intersects")
        pts[t] = jj[~jj.index.duplicated()]["district"]
    return pd.DataFrame(pts.drop(columns="geometry"))


# ---------------------------------------------------------------- measures
def measures(df):
    f1, f2 = df.f1_flood_exposure, df.f2_flood_frequency
    f2 = f2.where(f1 == "yes", "none").where(f1.notna())
    h1, h2, ac, sh = df.h1_indoor_heat, df.h2_heat_days, df.h3_ac_access, df.c5_tree_shade
    m = pd.DataFrame({
        "flood_yearly": f2.isin(["multiple_per_year", "once_twice_year"]).where(f2.notna()),
        "flood_multi_yr": (f2 == "multiple_per_year").where(f2.notna()),
        "flood_3yr": (f1 == "yes").where(f1.notna()),
        "heat_4plus_days": h2.isin(["days_4_7", "days_8_14", "days_15_plus"]).where(h2.notna()),
        "heat_8plus_days": h2.isin(["days_8_14", "days_15_plus"]).where(h2.notna()),
        "hot_home": h1.isin(["often", "sometimes"]).where(h1.notna()),
        "partial_no_ac": ac.isin(["some_rooms", "no_ac"]).where(ac.notna()),
        "low_shade": sh.isin(["very_little", "none"]).where(sh.notna()),
    }, index=df.index)
    return m.astype(float)


# ---------------------------------------------------------------- areas
def areas(df, district_labels, districts=True):
    A = {"si": ("Staten Island (all respondents)", "island", pd.Series(True, index=df.index)),
         "focus": ("Study area (3 neighborhoods)", "focus", df.focus)}
    for code, name in FOCUS.items():
        A[f"nta-{code}"] = (name, "nta", df.nta2020 == code)
    A["elsewhere"] = ("Elsewhere on Staten Island", "elsewhere", df.geoid.notna() & ~df.focus)
    tracts = gpd.read_file(HERE / "geo" / "tracts_assign.geojson")
    for _, t in tracts[tracts.nta2020.isin(FOCUS)].sort_values("geoid").iterrows():
        A[f"tract-{t.geoid}"] = (f"Tract {t.tract} ({FOCUS_SHORT[t.nta2020]})", "tract", df.geoid == t.geoid)
    for t in DISTRICT_TYPES if districts else []:
        for d in sorted(df[t].dropna().unique(), key=int):
            A[f"{t}-{d}"] = (district_labels[f"{t}-{d}"], t, df[t] == d)
    return A


def cell(k, n):
    """Suppression for one area x question (k = list of option counts)."""
    if n == 0:
        return None
    c = {"n": int(n), "k": [int(v) for v in k]}
    if n < COUNTS_ONLY:
        c["flag"] = "counts_only"
    else:
        c["pct"] = [round(100 * v / n, 1) for v in k]
        if n < DAGGER:
            c["flag"] = "dagger"
    return c


def aggregate(df, qs, A):
    M = measures(df)
    out = {}
    for aid, (label, typ, mask) in A.items():
        sub = df[mask.fillna(False)]
        blk = {"label": label, "type": typ, "n_resp": int(len(sub)),
               "n_long": int((sub.interview_type == "long").sum()), "q": {}, "m": {}}
        for q in qs:
            # Below neighborhood level, publish only questions asked of everyone: long-interview
            # questions (health, income, housing) would leave single-digit counts in a tract.
            if typ == "tract" and q["form"] == "long":
                continue
            col = sub[q["id"]]
            ans = col.notna() & (col.astype(str).str.strip() != "")
            if q["multi"]:
                sel = col[ans].astype(str).str.split(",").apply(lambda v: {s.strip() for s in v})
                k = [int(sel.apply(lambda s, o=o["id"]: o in s).sum()) for o in q["options"]]
            else:
                vc = col[ans].astype(str).value_counts()
                k = [int(vc.get(o["id"], 0)) for o in q["options"]]
            c = cell(k, int(ans.sum()))
            if c:
                blk["q"][q["id"]] = c
        mm = M.loc[sub.index]
        for mid in MEASURES:
            v = mm[mid].dropna()
            c = cell([int(v.sum())], len(v))
            if c:
                blk["m"][mid] = c
        out[aid] = blk
    return out


# ---------------------------------------------------------------- validation gate
def validate(df):
    """Records up to the Findings Report cutoff must reproduce the published tract counts."""
    ref_dir = HERE / "reference"
    meta_p, ref_p = ref_dir / "reference_meta.json", ref_dir / "published_tracts.csv"
    if not ref_p.exists():
        print("  validation: no reference file yet -> skipped (add pipeline/reference/published_tracts.csv)")
        return True
    meta = json.loads(meta_p.read_text())
    old = df[df.objectid <= meta["cutoff_objectid"]]
    ref = pd.read_csv(ref_p, dtype={"geoid": str}).set_index("geoid")
    M = measures(old)
    bad = []
    if len(old) != meta["n_records"]:
        bad.append(f"record count {len(old)} != published {meta['n_records']}")
    got_n = old.groupby("geoid").size()
    for g, r in ref.iterrows():
        if int(got_n.get(g, 0)) != int(r.n_resp):
            bad.append(f"tract {g}: n_resp {int(got_n.get(g, 0))} != {int(r.n_resp)}")
        if r.focus_area == "Yes":
            mm = M[old.geoid == g]
            for mid in ["flood_yearly", "flood_multi_yr", "flood_3yr", "heat_4plus_days", "hot_home", "partial_no_ac", "low_shade"]:
                v = mm[mid].dropna()
                if (int(v.sum()), len(v)) != (int(r[f"{mid}_k"]), int(r[f"{mid}_n"])):
                    bad.append(f"tract {g} {mid}: {int(v.sum())}/{len(v)} != {int(r[f'{mid}_k'])}/{int(r[f'{mid}_n'])}")
    # Appendix I: every closed question x option x neighborhood
    api = ref_dir / "published_appendix_i.csv"
    if api.exists():
        R = pd.read_csv(api)
        qs = {q["id"]: q for q in catalog()}
        amap = {"All": "si", "MH–A–G": "nta-SI0107", "G–A–SB–DH": "nta-SI0201", "ND–MB": "nta-SI0202", "Elsewhere": "elsewhere"}
        A = {k: v for k, v in areas(old, {}, districts=False).items() if k in amap.values()}
        L = aggregate(old, list(qs.values()), A)
        for r in R.itertuples():
            c = L[amap[r.area]]["q"].get(r.name, {"n": 0, "k": [0] * len(qs[r.name]["options"])})
            i = [o["id"] for o in qs[r.name]["options"]].index(r.option)
            if (c["n"], c["k"][i]) != (r.n_answered, r.count):
                bad.append(f"Appendix I {r.name}/{r.option}/{r.area}: {c['k'][i]}/{c['n']} != {r.count}/{r.n_answered}")
    if bad:
        print(f"  validation FAILED ({len(bad)} differences); first ones:")
        for b in bad[:10]:
            print("   ", b)
        return False
    print(f"  validation passed: {len(old)} records reproduce every published tract count and Appendix I cell")
    return True


# ---------------------------------------------------------------- differencing guard
def guard(new, force):
    if force or not OUT.exists():
        return new, 0
    old = json.loads(OUT.read_text()).get("areas", {})
    held = 0
    for aid, blk in new.items():
        prev = old.get(aid)
        if prev and abs(blk["n_resp"] - prev["n_resp"]) < DIFF_MIN:
            new[aid] = prev
            held += 1
    return new, held


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", choices=["arcgis", "csv"], required=True)
    ap.add_argument("--csv")
    ap.add_argument("--check-only", action="store_true")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--as-of", help="date the data stands at (default today); use the export date for a CSV")
    a = ap.parse_args()

    closes = os.environ.get("COLLECTION_CLOSES")
    if closes and not a.force and dt.date.today() > dt.date.fromisoformat(closes):
        print(f"Collection closed {closes}; nightly updates are off. Use --force for the final refresh.")
        return
    qs = catalog()
    df = load_arcgis() if a.source == "arcgis" else load_csv(a.csv, qs)
    df = df[~df.objectid.isin(EXCLUDE_OIDS)].reset_index(drop=True)
    df = assign(df)
    print(f"records {len(df)} | usable pins {int(df.coord_ok.sum())} | study area {int(df.focus.sum())} "
          f"| long interviews {int((df.interview_type == 'long').sum())}")
    ok = validate(df)
    if a.check_only:
        sys.exit(0 if ok else 2)
    if not ok:
        sys.exit("Not publishing: the published counts no longer reproduce. Check for edited or deleted records in AGOL.")

    dlab = {f["properties"]["id"]: f["properties"]["label"]
            for f in json.loads((HERE / "geo" / "districts_assign.geojson").read_text())["features"]}
    res = aggregate(df, qs, areas(df, dlab))
    today = a.as_of or dt.date.today().isoformat()
    for blk in res.values():
        blk["as_of"] = today
    res, held = guard(res, a.force)
    payload = {
        "meta": {"generated": today, "source": "Community Climate Corps survey (Survey123), updated nightly" if a.source == "arcgis"
                 else f"Community Climate Corps survey (Survey123 export, {today})",
                 "n_records": int(len(df)), "n_pinned": int(df.coord_ok.sum()), "n_long": int((df.interview_type == "long").sum()),
                 "rules": {"dagger_below": DAGGER, "counts_only_below": COUNTS_ONLY, "refresh_after_new": DIFF_MIN},
                 "measures": MEASURES},
        "areas": res,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    (OUT.parent / "questions.json").write_text((HERE / "questions.json").read_text())
    OUT.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False))
    print(f"wrote {OUT.relative_to(ROOT)}: {len(res)} areas ({held} held back by the differencing guard)")


if __name__ == "__main__":
    main()
