"""Téléchargement et lecture des flux officiels « Prix des carburants » (donnees.roulez-eco.fr).

Flux utilisés :
- annee/AAAA : tous les changements de prix d'une année (archive officielle)
- instantane : état courant de chaque point de vente (mis à jour en continu)
Le XML est en ISO-8859-1 ; les coordonnées sont en degrés x 100 000.
"""
import io
import time
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

try:  # réseau d'entreprise à inspection TLS : magasin de certificats du système
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass
import pandas as pd  # noqa: E402
import requests  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "cache"
SITE_DATA = ROOT / "site" / "data"
BASE = "https://donnees.roulez-eco.fr/opendata"
FUELS = {"1": "Gazole", "2": "SP95", "3": "E85", "4": "GPLc", "5": "E10", "6": "SP98"}


def download(path: str, dest: Path, max_age_h: float) -> Path:
    if dest.exists() and time.time() - dest.stat().st_mtime < max_age_h * 3600:
        return dest
    CACHE.mkdir(exist_ok=True)
    r = requests.get(f"{BASE}/{path}", timeout=900, headers={"User-Agent": "observatoire-carburants (projet perso)"})
    r.raise_for_status()
    if r.content[:2] != b"PK":
        raise RuntimeError(f"{path} : réponse inattendue ({r.headers.get('content-type')})")
    tmp = dest.with_suffix(".part")
    tmp.write_bytes(r.content)
    tmp.replace(dest)
    print(f"téléchargé : {path} ({len(r.content) / 1e6:.1f} Mo)")
    return dest


def _xml_stream(zip_path: Path):
    z = zipfile.ZipFile(zip_path)
    return z.open(z.namelist()[0])


def parse(zip_path: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Retourne (stations, prix). prix = une ligne par relevé : station, carburant, date de mise à jour, valeur."""
    stations, prices = [], []
    for _, el in ET.iterparse(_xml_stream(zip_path), events=("end",)):
        if el.tag != "pdv":
            continue
        sid = int(el.get("id"))
        lat, lon = el.get("latitude"), el.get("longitude")
        ruptures = [r.get("nom") for r in el.findall("rupture")]
        stations.append({
            "id": sid,
            "lat": float(lat) / 1e5 if lat else None, "lon": float(lon) / 1e5 if lon else None,
            "cp": el.get("cp"), "pop": el.get("pop"),  # R = route, A = autoroute
            "adresse": (el.findtext("adresse") or "").strip(), "ville": (el.findtext("ville") or "").strip(),
            "h24": el.find("horaires") is not None and el.find("horaires").get("automate-24-24") == "1",
            "ruptures": ",".join(r for r in ruptures if r),
        })
        for p in el.findall("prix"):
            v, maj, fid = p.get("valeur"), p.get("maj"), p.get("id")
            if v and maj and fid in FUELS:
                prices.append((sid, int(fid), maj, float(v)))
        el.clear()
    st = pd.DataFrame(stations).drop_duplicates("id", keep="last")
    px = pd.DataFrame(prices, columns=["station", "fuel", "maj", "prix"])
    px["maj"] = pd.to_datetime(px.maj, format="mixed", errors="coerce")
    px["prix"] = px.prix.where(px.prix < 10, px.prix / 1000)  # anciennes archives : prix en millièmes d'euro
    px = px.dropna().drop_duplicates()
    px = px[(px.prix > 0.3) & (px.prix < 4)]  # garde-fou contre les saisies aberrantes
    return st, px.astype({"station": "int32", "fuel": "int8", "prix": "float32"})
