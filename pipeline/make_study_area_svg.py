"""Draw the small study-area locator map for the Background page (docs/assets/img/study-area.svg).

  python pipeline/make_study_area_svg.py
"""
from pathlib import Path
import geopandas as gpd
import shapely

ROOT = Path(__file__).resolve().parents[1]
n = gpd.read_file(ROOT / "docs/data/geo/ntas.geojson").to_crs(2263)
n["geometry"] = n.geometry.simplify(60)
NUM = {"SI0107": "1", "SI0201": "2", "SI0202": "3"}
W = 520
minx, miny, maxx, maxy = n.total_bounds
pad = 800
minx, miny, maxx, maxy = minx - pad, miny - pad, maxx + pad, maxy + pad
s = W / (maxx - minx)
H = round((maxy - miny) * s)
X = lambda x: round((x - minx) * s, 1)
Y = lambda y: round((maxy - y) * s, 1)


def path(g):
    out = []
    for poly in getattr(g, "geoms", [g]):
        for ring in [poly.exterior, *poly.interiors]:
            pts = list(ring.coords)
            out.append("M" + " L".join(f"{X(x)},{Y(y)}" for x, y in pts) + "Z")
    return "".join(out)


parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" '
         f'aria-label="Map of Staten Island with the three study neighborhoods highlighted and numbered 1 to 3">',
         '<style>.o{fill:#e6e6ec;stroke:#fff;stroke-width:1}.f{fill:#011c50;stroke:#fff;stroke-width:1.5}'
         '.n{font:700 15px Inter,system-ui,sans-serif;fill:#011c50;text-anchor:middle;dominant-baseline:central}</style>']
for _, r in n[~n.focus].iterrows():
    parts.append(f'<path class="o" d="{path(r.geometry)}"/>')
for _, r in n[n.focus].iterrows():
    parts.append(f'<path class="f" d="{path(r.geometry)}"><title>{r.nta_name}</title></path>')
for _, r in n[n.focus].iterrows():
    p = r.geometry.representative_point()
    cx, cy = X(p.x), Y(p.y)
    parts.append(f'<circle cx="{cx}" cy="{cy}" r="13" fill="#fff" stroke="#011c50" stroke-width="2"/>'
                 f'<text class="n" x="{cx}" y="{cy}">{NUM[r.nta2020]}</text>')
parts.append("</svg>")
out = ROOT / "docs/assets/img/study-area.svg"
out.write_text("".join(parts))
print(out, f"{out.stat().st_size/1024:.0f} KB", W, H)
