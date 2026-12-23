"use strict";
// Fuel Price Observatory — carte en direct + analyses (flux officiels prix-carburants.gouv.fr)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (v, d = 3) => v == null ? "—" : v.toFixed(d).replace(".", ",") + " €";
const cts = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d).replace(".", ",") + " c";
const ctsAbs = (v, d = 1) => Math.abs(v).toFixed(d).replace(".", ",") + " c"; // écart non signé
const getJSON = async (u) => { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error(u + " " + r.status); return r.json(); };
const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
const ageTxt = (h) => h == null ? "" : h < 1 ? "à l'instant" : h < 24 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;

// ---------------------------------------------------------------- Onglets
let analysesDrawn = false;
document.querySelectorAll("nav button").forEach((b) => b.onclick = () => {
  document.querySelectorAll("nav button").forEach((x) => x.setAttribute("aria-selected", x === b));
  $("tab-carte").hidden = b.dataset.tab !== "carte";
  $("tab-analyses").hidden = b.dataset.tab !== "analyses";
  if (b.dataset.tab === "carte") setTimeout(() => map.invalidateSize(), 0);
  else if (!analysesDrawn) drawAnalyses();
});

// ---------------------------------------------------------------- Carte
const map = L.map("map").setView([46.6, 2.4], 6);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, attribution: "&copy; contributeurs OpenStreetMap · Prix : prix-carburants.gouv.fr",
}).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

let FUELS = [], ST = [], DEPS = {}, NAT = {};
let fuel = localStorage.getItem("fuel") || "Gazole";
let here = null, hereMarker = null;

const fi = () => FUELS.indexOf(fuel);
const priceOf = (s) => s.prix[fi()];
const depMed = (s) => (DEPS[s.dep] && DEPS[s.dep][fuel]) ?? NAT[fuel];
const dev = (s) => (priceOf(s) - depMed(s)) * 100; // centimes par litre

function pill(s) {
  const d = dev(s), cls = d <= -3 ? "cheap" : d >= 3 ? "dear" : "mid";
  return L.divIcon({
    className: "pw", iconSize: null, iconAnchor: [0, 0],
    html: `<div class="pill ${cls}${s.auto ? " auto" : ""}"><b>${eur(priceOf(s))}</b><i>${cts(d, 0)}</i></div>`,
  });
}

const cluster = L.markerClusterGroup({
  chunkedLoading: true, disableClusteringAtZoom: 13, maxClusterRadius: 55, showCoverageOnHover: false,
  iconCreateFunction: (c) => {
    const ms = c.getAllChildMarkers();
    let best = Infinity;
    for (const m of ms) best = Math.min(best, priceOf(m.options.st));
    const size = ms.length < 10 ? 40 : ms.length < 100 ? 46 : 52;
    return L.divIcon({ className: "clw", iconSize: [size, size],
      html: `<div class="cl" style="width:${size}px;height:${size}px"><b>${eur(best, 2)}</b><span>${ms.length} st.</span></div>` });
  },
});
map.addLayer(cluster);

function popup(s) {
  const rows = FUELS.map((f, k) => s.prix[k] == null ? "" :
    `<tr><td>${f}</td><td class="p">${eur(s.prix[k])}</td><td class="muted small">${ageTxt(s.age[k])}</td></tr>`).join("");
  const dest = `${s.lat},${s.lon}`;
  const d = dev(s);
  return `<div class="pop"><b>${esc(s.adresse)}</b><br>${esc(s.cp)} ${esc(s.ville)}${s.auto ? " · autoroute" : ""}${s.h24 ? " · automate 24 h/24" : ""}
    <table>${rows}</table>
    <div class="small" style="margin-top:6px">${fuel} : ${cts(d)} par rapport à la médiane du département
    (${eur(depMed(s))}), soit ${d < 0 ? "une économie" : "un surcoût"} de ${eur(Math.abs(d) * 0.5, 2)} sur un plein de 50 L.</div>
    <div style="margin-top:6px"><a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${dest}">Itinéraire Google Maps</a> ·
    <a target="_blank" rel="noopener" href="https://waze.com/ul?ll=${dest}&navigate=yes">Waze</a></div></div>`;
}

