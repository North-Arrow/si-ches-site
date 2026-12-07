# Staten Island Climate Health Equity Study: public website

One public site for the Staten Island Climate Health Equity Study (Nonprofit Staten Island, with North Arrow). It has four tabs: Background, Story, Dashboard and Data table. It is static (no build step) and hosted on GitHub Pages.

## Layout

```
docs/                      everything GitHub Pages serves (Pages deploys from /docs)
  index.html               tabs; routes are #about, #story, #dashboard, #table
  content/about.html       Background tab text (edit freely)
  config/layers.json       dashboard map layers, colors, comparison pairs (edit labels here)
  assets/js/               app.js (tabs, helpers), charts.js (SVG charts), dashboard.js
  vendor/                  MapLibre GL 4.7.1 (bundled, no CDN)
  data/
    geo/                   tracts, NTAs, legislative districts (static)
    public/tracts.json     public data by tract, frozen with its pull date
    findings/              tiers, visibility-gap classes, Appendix H ("findings as of")
    survey/live.json       live survey aggregates (rewritten nightly by the Action)
    survey/questions.json  question and option labels
pipeline/                  Python that builds the data files
  run.py                   Survey123 -> live.json (nightly), with the validation gate
  prep_static.py           boundaries (run once)
  prep_public.py           public data and findings snapshot (run at the findings refresh)
  build_catalog.py         questions.json from the XLSForm (run when the form changes)
  derive_overrides.py      one-off: boundary pins rebuild.py resolved (record-level, never committed)
  reference/               published counts the gate checks against
.github/workflows/update-survey.yml   the nightly job
```

## Three kinds of data

| Data | Changes | Where |
|---|---|---|
| Public data: ACS 2020–24, CDC PLACES 2025, HVI, FVI, flood maps, DAC, SVI, LEAD, 311 | never, it's dated | `data/public`, `data/geo` |
| Findings: tiers, gap classes, Appendix H | once, after collection closes | `data/findings` |
| Survey aggregates | nightly while collection runs | `data/survey/live.json` |

## Privacy rules (enforced in `pipeline/run.py`)

- Nothing at respondent level is published or logged: no pins, free text or record IDs. The Action logs print totals only, because Actions logs on a public repo are public.
- † marks fewer than 30 answers. Under 10 answers, only counts are shown.
- Tract results cover only the 23 study tracts, and only questions asked of everyone. Long-interview questions (health, income, housing) are published at neighborhood level and above.
- Differencing guard: an area's published numbers change only when its respondent count has moved by 5 or more since the last publish. This stops anyone comparing two nightly versions in the repo history to recover one new person's answers.
- Validation gate: the 585 records behind the Findings Report must still reproduce every published tract count and every Appendix I cell. If they don't, the job stops and the site keeps the previous day's data.

## Setup (one time)

1. Create a public repo, for example `north-arrow/si-ches-site`, and push this folder.
2. Turn on Pages: Settings › Pages › Deploy from a branch › `main` › `/docs`. For a custom domain, add `docs/CNAME` containing the subdomain (for example `si-ches.north-arrow.org`) and a DNS CNAME record pointing to `north-arrow.github.io`.
3. Add these under Settings › Secrets and variables › Actions:
   - Secrets:
     - `AGOL_API_KEY`: an ArcGIS Online API key (developer credentials) whose only item access is the view layer `NPSI - Climate Health Equity Survey_2_view` in NPSI's org. It expires, so renew it before it does. `AGOL_USER` and `AGOL_PASS` for a view-only user also work.
     - `ASSIGNMENT_OVERRIDES`: the output of `derive_overrides.py`, in the form `objectid:geoid,...`.
   - Variables:
     - `SURVEY_LAYER_URL`: `https://services8.arcgis.com/9msaFFlbG10aOnG8/arcgis/rest/services/NPSI_-_Climate_Health_Equity_Survey_2_view/FeatureServer/0`
     - `COLLECTION_CLOSES`: the last collection day, in `YYYY-MM-DD` form.
4. Actions › Update survey data › Run workflow. The first run should print `validation passed`.

## Routine tasks

- **Edit page text:** `docs/content/about.html` or `docs/config/layers.json` in the GitHub web UI. Keep the JSON valid, because one missing comma breaks the dashboard.
- **The survey form changes** (new options, a Chinese-language version): download the XLSForm, run `python pipeline/build_catalog.py FORM.xlsx`, and commit `pipeline/questions.json`.
- **Collection closes:**
  1. Run the workflow once with **force** ticked.
  2. Re-run the Phase 3 classification on the final data.
  3. Run `prep_public.py` and set `FINDINGS_AS_OF`.
  4. Update the figures in `content/about.html`.
- **Run locally:**
  - `pip install -r pipeline/requirements.txt`
  - `python pipeline/run.py --source csv --csv EXPORT.csv --as-of YYYY-MM-DD`
  - `cd site && python -m http.server`
