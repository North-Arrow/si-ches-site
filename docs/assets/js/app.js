/* SI CHES site: tabs, data loading and shared helpers. No build step. */
const App = (() => {
  const cache = {};
  const load = (path) => cache[path] || (cache[path] = fetch(path, { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return path.endsWith(".html") ? r.text() : r.json();
  }));

  const fmt = {
    pct: (v) => (v == null ? "–" : `${Math.round(v)}%`),
    pct1: (v) => (v == null ? "–" : `${v.toFixed(1)}%`),
    num: (v) => (v == null ? "–" : v.toLocaleString("en-US")),
    usd: (v) => (v == null ? "–" : `$${Math.round(v).toLocaleString("en-US")}`),
    date: (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    value(v, unit) {
      if (v == null) return "–";
      if (unit === "pct") return fmt.pct1(v);
      if (unit === "usd") return fmt.usd(v);
      if (unit === "yesno") return v ? "Yes" : "No";
      if (unit === "index") return v.toFixed(2);
      if (unit === "mi") return `${v.toFixed(2)} mi`;
      if (unit === "count") return fmt.num(v);
      return Number.isInteger(v) ? String(v) : v.toFixed(1);
    },
  };

  /* A survey cell from live.json -> display text, following the report's small-sample rules. */
  function cellText(c) {
    if (!c) return { main: "No answers yet", sub: "" };
    const k = c.k[0];
    if (c.flag === "counts_only") return { main: `${k} of ${c.n}`, sub: "Fewer than 10 answers: count only" };
    const dag = c.flag === "dagger" ? "†" : "";
    return { main: `${fmt.pct(c.pct[0])}${dag}`, sub: `${k} of ${c.n} surveyed residents${dag ? " · † fewer than 30 answers" : ""}` };
  }

  const tip = document.getElementById("tip");
  function showTip(html, ev) {
    tip.innerHTML = html; tip.hidden = false;
    const x = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
    const y = Math.min(ev.clientY + 14, window.innerHeight - tip.offsetHeight - 8);
    tip.style.left = `${x}px`; tip.style.top = `${y}px`;
  }
  const hideTip = () => { tip.hidden = true; };

  /* ---------- tabs (hash routing: #about, #dashboard?layer=...&area=...) ---------- */
  const inited = {};
  let lastTab = null;
  const tabInit = {
    async about() {
      const el = document.getElementById("tab-about");
      el.innerHTML = await load("content/about.html");
    },
    dashboard: () => window.Dashboard && window.Dashboard.init(),
  };
  function parseHash() {
    const [tab, qs] = (location.hash.slice(1) || "about").split("?");
    return { tab: ["about", "story", "dashboard", "table"].includes(tab) ? tab : "about", params: new URLSearchParams(qs || "") };
  }
  async function route() {
    const { tab } = parseHash();
    document.querySelectorAll(".tab").forEach((s) => { s.hidden = s.id !== `tab-${tab}`; });
    document.querySelectorAll(".tabs a").forEach((a) => a.removeAttribute("aria-current"));
    document.querySelector(`.tabs a[data-tab="${tab}"]`).setAttribute("aria-current", "page");
    if (tab !== lastTab) window.scrollTo(0, 0);   // a new tab opens at its top, not at the old scroll position
    lastTab = tab;
    if (!inited[tab] && tabInit[tab]) { inited[tab] = true; await tabInit[tab](); }
    else if (tab === "dashboard" && window.Dashboard) window.Dashboard.applyHash();
    if (tab === "dashboard" && window.Dashboard) window.Dashboard.resize();
  }
  window.addEventListener("hashchange", route);

  async function stamp() {
    try {
      const [live, fin] = await Promise.all([load("data/survey/live.json"), load("data/findings/tracts.json")]);
      const si = live.areas.si;
      document.getElementById("data-stamp").textContent =
        `Survey data: ${fmt.num(si.n_resp)} surveys as of ${fmt.date(si.as_of)}. Findings and classifications as of ${fmt.date(fin.as_of)}. ` +
        `Results are for surveyed residents and are not weighted to the population.`;
    } catch (e) { /* footer stamp is optional */ }
  }

  document.addEventListener("DOMContentLoaded", () => { route(); stamp(); });
  return { load, fmt, cellText, showTip, hideTip, parseHash };
})();
