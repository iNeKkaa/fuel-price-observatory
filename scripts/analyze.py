"""Analyses historiques à partir des archives annuelles officielles -> site/data/analyses.json

Méthode (à défendre) :
- Panel quotidien : pour chaque station et carburant, dernier prix connu de chaque jour, prolongé au plus
  7 jours sans nouveau relevé (au-delà, la station est jugée inactive ce jour-là).
- Prix national du jour : médiane des stations actives (robuste aux saisies aberrantes).
- Effet du jour de la semaine : écart de chaque prix à la moyenne mobile centrée sur 7 jours de la même
  station (retire la tendance) ; moyenne des stations pour chaque jour ; puis médiane et quartiles
  sur l'ensemble des semaines. Unité : centime d'euro par litre.
- Heures de changement : uniquement les relevés où le prix change vraiment par rapport au précédent.
"""
import json
import sys

import numpy as np
import pandas as pd

from fluxes import CACHE, FUELS, SITE_DATA, download, parse

MAIN = ["Gazole", "E10", "SP98", "SP95", "E85", "GPLc"]
JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"]


def load_year(y: int, current: bool) -> tuple[pd.DataFrame, pd.DataFrame]:
    pq, sq = CACHE / f"prix-{y}.parquet", CACHE / f"stations-{y}.parquet"
    z = CACHE / f"annee-{y}.zip"
    if not current and pq.exists() and sq.exists():  # année close : l'archive ne change plus
        return pd.read_parquet(sq), pd.read_parquet(pq)
    z = download(f"annee/{y}", z, max_age_h=20 if current else 1e9)
    if not (pq.exists() and pq.stat().st_mtime >= z.stat().st_mtime):
        st, px = parse(z)
        px.to_parquet(pq)
        st.to_parquet(sq)
    return pd.read_parquet(sq), pd.read_parquet(pq)


def daily_panel(px: pd.DataFrame) -> pd.DataFrame:
    """Jours x stations : dernier prix du jour, prolongé au plus 7 jours."""
    d = px.assign(jour=px.maj.dt.normalize()).sort_values("maj")
    last = d.groupby(["jour", "station"]).prix.last().unstack()
    full = pd.date_range(last.index.min(), last.index.max(), freq="D")
    return last.reindex(full).ffill(limit=7)


def r3(x):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), 3)


def main() -> int:
    this_year = pd.Timestamp.now().year
    st_parts, px_parts = [], []
    for y in (this_year - 1, this_year):  # deux années glissantes
        st, px = load_year(y, current=(y == this_year))
        st_parts.append(st)
        px_parts.append(px)
    stations = pd.concat(st_parts).drop_duplicates("id", keep="last").set_index("id")
    px = pd.concat(px_parts, ignore_index=True)
    autoroute = set(stations.index[stations["pop"] == "A"])
    print(f"{len(px):,} relevés, {px.station.nunique():,} stations, du {px.maj.min():%d/%m/%Y} au {px.maj.max():%d/%m/%Y}")

    out = {"periode": [f"{px.maj.min():%Y-%m-%d}", f"{px.maj.max():%Y-%m-%d}"], "releves": int(len(px)),
           "stations": int(px.station.nunique()), "carburants": {}}
    dates = None
    for fid, name in FUELS.items():
        if name not in MAIN:
            continue
        p = px[px.fuel == int(fid)]
        panel = daily_panel(p)
        dates = panel.index if dates is None else dates.union(panel.index)
        n_active = panel.notna().sum(axis=1)
        med = panel.median(axis=1).where(n_active >= 50)
        a_cols = [c for c in panel.columns if c in autoroute]
        r_cols = [c for c in panel.columns if c not in autoroute]
        prime = (panel[a_cols].median(axis=1) - panel[r_cols].median(axis=1)).where(panel[a_cols].notna().sum(axis=1) >= 20)

        # Effet jour de la semaine (centimes/L)
        dev = (panel - panel.rolling(7, center=True, min_periods=7).mean()) * 100
        daily_dev = dev.mean(axis=1).dropna()
        wd = pd.DataFrame({"dev": daily_dev, "wd": daily_dev.index.dayofweek})
        semaine = [{"jour": JOURS[k], "mediane": r3(g.dev.median()), "q1": r3(g.dev.quantile(.25)),
                    "q3": r3(g.dev.quantile(.75)), "n": int(len(g))} for k, g in wd.groupby("wd")]

        # Heures et jours des vrais changements de prix
        s = p.sort_values(["station", "maj"])
        changed = s.prix.ne(s.groupby("station").prix.shift())
        first = s.station.ne(s.station.shift())
        ch = s[changed & ~first]
        heures = (ch.maj.dt.hour.value_counts(normalize=True).reindex(range(24), fill_value=0) * 100).round(2)
        jours_ch = (ch.maj.dt.day_of_week.value_counts(normalize=True).reindex(range(7), fill_value=0) * 100).round(2)
        hausse = (ch.prix.values > s.prix.shift()[changed & ~first].values)

        out["carburants"][name] = {
            "mediane": {f"{d:%Y-%m-%d}": r3(v) for d, v in med.dropna().items()},
            "prime_autoroute": {f"{d:%Y-%m-%d}": r3(v) for d, v in prime.dropna().items()},
            "semaine": semaine,
            "heures_changement": heures.tolist(),
            "jours_changement": jours_ch.tolist(),
            "changements": int(len(ch)), "part_hausses": r3(hausse.mean()),
            "stations_actives_dernier_jour": int(n_active.iloc[-1]),
        }
        last = med.dropna()
        pr = prime.dropna()
        pr_txt = f"{pr.iloc[-1] * 100:.1f} c" if len(pr) else "n.d."
        print(f"{name:7s} médiane {last.iloc[-1]:.3f} €  ({len(ch):,} changements, prime autoroute {pr_txt})  semaine: " +
              " ".join(f"{x['jour'][:2]} {x['mediane']:+.2f}" for x in semaine))

    SITE_DATA.mkdir(parents=True, exist_ok=True)
    with open(SITE_DATA / "analyses.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"écrit : analyses.json ({(SITE_DATA / 'analyses.json').stat().st_size / 1e6:.2f} Mo)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
