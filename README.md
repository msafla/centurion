# <picture><source srcset="docs/brand/centurion-logo-dark.svg" media="(prefers-color-scheme: dark)"><img src="docs/brand/centurion-logo.svg" alt="CENTURION" width="320"></picture>

**C**ontrôles, **É**chéances, **N**ormes, **T**raçabilité : **U**n **R**egistre **I**ndépendant, **O**uvert, **N**atif

**C**ontrols, **E**vidence, **N**orms & **T**racking: a **U**nified **R**egister, **I**ndependent, **O**pen, **N**ative

[![check](https://github.com/msafla/centurion/actions/workflows/check.yml/badge.svg)](https://github.com/msafla/centurion/actions/workflows/check.yml)
[![release](https://img.shields.io/github/v/release/msafla/centurion)](https://github.com/msafla/centurion/releases)
[![licence](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

CENTURION suit un plan annuel de contrôles cyber et IT, sur votre poste. Il
répond à trois questions simples : quels contrôles tombent cette année, lesquels
ont été faits, et avec quelles preuves. Les données restent sur votre machine,
sans compte, sans SaaS et sans télémétrie.

## English summary

CENTURION is a local-first, single-user app for tracking an annual cyber/IT
control plan: recurring checks, audited completions, evidence, multi-year
trends and CSV/PDF exports. It runs in a hardened Docker container on your
machine, and an optional MCP server lets an AI assistant read the plan, with
every write held for human approval. MIT licensed; documentation in French.

## À qui il s'adresse

- Responsables sécurité (RSSI), contrôle interne, équipes GRC et IT de petites
  et moyennes structures.
- Toute personne qui tient aujourd'hui son plan de contrôles dans un tableur et
  veut une trace fiable des réalisations et des justificatifs.
- Les développeurs qui cherchent un exemple complet et durci d'application
  locale reliée à un assistant IA par MCP.

## Ce que fait l'outil

- **Planifier** : contrôles récurrents (mensuel, trimestriel, semestriel,
  annuel ou dates choisies), générés automatiquement sur l'année.
- **Tracer** : chaque réalisation garde sa date, sa conformité, son commentaire
  et sa référence de preuve. Les corrections sont journalisées.
- **Prouver** : justificatifs joints (PDF, images, texte), conservés avec leur
  empreinte SHA-256.
- **Piloter** : synthèse, tendances sur plusieurs années, couverture des
  clauses de référentiels (ISO 27001, ISAE 3402…), recherche.
- **Partager** : exports CSV et rapport PDF ; import depuis un tableur CSV/XLSX.
- **Protéger** : sauvegardes automatiques et manuelles, restauration encadrée.
- **Brancher une IA** : serveur MCP en lecture seule par défaut. Une IA peut
  proposer une modification, mais rien ne change sans votre approbation dans
  l'interface. Un *Code Mode* optionnel permet à l'IA d'enchaîner plusieurs
  lectures dans un script isolé.

Les exemples ISO 27001 et ISAE 3402 illustrent le suivi ; ils ne constituent ni
une évaluation de conformité ni une opinion d'assurance.

## Captures d'écran

![Synthèse](docs/screenshots/synthese.png)
![Plan annuel](docs/screenshots/plan-annuel.png)
![Tendances](docs/screenshots/tendances.png)

## Démarrer en deux minutes

Prérequis : Linux et Docker.

```bash
git clone https://github.com/msafla/centurion.git
cd centurion
docker compose up -d --build
```

Ouvrez <http://127.0.0.1:4317>. L'application n'écoute que sur votre machine ;
aucun accès réseau n'est nécessaire une fois l'image construite.

Pour brancher un assistant IA (Claude Code, Claude Desktop, Codex…) :

```bash
claude mcp add --transport stdio centurion -- \
  docker exec -i centurion /nodejs/bin/node dist/mcp/server.js
```

**Attention** : les données lues par un assistant IA peuvent être transmises
par cet assistant à son fournisseur de modèle.

## Documentation

| Document | Pour qui | Contenu |
| --- | --- | --- |
| [Notice d'utilisation](docs/NOTICE.md) ([version web](docs/notice.html)) | Utilisateurs | Tour des écrans, usages du quotidien |
| [Notice de l'API](docs/API.md) | Intégrateurs, scripts | Appeler l'API HTTP locale : règles, exemples, référence des routes |
| [Serveur MCP](docs/MCP.md) | Utilisateurs d'assistants IA | Outils, permissions, approbations, Code Mode |
| [Maintenance](docs/MAINTENANCE.md) | Mainteneurs, contributeurs | Architecture, développement, tests, Docker, CI, publication |
| [Contribuer](CONTRIBUTING.md) | Contributeurs | Règles et vérifications avant une pull request |
| [Sécurité](SECURITY.md) | Tous | Modèle de menace, signalement privé de vulnérabilité |
| [Historique](CHANGELOG.md) | Tous | Évolutions par version |

## Limites assumées

- Mono-utilisateur : pas de comptes, pas de SSO, pas de rôles.
- Le journal d'audit trace les modifications mais n'est pas infalsifiable ; il
  n'a pas valeur de preuve pour un auditeur.
- Pas de suivi automatique des retards ni de chiffrement applicatif.
- Linux via Docker uniquement.
- Projet maintenu par une seule personne, sans support garanti.

Pour un outil GRC multi-utilisateur complet, des projets open source comme
CISO Assistant (intuitem) ou eramba couvrent un périmètre plus large. CENTURION
se limite volontairement au plan annuel de contrôles et se lit en un
après-midi : reprenez le code et adaptez-le si votre besoin est proche.

## Licence

Code sous licence MIT ([`LICENSE`](LICENSE)). Police Poppins sous SIL Open Font
License 1.1 ([`licences/Poppins-OFL.txt`](licences/Poppins-OFL.txt)).
