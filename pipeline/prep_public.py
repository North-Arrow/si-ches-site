"""Freeze the public-data and findings snapshot files the site reads.

  python pipeline/prep_public.py PHASE3_OUTPUTS_DIR [PLACES_CSV]

Reads (from Phase 3 Analysis/Phase 3 outputs/):
  SI_CHES_Phase3_tracts_ACS2024_20261114.csv      tract layer: public indicators + Nov 8 classification
  SI_CHES_neighborhood_comparison_20261124.csv     Appendix H (neighborhoods side by side)
  PLACES_CSV (optional) scripts/rev_20261124/places2025_si_tracts.csv   CDC PLACES 2025 tract estimates
Writes:
  docs/data/public/tracts.json          public indicators by tract (frozen, dated)
  docs/data/findings/tracts.json        tiers and visibility-gap classes ("findings as of")
  docs/data/findings/neighborhoods.json Appendix H rows
  pipeline/reference/published_tracts.csv  the validation gate's reference counts
These files change only on the one manual findings refresh after collection closes.
"""
import json, sys
from pathlib import Path
import numpy as np
import pandas as pd

SRC = Path(sys.argv[1])
PLACES = Path(sys.argv[2]) if len(sys.argv) > 2 else None
ROOT = Path(__file__).resolve().parents[1]
FINDINGS_AS_OF = "2026-11-24"

tr = pd.read_csv(SRC / "SI_CHES_Phase3_tracts_ACS2024_20261114.csv", dtype={"geoid": str})
tr = tr.replace(-999.0, np.nan)

PUBLIC = [  # field, label, unit, source
    ("hvi_2023_nta", "Heat Vulnerability Index (1–5, NTA score)", "score", "NYC DOHMH HVI 2023"),
    ("fvi_surge_present", "Flood Vulnerability Index, storm surge today (1–5)", "score", "NYC Mayor's Office of Climate & Environmental Justice FVI"),
    ("pct_fema_sfha", "Share of tract in the FEMA 100-year flood zone", "pct", "FEMA National Flood Hazard Layer"),
    ("pct_stormwater_mod", "Share of tract in the city's moderate stormwater flood map", "pct", "NYC DEP Stormwater Flood Map (moderate, current)"),
    ("pct_floodplain_2030s", "Share of tract in the 2030s 100-year floodplain", "pct", "NYC Future Floodplain (2030s)"),
    ("c311_per_1k_pop", "311 flooding complaints per 1,000 residents (2023–26)", "rate", "NYC 311 Service Requests"),
    ("svi_overall", "CDC Social Vulnerability Index (0–1)", "index", "CDC/ATSDR SVI"),
    ("lead_energy_burden", "Average share of income spent on home energy", "pct", "DOE LEAD 2022"),
    ("cooling_ctr_mi", "Distance to the nearest cooling center (miles)", "mi", "NYC Emergency Management cooling centers"),
    ("acs_mhi", "Median household income", "usd", "ACS 2020–2024 5-year"),
    ("acs_pct_pov200", "Below 200% of the poverty line", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_nhblack", "Black, not Hispanic", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_hisp", "Hispanic or Latino", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_nhasian", "Asian, not Hispanic", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_nhwhite", "White, not Hispanic", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_renter", "Renter-occupied homes", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_65plus", "Aged 65 or older", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_lephh", "Living in limited-English households", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_disab", "With a disability", "pct", "ACS 2020–2024 5-year"),
    ("acs_pct_unins", "Without health insurance", "pct", "ACS 2020–2024 5-year"),
    ("acs_pop", "Population", "count", "ACS 2020–2024 5-year"),
]
pub = {r.geoid: {f: (None if pd.isna(r[f]) else round(float(r[f]), {"svi_overall": 4, "cooling_ctr_mi": 2}.get(f, 1)))
                 for f, *_ in PUBLIC} for _, r in tr.iterrows()}
for g, r in zip(tr.geoid, tr.itertuples()):
    pub[g]["nys_dac"] = r.nys_dac == "Yes"
fields = [{"id": f, "label": l, "unit": u, "source": s} for f, l, u, s in PUBLIC]
fields.append({"id": "nys_dac", "label": "NYS Disadvantaged Community", "unit": "yesno", "source": "NYS Climate Justice Working Group (2023)"})

