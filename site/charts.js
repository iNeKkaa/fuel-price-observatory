"use strict";
// Petits graphiques SVG sans dépendance : courbes (avec réticule + infobulle) et colonnes (avec intervalle).
// Spécifications : traits de 2 px, grille fine et discrète, une seule échelle verticale, étiquettes en couleur de texte.

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

function niceTicks(min, max, n = 5) {
  const span = max - min || 1;
  const step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) || 10 * mag;
  const t = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) t.push(+v.toFixed(10));
  return t;
}

function tooltip(container) {
  let tip = container.querySelector(".tip");
  if (!tip) { tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true; container.appendChild(tip); }
  return tip;
}

/**
 * Courbes temporelles. series = [{ name, color, points: [[Date, valeur], ...] }]
 */
function lineChart(container, { series, yFormat = (v) => v, tipFormat = yFormat, height = 280, zero = false }) {
  container.innerHTML = "";
  const legend = document.createElement("div");
  legend.className = "legend";
  if (series.length > 1) legend.innerHTML = series.map((s) => `<span><i class="k" style="background:${s.color}"></i>${s.name}</span>`).join("");
  container.appendChild(legend);

  const W = Math.max(container.clientWidth, 320), H = height, m = { t: 10, r: 70, b: 26, l: 48 };
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" }, container);
  const all = series.flatMap((s) => s.points);
  const x0 = Math.min(...all.map((p) => +p[0])), x1 = Math.max(...all.map((p) => +p[0]));
  let y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  if (zero) y0 = Math.min(0, y0);
  const pad = (y1 - y0) * 0.06; y0 -= zero && y0 === 0 ? 0 : pad; y1 += pad;
  const X = (t) => m.l + (t - x0) / (x1 - x0) * (W - m.l - m.r);
  const Y = (v) => H - m.b - (v - y0) / (y1 - y0) * (H - m.t - m.b);

  const g = el("g", { class: "grid" }, svg), ax = el("g", { class: "axis" }, svg);
  for (const v of niceTicks(y0, y1)) {
    el("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v) }, g);
    el("text", { x: m.l - 6, y: Y(v) + 4, "text-anchor": "end" }, ax).textContent = yFormat(v);
  }
  // Graduations mensuelles (une sur deux si l'espace manque)
  const months = [];
  for (let d = new Date(x0); d <= x1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(new Date(d.getFullYear(), d.getMonth(), 1));
  const every = Math.ceil(months.length / ((W - m.l - m.r) / 60));
  months.forEach((d, i) => {
    if (+d < x0 || i % every) return;
    const lbl = d.getMonth() === 0 ? String(d.getFullYear()) : d.toLocaleDateString("fr-FR", { month: "short" });
    el("text", { x: X(+d), y: H - 8, "text-anchor": "middle" }, ax).textContent = lbl;
  });
  if (zero && y0 < 0) el("line", { class: "ref", x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0) }, svg);

  for (const s of series) {
    const d = s.points.map((p, i) => `${i ? "L" : "M"}${X(+p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
    el("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    const last = s.points[s.points.length - 1];
    el("circle", { cx: X(+last[0]), cy: Y(last[1]), r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2 }, svg);
  }
  // Étiquettes de fin, écartées si elles se chevauchent (repli : légende + infobulle)
  const ends = series.map((s) => ({ s, y: Y(s.points[s.points.length - 1][1]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  for (const e of ends) {
    const v = e.s.points[e.s.points.length - 1][1];
    el("text", { class: "end", x: W - m.r + 8, y: e.y + 4 }, svg).textContent = series.length > 1 ? `${e.s.name} ${yFormat(v)}` : yFormat(v);
  }

  // Réticule + infobulle
  const xh = el("line", { class: "xh", y1: m.t, y2: H - m.b, visibility: "hidden" }, svg);
  const dots = series.map((s) => el("circle", { r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2, visibility: "hidden" }, svg));
  const tip = tooltip(container);
  const hit = el("rect", { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: "transparent" }, svg);
  const move = (ev) => {
    const r = svg.getBoundingClientRect(), px = (ev.clientX - r.left) * (W / r.width);
    const t = x0 + (px - m.l) / (W - m.l - m.r) * (x1 - x0);
    const rows = series.map((s, k) => {
      let lo = 0, hi = s.points.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (+s.points[mid][0] < t) lo = mid; else hi = mid; }
      const p = Math.abs(+s.points[lo][0] - t) < Math.abs(+s.points[hi][0] - t) ? s.points[lo] : s.points[hi];
      dots[k].setAttribute("cx", X(+p[0])); dots[k].setAttribute("cy", Y(p[1])); dots[k].setAttribute("visibility", "visible");
      return { s, p };
    });
    const xp = X(+rows[0].p[0]);
    xh.setAttribute("x1", xp); xh.setAttribute("x2", xp); xh.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>${rows[0].p[0].toLocaleDateString("fr-FR", { dateStyle: "medium" })}</b><br>` +
      rows.map(({ s, p }) => `<i class="k" style="background:${s.color}"></i>${s.name} : <b>${tipFormat(p[1])}</b>`).join("<br>");
    tip.hidden = false;
    const cx = xp / W * r.width, flip = cx > r.width * 0.65;
    tip.style.left = (flip ? cx - tip.offsetWidth - 12 : cx + 12) + "px";
    tip.style.top = (legend.offsetHeight + 8) + "px";
  };
  hit.addEventListener("pointermove", move);
  hit.addEventListener("pointerleave", () => { tip.hidden = true; xh.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); });
}

/**
 * Colonnes depuis une ligne de base (valeurs positives ou négatives), avec intervalle optionnel [bas, haut].
 */
function barChart(container, { cats, values, ranges, color = "var(--series-1)", yFormat = (v) => v, tipFormat, height = 240, labelEvery = 1 }) {
  container.innerHTML = "";
  const W = Math.max(container.clientWidth, 320), H = height, m = { t: 12, r: 12, b: 26, l: 48 };
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" }, container);
  const lo = Math.min(0, ...values, ...(ranges || []).map((r) => r[0]));
  const hi = Math.max(0, ...values, ...(ranges || []).map((r) => r[1]));
  const pad = (hi - lo) * 0.08, y0 = lo < 0 ? lo - pad : 0, y1 = hi + pad;
  const Y = (v) => H - m.b - (v - y0) / (y1 - y0) * (H - m.t - m.b);
  const band = (W - m.l - m.r) / cats.length, bw = Math.min(24, band * 0.6);
  const g = el("g", { class: "grid" }, svg), ax = el("g", { class: "axis" }, svg);
  for (const v of niceTicks(y0, y1)) {
    el("line", { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v) }, g);
    el("text", { x: m.l - 6, y: Y(v) + 4, "text-anchor": "end" }, ax).textContent = yFormat(v);
  }
  const tip = tooltip(container);
  cats.forEach((c, i) => {
    const cx = m.l + band * (i + 0.5), v = values[i];
    const top = Math.min(Y(v), Y(0)), h = Math.max(1, Math.abs(Y(v) - Y(0))), r = Math.min(4, h / 2);
    // Bout de données arrondi (4 px), côté base carré
    const up = v >= 0, x = cx - bw / 2;
    const d = up
      ? `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${top + h}Z`
      : `M${x},${top}V${top + h - r}Q${x},${top + h} ${x + r},${top + h}H${x + bw - r}Q${x + bw},${top + h} ${x + bw},${top + h - r}V${top}Z`;
    el("path", { d, fill: color }, svg);
    if (ranges) {
      const [a, b] = ranges[i];
      el("line", { x1: cx, x2: cx, y1: Y(a), y2: Y(b), stroke: "var(--text-primary)", "stroke-width": 1.5, opacity: 0.55 }, svg);
      for (const yy of [a, b]) el("line", { x1: cx - 4, x2: cx + 4, y1: Y(yy), y2: Y(yy), stroke: "var(--text-primary)", "stroke-width": 1.5, opacity: 0.55 }, svg);
    }
    if (i % labelEvery === 0) el("text", { x: cx, y: H - 8, "text-anchor": "middle" }, ax).textContent = c;
    const hit = el("rect", { x: cx - band / 2, y: m.t, width: band, height: H - m.t - m.b, fill: "transparent" }, svg);
    hit.addEventListener("pointerenter", () => {
      tip.innerHTML = tipFormat ? tipFormat(i) : `<b>${c}</b> : ${yFormat(v)}`;
      tip.hidden = false;
      const r0 = svg.getBoundingClientRect(), px = cx / W * r0.width;
      tip.style.left = Math.min(px + 10, r0.width - tip.offsetWidth - 4) + "px";
      tip.style.top = "4px";
    });
    hit.addEventListener("pointerleave", () => { tip.hidden = true; });
  });
  el("line", { x1: m.l, x2: W - m.r, y1: Y(0), y2: Y(0), stroke: "var(--text-secondary)", "stroke-width": 1 }, svg);
}
