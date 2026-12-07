/* Small SVG chart helpers: horizontal bars and dumbbells. Hover tooltips; a table view is built by the caller. */
const Charts = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  };
  // Bar with a 4px rounded data end and a square baseline end.
  const barPath = (x0, y, w, h, r = 4) => {
    if (w <= 0) return "";
    r = Math.min(r, w, h / 2);
    return `M${x0},${y}H${x0 + w - r}Q${x0 + w},${y} ${x0 + w},${y + r}V${y + h - r}Q${x0 + w},${y + h} ${x0 + w - r},${y + h}H${x0}Z`;
  };

  /* rows: [{label, value, color, dim, tip, valueLabel, bold}]; opts: {max, ref:{value,label}, labelW, caption} */
  function hbar(fig, rows, opts = {}) {
    fig.innerHTML = "";
    if (opts.caption) { const c = document.createElement("figcaption"); c.textContent = opts.caption; fig.appendChild(c); }
    const W = Math.max(340, Math.round(fig.clientWidth || 520)), labelW = opts.labelW || 150, valW = 44, rowH = opts.rowH || 20, barH = Math.min(14, rowH - 6), top = 22;
    const H = top + rows.length * rowH + 8;
    const max = opts.max || Math.max(1, ...rows.map((r) => r.value || 0));
    const x = (v) => labelW + (v / max) * (W - labelW - valW);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": opts.caption || "Bar chart" }, fig);
    // gridlines at 0/25/50/75/100% of max
    [0, 0.25, 0.5, 0.75, 1].forEach((f) => {
      const gx = x(max * f);
      el("line", { x1: gx, x2: gx, y1: top - 4, y2: H - 6, stroke: "#ececec", "stroke-width": 1 }, svg);
      el("text", { x: gx, y: top - 8, "text-anchor": "middle" }, svg).textContent = opts.tickFmt ? opts.tickFmt(max * f) : Math.round(max * f);
    });
    rows.forEach((r, i) => {
      const y = top + i * rowH, g = el("g", { class: r.dim ? "dim" : "" }, svg);
      el("text", { x: labelW - 8, y: y + rowH / 2 + 4, "text-anchor": "end", class: r.bold ? "hl" : "lbl" }, g).textContent = r.label;
      if (r.value != null) {
        el("path", { d: barPath(labelW, y + (rowH - barH) / 2, x(r.value) - labelW, barH), fill: r.color }, g);
        el("text", { x: x(r.value) + 5, y: y + rowH / 2 + 4, class: "lbl" }, g).textContent = r.valueLabel ?? Math.round(r.value);
      } else {
        el("text", { x: labelW + 4, y: y + rowH / 2 + 4 }, g).textContent = r.valueLabel || "–";
      }
      const hit = el("rect", { x: 0, y, width: W, height: rowH, fill: "transparent" }, g);
      if (r.tip) {
        hit.addEventListener("mousemove", (ev) => App.showTip(r.tip, ev));
        hit.addEventListener("mouseleave", App.hideTip);
      }
      if (r.onClick) { hit.style.cursor = "pointer"; hit.addEventListener("click", r.onClick); }
    });
    if (opts.ref) {
      const rx = x(opts.ref.value);
      el("line", { x1: rx, x2: rx, y1: top - 2, y2: H - 6, stroke: "#191919", "stroke-width": 1.5 }, svg);
      el("text", { x: rx + 4, y: H + 10, class: "lbl" }, svg).textContent = opts.ref.label;
      svg.setAttribute("viewBox", `0 0 ${W} ${H + 16}`);
    }
    return svg;
  }

  /* rows: [{label, a, b, tipA, tipB, bLabel}] two series on one 0..max scale */
  function dumbbell(fig, rows, opts) {
    fig.innerHTML = "";
    const lg = document.createElement("div"); lg.className = "chart-legend";
    lg.innerHTML = `<span><i class="dot" style="background:${opts.colorA}"></i>${opts.nameA}</span><span><i class="dot" style="background:${opts.colorB}"></i>${opts.nameB}</span>`;
    fig.appendChild(lg);
    const W = Math.max(420, Math.round(fig.clientWidth || 720)), labelW = Math.min(300, Math.round(W * 0.38)), rowH = 30, top = 24, H = top + rows.length * rowH + 4;
    const max = opts.max || Math.max(10, ...rows.flatMap((r) => [r.a || 0, r.b || 0])) * 1.1;
    const x = (v) => labelW + (v / max) * (W - labelW - 40);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": opts.caption || "Comparison chart" }, fig);
    const step = max > 60 ? 20 : max > 25 ? 10 : 5;
    for (let t = 0; t <= max; t += step) {
      el("line", { x1: x(t), x2: x(t), y1: top - 4, y2: H - 4, stroke: "#ececec" }, svg);
      el("text", { x: x(t), y: top - 8, "text-anchor": "middle" }, svg).textContent = `${t}%`;
    }
    rows.forEach((r, i) => {
      const cy = top + i * rowH + rowH / 2, g = el("g", {}, svg);
      el("text", { x: labelW - 10, y: cy + 4, "text-anchor": "end", class: r.bold ? "hl" : "lbl" }, g).textContent = r.label;
      if (r.a != null && r.b != null) el("line", { x1: x(r.a), x2: x(r.b), y1: cy, y2: cy, stroke: "#bdbdbd", "stroke-width": 2 }, g);
      [["a", opts.colorA, r.tipA], ["b", opts.colorB, r.tipB]].forEach(([k, col, tip]) => {
        if (r[k] == null) return;
        const c = el("circle", { cx: x(r[k]), cy, r: 6, fill: col, stroke: "#fff", "stroke-width": 2 }, g);
        const hit = el("circle", { cx: x(r[k]), cy, r: 12, fill: "transparent" }, g);
        hit.addEventListener("mousemove", (ev) => App.showTip(tip, ev));
        hit.addEventListener("mouseleave", App.hideTip);
      });
      if (r.bLabel && r.b != null) {
        const right = r.a == null || r.b >= r.a;
        el("text", { x: x(r.b) + (right ? 11 : -11), y: cy + 4, "text-anchor": right ? "start" : "end" }, g).textContent = r.bLabel;
      }
    });
    return svg;
  }

  function table(container, head, body) {
    container.innerHTML = `<table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${
      body.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${c}</th>` : `<td>${c}</td>`)).join("")}</tr>`).join("")}</tbody></table>`;
  }

  return { hbar, dumbbell, table };
})();
