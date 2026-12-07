"""Write pipeline/questions.json (the 36 closed questions, with option labels) from the XLSForm.

  python pipeline/build_catalog.py path/to/SI_Climate_Health_Equity_Survey123_XLSForm.xlsx

Run again whenever the live Survey123 form changes (new options, a Chinese-language
version, a question moved between short and long form). The site's labels come from
this file, so plain-language edits to question wording can also be made here.
"""
import json, re, sys
from pathlib import Path
import pandas as pd

X = sys.argv[1]
OUT = Path(__file__).resolve().parent / "questions.json"
SECTIONS = {"l": "Location and context", "f": "Flooding", "h": "Heat", "c": "Cooling resources and green space",
            "e": "Housing and energy", "b": "Flood risk and housing mobility", "p": "Health", "d": "About the respondent"}
# Decided with Rob, Sep 29 2026: income and language are asked on the short form too
# (the July XLSForm tags them long-form only). Long-form-only questions otherwise follow `relevant`.
BOTH_FORMS = {"d3_income", "d4_language"}

# Who each question was asked of (wording from Appendix I, scripts/rev_20261124/build_tables.py)
ASKED = {"f2_flood_frequency": "Everyone whose street, home or yard flooded in the past 3 years",
         "f3_flood_type": "Everyone whose street, home or yard flooded in the past 3 years",
         "f4_flood_damage": "Long interview, if flooded in the past 3 years",
         "h4_ac_barriers": "Long interview, if AC in some rooms or none",
         "c3_cooling_center_use": "Long interview, if aware of a cooling center",
         "c7_park_barriers": "Long interview, if a park is nearby but not used, or used only occasionally",
         "e3_nycha_cooling": "Long interview, NYCHA residents",
         "e4_cool_roof_aware": "Long interview, homeowners", "e5_solar_aware": "Long interview, homeowners",
         "b3_flood_insurance": "Long interview, homeowners",
         "b4_no_insurance_reasons": "Long interview, homeowners without flood insurance or not sure",
         "d3_income": "Long interview, and short surveys from October 2 on",
         "d4_language": "Long interview, and short surveys from October 2 on"}
s = pd.read_excel(X, "survey"); c = pd.read_excel(X, "choices")
qs = []
for _, r in s.iterrows():
    t = str(r["type"])
    m = re.match(r"(select_one|select_multiple)\s+(\S+)", t)
    if not m or r["name"] == "interview_type":
        continue
    kind, lst = m.groups()
    rel = "" if pd.isna(r.get("relevant")) else str(r["relevant"])
    opts = c[c.list_name == lst]
    qs.append({
        "id": r["name"],
        "code": None if pd.isna(r.get("source_code")) else str(r["source_code"]),
        "section": SECTIONS[r["name"][0]],
        "label": str(r["label"]).strip(),
        "multi": kind == "select_multiple",
        "form": "all" if r["name"] in BOTH_FORMS or "interview_type}='long'" not in rel else "long",
        "asked_of": ASKED.get(r["name"], "Long interview" if "interview_type}='long'" in rel else "Everyone"),
        "options": [{"id": str(o["name"]), "label": str(o["label"]).strip()} for _, o in opts.iterrows()],
    })
OUT.write_text(json.dumps({"source": Path(X).name, "questions": qs}, indent=1, ensure_ascii=False))
print(len(qs), "questions ->", OUT)
