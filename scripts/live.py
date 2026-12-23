"""Prix en direct (flux instantané officiel) -> site/data/stations.json, departements.json, meta.json

Un prix non mis à jour depuis plus de 8 jours est écarté (station probablement fermée ou non renseignée).
"""
import json
import sys
from datetime import datetime, timezone

import pandas as pd

from fluxes import CACHE, FUELS, SITE_DATA, download, parse

MAX_AGE_DAYS = 8
ORDER = ["Gazole", "E10", "SP98", "SP95", "E85", "GPLc"]


def dept(cp: str) -> str:
    cp = (cp or "").zfill(5)
    if cp.startswith("20"):  # Corse : 2A (200xx-201xx) / 2B (202xx-206xx)
        return "2A" if cp < "20200" else "2B"
    return cp[:3] if cp.startswith("97") else cp[:2]


def main() -> int:
    z = download("instantane", CACHE / "instantane.zip", max_age_h=0.25)
    st, px = parse(z)
    now = pd.Timestamp.now(tz="Europe/Paris").tz_localize(None)
    px = px[px.maj > now - pd.Timedelta(days=MAX_AGE_DAYS)]
    px["fuel"] = px.fuel.astype(str).map(FUELS)
    latest = px.sort_values("maj").groupby(["station", "fuel"]).last().reset_index()

    prix = latest.pivot(index="station", columns="fuel", values="prix").reindex(columns=ORDER)
    age_h = ((now - latest.maj).dt.total_seconds() / 3600).round().astype(int)
    age = latest.assign(age=age_h).pivot(index="station", columns="fuel", values="age").reindex(columns=ORDER)

    st = st.set_index("id").join(prix, how="inner").dropna(subset=["lat", "lon"])
    st["dep"] = st.cp.map(dept)
    rows = []
    for sid, r in st.iterrows():
        p = [None if pd.isna(r[f]) else round(float(r[f]), 3) for f in ORDER]
        a = [None if pd.isna(age.at[sid, f]) else int(age.at[sid, f]) for f in ORDER]
        rows.append([int(sid), round(r.lat, 5), round(r.lon, 5), r.adresse.title(), r.ville.title(), r.cp,
                     1 if r["pop"] == "A" else 0, 1 if r.h24 else 0, p, a])

    deps = {}
    for d, g in st.groupby("dep"):
        deps[d] = {f: (round(float(g[f].median()), 3) if g[f].notna().sum() >= 3 else None) for f in ORDER}
        deps[d]["n"] = int(len(g))
    nat = {f: round(float(st[f].median()), 3) for f in ORDER}

    SITE_DATA.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    files = {
        "stations.json": {"maj": stamp, "carburants": ORDER,
                          "champs": ["id", "lat", "lon", "adresse", "ville", "cp", "autoroute", "h24", "prix", "age_h"],
                          "rows": rows},
        "departements.json": {"maj": stamp, "national": nat, "departements": deps},
        "meta.json": {"maj": stamp, "stations": len(rows), "national": nat},
    }
    for name, obj in files.items():
        with open(SITE_DATA / name, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        print(f"écrit : {name} ({(SITE_DATA / name).stat().st_size / 1e6:.2f} Mo)")
    print("médianes nationales :", nat, "|", len(rows), "stations")
    return 0


if __name__ == "__main__":
    sys.exit(main())
