/* Dashboard tab: tract map with filters, area panel, and comparison charts. */
window.Dashboard = (() => {
  const SHORT = { SI0107: "MH–A–G", SI0201: "G–A–SB–DH", SI0202: "ND–MB" };
  const HOOD_AREA = { si: "Staten Island", focus: "Focus area", "nta-SI0107": "MH–A–G", "nta-SI0201": "G–A–SB–DH", "nta-SI0202": "ND–MB" };
  const HOOD_LONG = { "MH–A–G": "Mariner's Harbor–Arlington–Graniteville", "G–A–SB–DH": "Grasmere–Arrochar–South Beach–Dongan Hills",
    "ND–MB": "New Dorp–Midland Beach", "Focus area": "All three study neighborhoods", "Staten Island": "Staten Island (all respondents)" };
  const DTYPE = { assembly: "State Assembly", senate: "State Senate", council: "City Council", congress: "U.S. Congress" };
  const S = { layer: "flood_yearly", area: "focus", district: "", min: 0, tract: null, pair: 0, hq: "flood_yearly" };
  let D, map, started = false;
  const $ = (id) => document.getElementById(id);
  const fmt = App.fmt;

  /* ------------------------------------------------------------ data */
  async function loadAll() {
    const f = (p) => App.load(p);
    const [cfg, live, pub, fin, hoods, tracts, ntas, dists, tdist] = await Promise.all([
      f("config/layers.json"), f("data/survey/live.json"), f("data/public/tracts.json"), f("data/findings/tracts.json"),
      f("data/findings/neighborhoods.json"), f("data/geo/tracts.geojson"), f("data/geo/ntas.geojson"),
      f("data/geo/districts.geojson"), f("data/geo/tract_districts.json")]);
    const pubField = Object.fromEntries(pub.fields.map((x) => [x.id, x]));
    const layers = [];
    cfg.groups.forEach((g) => g.layers.forEach((l) => {
      const pf = pubField[l.id] || {};
      layers.push({ ...l, group: g.label, label: l.label || pf.label, unit: l.unit || pf.unit || (l.kind === "survey" ? "pct" : ""), source: pf.source });
    }));
    D = { cfg, live, pub, fin, hoods, tracts, ntas, dists, tdist, layers,
      layer: Object.fromEntries(layers.map((l) => [l.id, l])),
      tract: Object.fromEntries(tracts.features.map((t) => [t.properties.geoid, t.properties])) };
    buildBenchmarks();
  }

  /* ------------------------------------------------------------ Staten Island benchmarks for public data */
  // Census, CDC and DOE indicators use the borough's published figure (Findings Report, Appendix H).
  // The rest are averages across Staten Island's tracts: weighted by land area for "share of tract"
  // flood layers, and by population for everything else. Bars run from 0 to the highest tract.
  const HOOD_IND = {
    "Census: median household income": "acs_mhi", "Census: below 200% of the poverty line": "acs_pct_pov200",
    "Census: Black, not Hispanic": "acs_pct_nhblack", "Census: Hispanic or Latino": "acs_pct_hisp",
    "Census: Asian, not Hispanic": "acs_pct_nhasian", "Census: White, not Hispanic": "acs_pct_nhwhite",
    "Census: aged 65 or older": "acs_pct_65plus", "Census: renter-occupied homes": "acs_pct_renter",
    "CDC estimate: adults with current asthma": "places_casthma", "CDC estimate: adults with coronary heart disease": "places_chd",
    "CDC estimate: adults with cancer (other than skin cancer) or melanoma": "places_cancer",
    "CDC estimate: adults with diagnosed diabetes": "places_diabetes",
    "DOE estimate: average share of income spent on home energy": "lead_energy_burden",
  };
  const AREA_WEIGHTED = ["pct_fema_sfha", "pct_stormwater_mod", "pct_floodplain_2030s"];
  function polyArea(geom) {   // planar area in arbitrary units; only used as a relative weight
    const ring = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return Math.abs(a) / 2; };
    const poly = (pg) => pg.reduce((t, r, i) => t + (i ? -ring(r) : ring(r)), 0);
    return geom.type === "Polygon" ? poly(geom.coordinates) : geom.coordinates.reduce((t, pg) => t + poly(pg), 0);
  }
  function buildBenchmarks() {
    const area = Object.fromEntries(D.tracts.features.map((f) => [f.properties.geoid, polyArea(f.geometry)]));
    const official = Object.fromEntries(D.hoods.rows.filter((r) => r.area === "Staten Island" && HOOD_IND[r.indicator]).map((r) => [HOOD_IND[r.indicator], r.value]));
    D.bench = {};
    D.layers.filter((l) => l.kind === "public").forEach((l) => {
      let sw = 0, sv = 0, max = 0;
      Object.entries(D.pub.tracts).forEach(([g, t]) => {
        const v = t[l.id]; if (v == null || isNaN(v)) return;
        max = Math.max(max, +v);
        const w = AREA_WEIGHTED.includes(l.id) ? area[g] || 0 : t.acs_pop || 0;
        sw += w; sv += w * (+v);
      });
      const yes = l.unit === "yesno";
      D.bench[l.id] = { si: official[l.id] != null ? official[l.id] : sw ? sv / sw : null, official: official[l.id] != null,
        max: l.unit === "score" ? 5 : l.unit === "index" ? 1 : max, yesno: yes };
    });
  }
  // One public-data row with a bar for the value and a black tick for Staten Island.
  function pubRow(id, label, v, source, showBench = true) {
    const l = D.layer[id], b = D.bench[id], col = l ? (D.cfg.ramps[l.ramp] || D.cfg.ramps.flood5)[3] : "#4a5470";
    const unit = l ? l.unit : "pct";
    const val = v == null ? "–" : fmt.value(v, unit);
    let k = source || "", bar = "";
    if (b && b.yesno) {
      if (showBench && b.si != null) k = `${fmt.pct1(b.si * 100)} of Staten Islanders live in one · ${k}`;
    } else if (b && b.max) {
      if (showBench && b.si != null) k = `Staten Island ${b.official ? "" : "average "}${fmt.value(b.si, unit)} · ${k}`;
      const w = (x) => Math.max(0, Math.min(100, (x / b.max) * 100));
      bar = v == null ? "" : `<div class="bar" aria-hidden="true"><b style="width:${w(v)}%;background:${col}"></b>${showBench && b.si != null ? `<s style="left:${w(b.si)}%" title="Staten Island"></s>` : ""}</div>`;
    }
    return `<div class="mrow"${id === S.layer ? ' style="background:#f6f9fd"' : ""}><span>${label}</span><span class="v">${val}</span><span class="k">${k}</span>${bar}</div>`;
  }
  const PUB_NOTE = `<p class="note">Black tick: Staten Island. Census, CDC and energy-cost figures are the borough's published values; the others are averages across Staten Island's census tracts. Bars run from zero to the highest Staten Island tract.</p>`;

  /* ------------------------------------------------------------ values & colors */
  const L = () => D.layer[S.layer];
  function cell(layer, g) {
    if (layer.kind === "survey") { const b = D.live.areas[`tract-${g}`]; return b ? b.m[layer.id] : null; }
    if (layer.kind === "finding") return D.fin.tracts[g] ? D.fin.tracts[g][layer.id] : null;
    return D.pub.tracts[g] ? D.pub.tracts[g][layer.id] : null;
  }
  function numeric(layer, g) {
    const c = cell(layer, g);
    if (layer.kind === "survey") return c && c.pct ? c.pct[0] : null;
    if (layer.kind === "finding") return null;
    if (layer.classes === "yesno") return c == null ? null : (c ? 1 : 0);
    return c;
  }
  let breaks = [];
  function computeBreaks(layer) {
    if (layer.kind !== "public" || layer.classes) { breaks = []; return; }
    const v = Object.keys(D.tract).map((g) => numeric(layer, g)).filter((x) => x != null).sort((a, b) => a - b);
    const zeros = v.filter((x) => x === 0).length / v.length > 0.2;
    const src = zeros ? v.filter((x) => x > 0) : v, n = zeros ? 4 : 5;
    const q = (p) => src[Math.min(src.length - 1, Math.floor(p * src.length))];
    breaks = [...new Set(Array.from({ length: n - 1 }, (_, i) => q((i + 1) / n)))];
    if (zeros) breaks = [1e-9, ...breaks];
  }
  function color(layer, g) {
    const p = D.tract[g], cfg = D.cfg;
    if (layer.kind === "survey") {
      if (!p.focus) return cfg.outsideStudy;
      const c = cell(layer, g);
      if (!c || !c.pct) return cfg.noData;
      const v = c.pct[0], r = cfg.ramps[layer.ramp];
      return v >= cfg.tiers.cuts[1] ? r[2] : v >= cfg.tiers.cuts[0] ? r[1] : r[0];
    }
    if (layer.kind === "finding") {
      if (!p.focus) return cfg.outsideStudy;
      const k = cell(layer, g), c = cfg.gapColors[layer.ramp].find((x) => x.id === k);
      return c ? c.color : cfg.noData;
    }
    const v = numeric(layer, g);
    if (v == null) return cfg.noData;
    const ramp = cfg.ramps[layer.ramp] || cfg.ramps.flood5;
    if (layer.classes === "yesno") return v ? ramp[3] : "#e4e4e4";
    if (layer.classes === "score") return ramp[Math.max(0, Math.min(4, Math.round(v) - 1))];
    let i = 0; while (i < breaks.length && v >= breaks[i]) i++;
    return ramp[i + (5 - breaks.length - 1)];
  }

  /* ------------------------------------------------------------ filters */
  function passesValue(g) { const v = numeric(L(), g); return v != null && v >= S.min; }
  function inScope(g, withValue = true) {
    const p = D.tract[g];
    if (S.area === "focus" && !p.focus) return false;
    if (S.area.startsWith("nta-") && p.nta2020 !== S.area.slice(4)) return false;
    if (S.district) {
      const [t, d] = S.district.split("-");
      if (((D.tdist[g] || {})[t] || {})[d] == null || D.tdist[g][t][d] < 0.05) return false;
    }
    if (withValue && S.min > 0) { const v = numeric(L(), g); if (v == null || v < S.min) return false; }
    return true;
  }

  function buildControls() {
    const sel = $("f-layer");
    D.cfg.groups.forEach((g) => {
      const og = document.createElement("optgroup"); og.label = g.label;
      g.layers.forEach((l) => { const o = new Option(D.layer[l.id].label, l.id); og.appendChild(o); });
      sel.appendChild(og);
    });
    const ds = $("f-district"), byType = {};
    D.dists.features.forEach((f) => (byType[f.properties.type] = byType[f.properties.type] || []).push(f.properties));
    Object.keys(DTYPE).forEach((t) => {
      if (!byType[t]) return;
      const og = document.createElement("optgroup"); og.label = DTYPE[t];
      byType[t].sort((a, b) => a.district - b.district).forEach((p) => og.appendChild(new Option(p.label, p.id)));
      ds.appendChild(og);
    });
    // The neighborhood chart has its own survey-question picker. It follows the map when the map shows a
    // survey question or a finding, and keeps its own choice when the map shows public data.
    const hq = $("f-hq");
    D.cfg.groups[0].layers.forEach((l) => hq.appendChild(new Option(l.label, l.id)));
    hq.onchange = () => { S.hq = hq.value; renderHoods(); };
    const ps = $("f-pair");
    D.cfg.pairs.forEach((p, i) => ps.appendChild(new Option(p.label, i)));

    sel.onchange = () => { S.layer = sel.value; S.min = 0; syncHq(); render(); };
    $("f-area").onchange = (e) => { S.area = e.target.value; S.tract = null; render(true); };
    ds.onchange = () => { S.district = ds.value; S.tract = null; render(true); };
    $("f-value").oninput = (e) => { S.min = +e.target.value; render(); };
    ps.onchange = () => { S.pair = +ps.value; renderPairs(); writeParams(); };
    document.querySelectorAll("[data-table-for]").forEach((b) => b.addEventListener("click", () => {
      const tv = $(b.dataset.tableFor).querySelector(".table-view");
      tv.hidden = !tv.hidden; b.textContent = tv.hidden ? "Show as a table" : "Hide the table";
    }));
  }

  function readParams() {
    const p = App.parseHash().params;
    if (p.get("layer") && D.layer[p.get("layer")]) S.layer = p.get("layer");
    if (p.get("area") && (p.get("area") in HOOD_AREA)) S.area = p.get("area");
    S.district = p.get("district") || "";
    S.min = +p.get("min") || 0;
    S.tract = p.get("tract") && D.tract[p.get("tract")] ? p.get("tract") : null;
    if (p.get("pair")) S.pair = +p.get("pair");
    $("f-layer").value = S.layer; $("f-area").value = S.area; $("f-district").value = S.district; $("f-pair").value = S.pair;
  }
  function writeParams() {
    const p = new URLSearchParams({ layer: S.layer, area: S.area });
    if (S.district) p.set("district", S.district);
    if (S.min) p.set("min", S.min);
    if (S.tract) p.set("tract", S.tract);
    if (S.pair) p.set("pair", S.pair);
    try { history.replaceState(null, "", `#dashboard?${p}`); } catch (e) { /* some embeds block this */ }
  }

  /* ------------------------------------------------------------ map */
  function bbox(features) {
    let b = [180, 90, -180, -90];
    const walk = (c) => (typeof c[0] === "number" ? (b = [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])]) : c.forEach(walk));
    features.forEach((f) => walk(f.geometry.coordinates));
    return [[b[0], b[1]], [b[2], b[3]]];
  }
  async function baseStyle() {
    // Free OpenStreetMap basemap (streets + labels). If it can't load, fall back to a plain background
    // so the data map still works.
    const fallback = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#eef1f4" } }] };
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
      const r = await fetch(D.cfg.basemap.style, { signal: ctl.signal }); clearTimeout(t);
      if (!r.ok) throw new Error(r.status);
      return await r.json();
    } catch (e) { return fallback; }
  }
  async function buildMap() {
    const style = await baseStyle();
    const hasBase = Object.keys(style.sources || {}).length > 0;
    map = new maplibregl.Map({
      container: "map", center: D.cfg.map.center, zoom: D.cfg.map.zoom, minZoom: 9.5, maxZoom: 17, attributionControl: false, style, scrollZoom: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true,
      customAttribution: "Boundaries: NYC Dept. of City Planning" + (hasBase ? " · " + D.cfg.basemap.attribution : "") }));
    map.on("load", () => {
      map.addSource("tracts", { type: "geojson", data: D.tracts, promoteId: "geoid" });
      map.addSource("ntas", { type: "geojson", data: D.ntas });
      map.addSource("dists", { type: "geojson", data: D.dists });
      // Data layers go under the basemap's street and place labels, so people can find their street.
      const firstLabel = (map.getStyle().layers.find((l) => l.type === "symbol") || {}).id;
      const add = (l) => map.addLayer(l, firstLabel);
      const sel = D.cfg.selection;
      map.addSource("sel", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      add({ id: "tract-fill", type: "fill", source: "tracts", paint: { "fill-color": ["get", "_c"], "fill-opacity": ["case", ["get", "_dim"], 0.2, 0.85] } });
      add({ id: "tract-line", type: "line", source: "tracts", paint: { "line-color": "#ffffff", "line-width": 0.8 } });
      add({ id: "nta-line", type: "line", source: "ntas", filter: ["!", ["get", "focus"]], paint: { "line-color": "#8f8f99", "line-width": 0.8 } });
      // Study-area outline: white halo under a thick navy line, so it reads on any fill
      add({ id: "focus-halo", type: "line", source: "ntas", filter: ["get", "focus"], paint: { "line-color": "#ffffff", "line-width": 6 } });
      add({ id: "focus-line", type: "line", source: "ntas", filter: ["get", "focus"], paint: { "line-color": "#011c50", "line-width": 3 } });
      // Selected neighborhood or district: yellow line on a navy casing, distinct from every other boundary
      add({ id: "sel-casing", type: "line", source: "sel", paint: { "line-color": sel.casing, "line-width": 7 } });
      add({ id: "sel-line", type: "line", source: "sel", paint: { "line-color": sel.line, "line-width": 3.5 } });
      add({ id: "tract-sel-halo", type: "line", source: "tracts", filter: ["==", ["get", "geoid"], ""], paint: { "line-color": "#ffffff", "line-width": 6 } });
      add({ id: "tract-sel", type: "line", source: "tracts", filter: ["==", ["get", "geoid"], ""], paint: { "line-color": "#191919", "line-width": 3 } });
      map.on("mousemove", "tract-fill", (e) => { map.getCanvas().style.cursor = "pointer"; App.showTip(tractTip(e.features[0].properties.geoid), e.originalEvent); });
      map.on("mouseleave", "tract-fill", () => { map.getCanvas().style.cursor = ""; App.hideTip(); });
      map.on("click", "tract-fill", (e) => { const g = e.features[0].properties.geoid; S.tract = S.tract === g ? null : g; render(); });
      render(true);
    });
  }
  function paintMap(zoom) {
    if (!map || !map.getSource("tracts")) return;
    const layer = L();
    // Every tract keeps its full color (tracts outside the chosen area are a comparison, not "low");
    // only the value filter fades tracts. The chosen area is shown by its outline.
    D.tracts.features.forEach((f) => { const g = f.properties.geoid; f.properties._c = color(layer, g); f.properties._dim = S.min > 0 && !passesValue(g); });
    map.getSource("tracts").setData(D.tracts);
    const selFeats = S.district ? D.dists.features.filter((f) => f.properties.id === S.district)
      : S.area.startsWith("nta-") ? D.ntas.features.filter((f) => f.properties.nta2020 === S.area.slice(4)) : [];
    map.getSource("sel").setData({ type: "FeatureCollection", features: selFeats });
    ["tract-sel", "tract-sel-halo"].forEach((id) => map.setFilter(id, ["==", ["get", "geoid"], S.tract || ""]));
    if (zoom) {
      const feats = D.tracts.features.filter((f) => inScope(f.properties.geoid, false));
      if (feats.length) map.fitBounds(bbox(feats), { padding: 30, duration: 600, maxZoom: 13.5 });
    }
  }
  function tractTip(g) {
    const p = D.tract[g], layer = L();
    let body;
    if ((layer.kind === "survey" || layer.kind === "finding") && !p.focus) body = "Outside the three study neighborhoods";
    else if (layer.kind === "survey") { const t = App.cellText(cell(layer, g)); body = `${t.main}<br><span class="note">${t.sub}</span>`; }
    else if (layer.kind === "finding") body = cell(layer, g) || "–";
    else body = fmt.value(cell(layer, g), layer.unit);
    return `<b>Tract ${p.tract}${p.nta_short ? ` · ${p.nta_short}` : ""}</b>${layer.label}: ${body}`;
  }

  /* ------------------------------------------------------------ legend & notes */
  function renderLegend() {
    const layer = L(), cfg = D.cfg, el = $("legend");
    let items = [];
    const ramp = cfg.ramps[layer.ramp] || cfg.ramps.flood5;
    const outside = [cfg.outsideStudy, "Outside the study neighborhoods"];
    if (layer.kind === "survey") items = ramp.map((c, i) => [c, cfg.tiers.labels[i]]).concat([[cfg.noData, "Fewer than 10 answers"], outside]);
    else if (layer.kind === "finding") items = cfg.gapColors[layer.ramp].map((c) => [c.color, c.label]).concat([outside]);
    else if (layer.classes === "yesno") items = [[ramp[3], "Yes"], ["#e4e4e4", "No"]];
    else if (layer.classes === "score") items = ramp.map((c, i) => [c, String(i + 1)]).concat([[cfg.noData, "No score"]]);
    else {
      const b = breaks, f = (v) => fmt.value(v, layer.unit), off = 5 - b.length - 1;
      items = ramp.slice(off).map((c, i) => {
        const lo = i === 0 ? null : b[i - 1], hi = b[i];
        const txt = lo === 1e-9 || (lo == null && hi === 1e-9) ? (hi === 1e-9 ? "0" : `up to ${f(hi)}`) : lo == null ? `under ${f(hi)}` : hi == null ? `${f(lo)} or more` : `${f(lo)} to ${f(hi)}`;
        return [c, txt];
      });
    }
    el.innerHTML = `<span class="ttl">${layer.label}</span>` + items.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join("") +
      `<span><i class="line" style="background:#011c50"></i>Study neighborhoods</span>` +
      (S.district || S.area.startsWith("nta-") ? `<span><i class="line" style="background:${cfg.selection.line};box-shadow:0 0 0 2px ${cfg.selection.casing}"></i>Selected area</span>` : "");
    let note = "";
    if (layer.kind === "survey") note = `Share of surveyed residents in each study tract, as of ${fmt.date(D.live.areas.si.as_of)}. Not weighted to the population; tract results are indicative and neighborhood results are primary. † marks fewer than 30 answers.`;
    else if (layer.kind === "finding") note = `Study classification as of ${fmt.date(D.fin.as_of)}. ${layer.note || ""}`;
    else note = `Source: ${layer.source}. ${layer.note || ""}`;
    $("layer-note").textContent = note;
  }

  function renderValueFilter() {
    const layer = L(), inp = $("f-value"), out = $("f-value-out");
    const ok = layer.kind === "survey" || (layer.kind === "public" && layer.classes !== "yesno");
    inp.disabled = !ok;
    if (!ok) { S.min = 0; out.textContent = "not available for this layer"; inp.value = 0; return; }
    const vals = Object.keys(D.tract).map((g) => numeric(layer, g)).filter((v) => v != null);
    const max = Math.max(...vals), step = max > 1000 ? 1000 : max > 10 ? 1 : max > 2 ? 0.1 : 0.01;
    inp.min = 0; inp.max = Math.ceil(max / step) * step; inp.step = step; inp.value = S.min;
    out.textContent = S.min > 0 ? fmt.value(S.min, layer.unit) : "any value";
  }

  /* ------------------------------------------------------------ panel */
  function measureRows(blk, si) {
    return D.layers.filter((l) => l.kind === "survey").map((l) => {
      const c = blk.m[l.id], t = App.cellText(c), s = si && si.m[l.id];
      const bar = c && c.pct ? `<div class="bar" aria-hidden="true"><b style="width:${c.pct[0]}%;background:${D.cfg.ramps[l.ramp][1]}"></b>${s && s.pct && blk !== si ? `<s style="left:${s.pct[0]}%" title="Staten Island"></s>` : ""}</div>` : "";
      return `<div class="mrow"${l.id === S.layer ? ' style="background:#f6f9fd"' : ""}><span>${l.label}</span><span class="v">${t.main}</span><span class="k">${t.sub}</span>${bar}</div>`;
    }).join("");
  }
  const badge = (cls, hazard) => `<span class="badge ${hazard}${/gap|watch/i.test(cls) ? " strong" : ""}">${cls}</span>`;

  function areaPanel(aid, isDistrict) {
    const blk = D.live.areas[aid], si = D.live.areas.si;
    const title = isDistrict ? D.dists.features.find((f) => f.properties.id === aid).properties.label : (blk ? blk.label : aid);
    let h = `<h2>${title}</h2>`;
    if (!blk) return `${h}<p>No surveys yet from residents whose map pins fall here.</p>`;
    h += `<p class="meta">${fmt.num(blk.n_resp)} surveys (${fmt.num(blk.n_long)} long interviews) · as of ${fmt.date(blk.as_of)}</p>`;
    if (isDistrict) h += `<p class="note">Counts every surveyed resident whose map pin is in this district, including those outside the three study neighborhoods. The map shows tracts with at least 5% of their land in the district.</p>`;
    h += `<h3>What surveyed residents report</h3>${measureRows(blk, si)}`;
    if (blk !== si) h += `<p class="note">Black tick: Staten Island, all respondents.</p>`;
    const nta = aid.startsWith("nta-") ? aid.slice(4) : null;
    if (nta && D.hoods.classes[nta]) {
      const c = D.hoods.classes[nta];
      h += `<h3>Study findings (as of ${fmt.date(D.hoods.as_of)})</h3>
        <div class="mrow"><span>Flooding</span><span class="v">${badge(c.flood, "flood")}</span><span class="k">${c.flood_note}</span></div>
        <div class="mrow"><span>Heat</span><span class="v">${badge(c.heat, "heat")}</span><span class="k">${c.heat_note}</span></div>`;
    }
    const hood = HOOD_AREA[aid];
    if (hood && !isDistrict) {
      const rows = D.hoods.rows.filter((r) => r.area === hood && r.source !== "Survey" && r.source !== "Study classification");
      const lab = (r) => { const x = r.indicator.replace(/^(Census|CDC estimate|DOE estimate): /, ""); return x[0].toUpperCase() + x.slice(1); };
      h += `<h3>Public data</h3>` + rows.map((r) => HOOD_IND[r.indicator] ? pubRow(HOOD_IND[r.indicator], lab(r), r.value, r.source, aid !== "si")
        : `<div class="mrow"><span>${lab(r)}</span><span class="v">${fmt.pct1(r.value)}</span><span class="k">${r.source}</span></div>`).join("");
      if (aid !== "si") h += PUB_NOTE;
    }
    return h;
  }

  function tractPanel(g) {
    const p = D.tract[g], areaLabel = S.district ? D.dists.features.find((f) => f.properties.id === S.district).properties.label : D.live.areas[S.area].label;
    let h = `<h2>Census tract ${p.tract}</h2><p class="meta">${p.nta_name}</p>`;
    if (p.focus) {
      const blk = D.live.areas[`tract-${g}`], f = D.fin.tracts[g];
      h += `<p class="meta">${fmt.num(blk.n_resp)} surveys (${fmt.num(blk.n_long)} long interviews) · as of ${fmt.date(blk.as_of)}</p>
        <h3>What surveyed residents report</h3>${measureRows(blk, D.live.areas.si)}
        <p class="note">Black tick: Staten Island, all respondents. Tract results are indicative; neighborhood results are primary.</p>
        <h3>Study findings (as of ${fmt.date(D.fin.as_of)})</h3>
        <div class="mrow"><span>Flooding</span><span class="v">${badge(f.flood_gap_class, "flood")}</span><span class="k">${f.flood_label}. Recognized by: ${f.flood_recog_basis === "none" ? "no flood framework" : f.flood_recog_basis.replace(">=", "≥")}</span></div>
        <div class="mrow"><span>Heat</span><span class="v">${badge(f.heat_gap_class, "heat")}</span><span class="k">${f.heat_label}. Heat Vulnerability Index ${fmt.value(D.pub.tracts[g].hvi_2023_nta)} of 5</span></div>`;
    } else {
      h += `<p class="note">Outside the three study neighborhoods. Survey results are shown by tract only inside the study area; residents from here are counted in the Staten Island and legislative district totals.</p>`;
    }
    const keys = ["hvi_2023_nta", "fvi_surge_present", "pct_fema_sfha", "pct_stormwater_mod", "nys_dac", "svi_overall", "acs_mhi", "acs_pct_pov200", "places_casthma"];
    if (L().kind === "public" && !keys.includes(S.layer)) keys.unshift(S.layer);
    h += `<h3>Public data</h3>` + keys.map((k) => pubRow(k, D.layer[k].label, D.pub.tracts[g][k], D.layer[k].source)).join("") + PUB_NOTE;
    h += `<p class="reset"><button class="linkish" id="back">← Back to ${areaLabel}</button></p>`;
    return h;
  }

  function renderPanel() {
    $("panel").innerHTML = S.tract ? tractPanel(S.tract) : S.district ? areaPanel(S.district, true) : areaPanel(S.area);
    const b = $("back"); if (b) b.onclick = () => { S.tract = null; render(); };
  }

  /* ------------------------------------------------------------ charts */
  function renderGap() {
    const asOf = fmt.date(D.live.areas.si.as_of);
    const HZ = { flood: { strong: "#257de0", light: "#a9cdf6" }, heat: { strong: "#d93a2e", light: "#f5b5ac" } };
    const mk = (mid, recField, fig, caption) => {
      const hz = recField === "flood_recognized" ? "flood" : "heat";
      const rows = Object.keys(D.fin.tracts).map((g) => {
        const c = D.live.areas[`tract-${g}`].m[mid], f = D.fin.tracts[g], p = D.tract[g], t = App.cellText(c);
        const rec = f[recField] === "Yes";
        return { g, label: `${p.tract} · ${p.nta_short}`, value: c && c.pct ? c.pct[0] : null, valueLabel: c && c.pct ? t.main : t.main,
          color: rec ? HZ[hz].light : HZ[hz].strong, dim: !inScope(g, false), bold: g === S.tract, rec,
          tip: `<b>Tract ${p.tract} · ${p.nta_short}</b>${t.main}: ${t.sub}<br>${rec ? `Recognized${recField === "flood_recognized" ? ` by ${f.flood_recog_basis.replace(">=", "≥")}` : ""}` : "Not recognized by an official framework"}`,
          onClick: () => { S.tract = g; render(); } };
      }).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
      Charts.hbar($(fig), rows, { caption, max: 100, ref: { value: 30, label: "30%: very burdened" }, labelW: 120, rowH: 19, tickFmt: (v) => `${v}%` });
      const lg = document.createElement("div"); lg.className = "chart-legend";
      lg.innerHTML = `<span><i style="background:${HZ[hz].strong}"></i>Not recognized by an official ${hz === "flood" ? "flood framework" : "heat index"}</span><span><i style="background:${HZ[hz].light}"></i>Recognized</span>`;
      $(fig).appendChild(lg);
      return rows;
    };
    const fr = mk("flood_yearly", "flood_recognized", "chart-flood", `Flooding at least once a year (survey as of ${asOf})`);
    const hr = mk("heat_4plus_days", "heat_recognized", "chart-heat", `4 or more unsafe heat days last summer (survey as of ${asOf})`);
    const byG = Object.fromEntries(hr.map((r) => [r.g, r]));
    Charts.table($("card-gap").querySelector(".table-view"),
      ["Tract", "Flood at least yearly", "Flood recognized", "4+ unsafe heat days", "Heat recognized"],
      fr.map((r) => [r.label, r.valueLabel, r.rec ? "Yes" : "No", byG[r.g].valueLabel, byG[r.g].rec ? "Yes" : "No"]));
  }

  function syncHq() {
    const l = L();
    if (l.kind === "survey") S.hq = l.id;
    else if (l.kind === "finding") S.hq = l.ramp === "heat" ? "heat_4plus_days" : "flood_yearly";
  }
  function renderHoods() {
    const layer = D.layer[S.hq] || D.layer.flood_yearly;
    $("f-hq").value = layer.id;
    $("hoods-title").textContent = `Neighborhoods side by side: ${layer.label.toLowerCase()}`;
    $("hoods-sub").textContent = `Share of surveyed residents, as of ${fmt.date(D.live.areas.si.as_of)}. ` +
      "Follows the survey question shown on the map, or pick another question here.";
    const ids = ["si", "focus", "nta-SI0107", "nta-SI0201", "nta-SI0202", "elsewhere"];
    const rows = ids.map((aid) => {
      const b = D.live.areas[aid], c = b.m[layer.id], t = App.cellText(c);
      return { label: b.label.replace(" (all respondents)", "").replace("Study area (3 neighborhoods)", "All three study neighborhoods"),
        value: c && c.pct ? c.pct[0] : null, valueLabel: t.main, color: D.cfg.ramps[layer.ramp][1],
        bold: aid === S.area, tip: `<b>${b.label}</b>${t.main}: ${t.sub}` };
    });
    Charts.hbar($("chart-hoods"), rows, { max: 100, labelW: 300, rowH: 26, tickFmt: (v) => `${v}%` });
    Charts.table($("card-hoods").querySelector(".table-view"), ["Area", layer.label, "Surveyed residents answering"],
      ids.map((aid, i) => { const c = D.live.areas[aid].m[layer.id]; return [rows[i].label, rows[i].valueLabel, c ? fmt.num(c.n) : "–"]; }));
  }

  function renderPairs() {
    const pr = D.cfg.pairs[S.pair], areas = ["MH–A–G", "G–A–SB–DH", "ND–MB", "Focus area", "Staten Island"];
    const get = (ind, a) => D.hoods.rows.find((r) => r.indicator === ind && r.area === a);
    const rows = areas.map((a) => {
      const pu = get(pr.public, a), su = get(pr.survey, a);
      const dag = su && su.n < 30 ? "†" : "";
      return { label: HOOD_LONG[a], a: pu ? pu.value : null, b: su && su.n >= 10 ? su.value : null, bold: HOOD_AREA[S.area] === a,
        bLabel: su && su.n < 30 ? `n=${su.n}${dag}` : "",
        tipA: `<b>${HOOD_LONG[a]}</b>${pr.public}: ${pu ? fmt.pct1(pu.value) : "–"}<br><span class="note">${pu ? pu.source : ""}</span>`,
        tipB: `<b>${HOOD_LONG[a]}</b>${pr.survey}: ${su ? `${fmt.pct1(su.value)}${dag} (${su.count} of ${su.n})` : "–"}` };
    });
    Charts.dumbbell($("chart-pairs"), rows, { nameA: pr.public.split(":")[0].replace("CDC estimate", "CDC estimate (adults)"), nameB: "Survey", colorA: D.cfg.pairColors.public, colorB: pr.topic === "health" ? D.cfg.pairColors.survey_health : D.cfg.pairColors.survey_people, caption: pr.label });
    const note = document.createElement("p"); note.className = "note";
    note.textContent = `Survey figures as of ${fmt.date(D.hoods.as_of)} (Findings Report, Appendix H); the Staten Island survey figure uses all 585 respondents. † fewer than 30 answers.`;
    $("chart-pairs").appendChild(note);
    Charts.table($("card-pairs").querySelector(".table-view"), ["Area", pr.public, pr.survey, "Survey answers"],
      areas.map((a) => { const pu = get(pr.public, a), su = get(pr.survey, a); return [HOOD_LONG[a], pu ? fmt.pct1(pu.value) : "–", su ? fmt.pct1(su.value) : "–", su ? su.n : "–"]; }));
  }

  /* ------------------------------------------------------------ main */
  function render(zoom = false) {
    computeBreaks(L());
    renderValueFilter();
    renderLegend();
    paintMap(zoom);
    renderPanel();
    renderGap();
    renderHoods();
    renderPairs();
    writeParams();
  }

  async function init() {
    if (started) return; started = true;
    try {
      await loadAll();
    } catch (e) {
      $("panel").innerHTML = `<p>Sorry, the data didn't load (${e.message}). Please refresh the page.</p>`;
      throw e;
    }
    buildControls();
    readParams(); syncHq();
    await buildMap();
    let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { renderGap(); renderHoods(); renderPairs(); }, 150); });
  }
  function applyHash() {
    if (!D || !map) return;
    const before = JSON.stringify(S);
    readParams(); syncHq();
    if (JSON.stringify(S) !== before) render(true);
  }
  return { init, applyHash, resize: () => map && map.resize(), state: S };
})();