let markers = [];
function redraw() {
  const k = fi(), noAuto = $("noAuto").checked, el = $("pmax"), pmax = +el.value >= +el.max ? Infinity : +el.value;
  markers = ST.filter((s) => s.prix[k] != null && !(noAuto && s.auto) && s.prix[k] <= pmax + 1e-9).map((s) => {
    const m = L.marker([s.lat, s.lon], { icon: pill(s), st: s });
    m.bindPopup(() => popup(s), { maxWidth: 300 });
    return m;
  });
  cluster.clearLayers();
  cluster.addLayers(markers);
  document.querySelectorAll("#fuel button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.f === fuel));
  listNear();
}

function distKm(a, b) {
  const R = 6371, r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function listNear() {
  const ol = $("near");
  ol.innerHTML = "";
  $("nearTitle").hidden = !here;
  if (!here) return;
  const near = markers.map((m) => m.options.st).map((s) => [distKm(here, [s.lat, s.lon]), s]).filter(([d]) => d <= 15)
    .sort((a, b) => priceOf(a[1]) - priceOf(b[1]) || a[0] - b[0]);
  $("nearTitle").textContent = `${near.length} station${near.length > 1 ? "s" : ""} à moins de 15 km, de la moins chère à la plus chère`;
  if (!near.length) { ol.innerHTML = "<li class='muted'>Aucune station à moins de 15 km avec ces filtres.</li>"; return; }
  const worst = Math.max(...near.map(([, s]) => priceOf(s)));
  for (const [d, s] of near) {
    const li = document.createElement("li");
    const save = (worst - priceOf(s)) * 50;
    li.innerHTML = `<b>${eur(priceOf(s))}</b> · ${d.toFixed(1).replace(".", ",")} km<br>
      <span class="small muted">${esc(s.adresse)}, ${esc(s.ville)}${save >= 0.5 ? ` · ${eur(save, 2)} de moins sur 50 L que la plus chère de la liste` : ""}</span>`;
    li.onclick = () => { const m = markers.find((x) => x.options.st === s); cluster.zoomToShowLayer(m, () => m.openPopup()); };
    ol.appendChild(li);
  }
}

function setHere(lat, lon, label) {
  here = [lat, lon];
  if (hereMarker) map.removeLayer(hereMarker);
  hereMarker = L.circleMarker(here, { radius: 8, color: css("--accent"), weight: 3, fillColor: "#fff", fillOpacity: 1 }).addTo(map).bindTooltip(label);
  map.setView(here, 13);
  listNear();
}

$("locate").onclick = () => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition((p) => setHere(p.coords.latitude, p.coords.longitude, "Vous êtes ici"),
    () => alert("Position refusée ou introuvable."), { enableHighAccuracy: true, timeout: 10000 })
  : alert("Géolocalisation indisponible.");

// Recherche d'adresse : géocodage de la Géoplateforme (IGN), gratuit, sans clé
let tS;
const geocode = async (q) => { const r = await fetch("https://data.geopf.fr/geocodage/search?limit=5&q=" + encodeURIComponent(q)); return r.ok ? (await r.json()).features : []; };
function suggest(feats) {
  const ul = $("suggest"); ul.innerHTML = "";
  for (const f of feats) {
    const li = document.createElement("li"); li.textContent = f.properties.label;
    li.onclick = () => { ul.innerHTML = ""; $("q").value = f.properties.label; setHere(f.geometry.coordinates[1], f.geometry.coordinates[0], f.properties.label); };
    ul.appendChild(li);
  }
}
$("q").oninput = (e) => { clearTimeout(tS); const q = e.target.value.trim(); if (q.length < 3) return suggest([]); tS = setTimeout(async () => suggest(await geocode(q)), 300); };
$("search").onsubmit = async (e) => { e.preventDefault(); const f = (await geocode($("q").value.trim()))[0]; if (f) { $("suggest").innerHTML = ""; setHere(f.geometry.coordinates[1], f.geometry.coordinates[0], f.properties.label); } };
$("noAuto").onchange = redraw;

// Curseur « prix max » : bornes = prix min et max du carburant choisi ; tout à droite = pas de filtre
function setupSlider() {
  // Bornes aux centiles 0,5 % et 99,5 % : quelques prix aberrants ne doivent pas écraser l'échelle du curseur
  const k = fi(), v = ST.map((s) => s.prix[k]).filter((x) => x != null).sort((a, b) => a - b);
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  const lo = Math.floor(q(0.005) * 100) / 100, hi = Math.ceil(q(0.995) * 100) / 100;
  const el = $("pmax");
  el.min = lo; el.max = hi; el.step = 0.01; el.value = hi;
  showPmax();
}
function showPmax() {
  const el = $("pmax");
  $("pmaxVal").textContent = +el.value >= +el.max ? "pas de limite" : "≤ " + eur(+el.value, 2);
}
let tP;
$("pmax").oninput = () => { showPmax(); clearTimeout(tP); tP = setTimeout(redraw, 150); };

async function loadLive() {
  const [st, dp] = await Promise.all([getJSON("data/stations.json"), getJSON("data/departements.json")]);
  FUELS = st.carburants; DEPS = dp.departements; NAT = dp.national;
  if (!FUELS.includes(fuel)) fuel = "Gazole";
  const dep = (cp) => { cp = (cp || "").padStart(5, "0"); return cp.startsWith("20") ? (cp < "20200" ? "2A" : "2B") : cp.startsWith("97") ? cp.slice(0, 3) : cp.slice(0, 2); };
  ST = st.rows.map(([id, lat, lon, adresse, ville, cp, auto, h24, prix, age]) => ({ id, lat, lon, adresse, ville, cp, auto, h24, prix, age, dep: dep(cp) }));
  $("fuel").innerHTML = FUELS.map((f) => `<button type="button" data-f="${f}">${f}</button>`).join("");
  document.querySelectorAll("#fuel button").forEach((b) => b.onclick = () => { fuel = b.dataset.f; localStorage.setItem("fuel", fuel); setupSlider(); redraw(); });
  $("nat").innerHTML = FUELS.map((f) => `<div class="tile"><div class="label">${f}, médiane France</div><div class="value">${eur(NAT[f])}</div></div>`).join("");
  setupSlider();
  $("liveMeta").textContent = `${ST.length.toLocaleString("fr-FR")} stations · prix mis à jour le ${new Date(st.maj).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}. Prix de plus de 8 jours écartés.`;
  redraw();
}

// ---------------------------------------------------------------- Analyses
let AN = null;
const SERIES = [["Gazole", "--series-1"], ["E10", "--series-2"], ["SP98", "--series-3"]];
const pts = (obj) => Object.entries(obj).map(([d, v]) => [new Date(d + "T12:00:00"), v]);
const JOURS_C = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];

async function drawAnalyses() {
  if (!AN) AN = await getJSON("data/analyses.json");
  analysesDrawn = true;
  const C = AN.carburants;
  const [d0, d1] = AN.periode.map((d) => new Date(d).toLocaleDateString("fr-FR", { dateStyle: "long" }));
  $("period").textContent = `${AN.releves.toLocaleString("fr-FR")} relevés de prix dans ${AN.stations.toLocaleString("fr-FR")} stations, du ${d0} au ${d1}.`;

  // Chiffres clés (gazole)
  const g = C.Gazole, gp = pts(g.mediane), last = gp[gp.length - 1];
  const yearAgo = gp.find(([d]) => d >= new Date(+last[0] - 365 * 864e5));
  const wd = g.semaine.map((x) => x.mediane), spread = Math.max(...wd) - Math.min(...wd);
  const cheapest = g.semaine[wd.indexOf(Math.min(...wd))].jour;
  const pr = pts(g.prime_autoroute).slice(-30), prime = pr.reduce((a, p) => a + p[1], 0) / pr.length * 100;
  const days = (new Date(AN.periode[1]) - new Date(AN.periode[0])) / 864e5 + 1;
  $("findings").innerHTML = [
    ["Gazole, médiane France", eur(last[1]), yearAgo ? `${cts((last[1] - yearAgo[1]) * 100)} en un an` : ""],
    ["Gain en choisissant le bon jour", eur(spread / 100 * 50, 2), `sur 50 L de gazole (le ${cheapest}, écart ${ctsAbs(spread, 2)}/L)`],
    ["Supplément autoroute, gazole", eur(prime / 100 * 50, 2), `sur 50 L (${cts(prime)}/L, moyenne 30 j)`],
    ["Changements de prix par jour", Math.round(g.changements / days).toLocaleString("fr-FR"), "gazole, toutes stations"],
  ].map(([l, v, d]) => `<div class="tile"><div class="label">${l}</div><div class="value">${v}</div><div class="delta">${d}</div></div>`).join("");

  const opts = Object.keys(C).map((f) => `<option>${f}</option>`).join("");
  $("wdFuel").innerHTML = opts; $("hFuel").innerHTML = opts;
  $("wdFuel").onchange = drawWeek; $("hFuel").onchange = drawHours;
  drawCharts();
}

function drawWeek() {
  const f = $("wdFuel").value || "Gazole", w = AN.carburants[f].semaine;
  barChart($("c-semaine"), {
    cats: JOURS_C, values: w.map((x) => x.mediane), ranges: w.map((x) => [x.q1, x.q3]),
    yFormat: (v) => v.toFixed(2).replace(".", ","),
    tipFormat: (i) => `<b>${w[i].jour}</b> : ${cts(w[i].mediane, 2)}/L<br>25–75 % des semaines : ${cts(w[i].q1, 2)} à ${cts(w[i].q3, 2)}<br>${w[i].n} semaines`,
  });
  const v = w.map((x) => x.mediane), sp = Math.max(...v) - Math.min(...v);
  $("wdNote").innerHTML = `Pour le ${f}, l'écart entre le jour le moins cher (${w[v.indexOf(Math.min(...v))].jour}) et le plus cher (${w[v.indexOf(Math.max(...v))].jour}) est de <b>${ctsAbs(sp, 2)} par litre</b>, soit <b>${eur(sp / 100 * 50, 2)} sur un plein de 50 L</b>. L'effet existe, mais il est négligeable : le choix de la station compte beaucoup plus que celui du jour.`;
}

function drawHours() {
  const f = $("hFuel").value || "Gazole", h = AN.carburants[f].heures_changement;
  barChart($("c-heures"), {
    cats: h.map((_, i) => `${i} h`), values: h, labelEvery: 3, color: "var(--series-1)",
    yFormat: (v) => v.toFixed(0) + " %", tipFormat: (i) => `<b>${i} h – ${i + 1} h</b> : ${h[i].toFixed(1).replace(".", ",")} % des changements`,
  });
}

function drawCharts() {
  if (!AN) return;
  const C = AN.carburants;
  lineChart($("c-prix"), {
    series: SERIES.filter(([f]) => C[f]).map(([f, c]) => ({ name: f, color: css(c), points: pts(C[f].mediane) })),
    yFormat: (v) => v.toFixed(2).replace(".", ",") + " €", tipFormat: (v) => eur(v),
  });
  lineChart($("c-autoroute"), {
    series: SERIES.filter(([f]) => C[f] && Object.keys(C[f].prime_autoroute).length).map(([f, c]) => ({ name: f, color: css(c), points: pts(C[f].prime_autoroute).map(([d, v]) => [d, v * 100]) })),
    yFormat: (v) => v.toFixed(0) + " c", tipFormat: (v) => v.toFixed(1).replace(".", ",") + " c/L", zero: true,
  });
  drawWeek();
  drawHours();
}

let tR;
window.addEventListener("resize", () => { clearTimeout(tR); tR = setTimeout(() => { if (!$("tab-analyses").hidden) drawCharts(); }, 200); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (analysesDrawn) drawCharts(); });

loadLive().catch((e) => { $("liveMeta").textContent = "Erreur de chargement : " + e.message; });

// Lien direct vers un onglet : …/#analyses
if (location.hash === "#analyses") document.querySelector('nav button[data-tab="analyses"]').click();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