if PLACES and PLACES.exists():
    pl = pd.read_csv(PLACES, dtype=str)
    gcol = next(c for c in pl.columns if c.lower() in ("locationname", "tractfips", "geoid", "locationid"))
    pl[gcol] = pl[gcol].str.zfill(11)
    for meas, lab in [("CASTHMA", "Adults with current asthma (CDC estimate)"), ("CHD", "Adults with coronary heart disease (CDC estimate)"),
                      ("CANCER", "Adults with cancer, other than skin cancer (CDC estimate)"), ("DIABETES", "Adults with diagnosed diabetes (CDC estimate)")]:
        if "measureid" in pl.columns:  # long format
            s = pl[(pl.measureid == meas) & (pl.get("datavaluetypeid", "CrdPrv") == "CrdPrv")].set_index(gcol).data_value.astype(float)
        else:  # wide format
            col = next((c for c in pl.columns if c.upper().startswith(meas)), None)
            if col is None:
                continue
            s = pl.set_index(gcol)[col].astype(float)
        fid = "places_" + meas.lower()
        for g in pub:
            pub[g][fid] = None if g not in s.index or pd.isna(s[g]) else round(float(s[g]), 1)
        fields.append({"id": fid, "label": lab, "unit": "pct", "source": "CDC PLACES 2025 release (2023 BRFSS), crude prevalence"})

out = ROOT / "docs" / "data"
(out / "public").mkdir(parents=True, exist_ok=True); (out / "findings").mkdir(parents=True, exist_ok=True)
(out / "public" / "tracts.json").write_text(json.dumps({"pulled": "2026-11-14 (ACS); 2026-11-03 (flood, heat and designation layers)",
                                                       "fields": fields, "tracts": pub}, separators=(",", ":"), ensure_ascii=False))

FIND = ["n_resp", "flood_tier", "heat_tier", "flood_recognized", "flood_recog_basis", "heat_recognized",
        "flood_gap_class", "heat_gap_class", "flood_label", "heat_label"]
for m in ["flood_yearly", "heat_4plus_days"]:
    FIND += [f"{m}_k", f"{m}_n", f"{m}_pct"]
foc = tr[tr.focus_area == "Yes"]
find = {r.geoid: {f: (None if pd.isna(getattr(r, f)) else (int(getattr(r, f)) if f.endswith(("_k", "_n")) or f == "n_resp" else getattr(r, f)))
                  for f in FIND} for r in foc.itertuples()}
(out / "findings" / "tracts.json").write_text(json.dumps({"as_of": FINDINGS_AS_OF, "tracts": find}, separators=(",", ":"), ensure_ascii=False))

cmp_ = pd.read_csv(SRC / "SI_CHES_neighborhood_comparison_20261124.csv")
rows = [{k: (None if pd.isna(v) else v) for k, v in r.items()} for r in cmp_.to_dict("records")]
# Neighborhood results (Findings Report v2, Section 5 tables)
classes = {
    "SI0107": {"flood": "Visibility gap", "flood_note": "4 of 71 yearly flooders (6%) live in a recognized flood area",
               "heat": "Visibility gap", "heat_note": "Heat Vulnerability Index 2 of 5"},
    "SI0201": {"flood": "Burdened, recognized", "flood_note": "24 of 44 yearly flooders (55%) live in a recognized flood area",
               "heat": "Watch", "heat_note": "Heat Vulnerability Index 2 of 5"},
    "SI0202": {"flood": "Very burdened, recognized", "flood_note": "26 of 32 yearly flooders (81%) live in a recognized flood area",
               "heat": "Visibility gap", "heat_note": "Heat Vulnerability Index 2 of 5"},
}
(out / "findings" / "neighborhoods.json").write_text(json.dumps({"as_of": FINDINGS_AS_OF, "classes": classes, "rows": rows}, separators=(",", ":"), ensure_ascii=False))

ref = ROOT / "pipeline" / "reference"; ref.mkdir(exist_ok=True)
cols = ["geoid", "focus_area", "n_resp"] + [f"{m}_{s}" for m in ["flood_yearly", "flood_multi_yr", "flood_3yr", "heat_4plus_days",
                                                                 "hot_home", "partial_no_ac", "low_shade"] for s in ("k", "n")]
tr[cols].to_csv(ref / "published_tracts.csv", index=False)
print(f"public: {len(pub)} tracts, {len(fields)} fields | findings: {len(find)} focus tracts | appendix H rows: {len(rows)}")
