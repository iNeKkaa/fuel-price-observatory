# Observatoire des carburants

Prix des carburants en direct dans toutes les stations de France, et analyses sur deux ans d'historique officiel.

**Site** : https://inekkaa.github.io/observatoire-carburants/

## Ce que montre le site

- **Carte en direct** : prix au litre de chaque station, écart à la médiane du département, stations les moins
  chères autour de soi (géolocalisation ou adresse), économie sur un plein de 50 L.
- **Analyses** (deux années glissantes, environ 10 millions de relevés) :
  - prix médian national par carburant ;
  - effet du jour de la semaine (résultat : il existe mais vaut moins de 0,15 c/L, soit quelques centimes par plein) ;
  - supplément autoroute (environ 10 à 25 c/L selon le carburant et la période) ;
  - heures auxquelles les stations changent leurs prix.

## Données

Flux officiels « Prix des carburants » (prix-carburants.gouv.fr, arrêté du 12 décembre 2006), via
`donnees.roulez-eco.fr/opendata` : archives annuelles (`annee/AAAA`) et flux instantané (`instantane`).
Licence Ouverte. Géocodage : Géoplateforme IGN. Fond de carte : © contributeurs OpenStreetMap.

## Méthode

Voir l'en-tête de `scripts/analyze.py` et l'encadré « Méthode » du site. En bref : panel quotidien par station
(dernier prix du jour, prolongé au plus 7 jours), médiane des stations actives, effet du jour de la semaine
mesuré après retrait de la tendance (moyenne mobile centrée sur 7 jours, station par station).

## Mise à jour

`.github/workflows/update.yml` tourne toutes les 30 minutes : prix en direct à chaque passage, analyses une fois
par jour. Les données ne sont pas commitées ; le site est publié par GitHub Pages (source : GitHub Actions).

## Reproduire

```bash
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt   # .venv/bin/pip sous Linux
cd scripts
python analyze.py   # télécharge et lit les archives annuelles (~2 min), écrit site/data/analyses.json
python live.py      # prix en direct, écrit site/data/stations.json, departements.json, meta.json
cd .. && python -m http.server -d site 8000
```
