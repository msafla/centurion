# Contribuer à CENTURION

*English speakers: issues and pull requests in English are welcome.*

CENTURION est maintenu par une seule personne, sans support garanti. Les
contributions restent bienvenues, surtout les corrections de bugs, les
améliorations de sécurité et de documentation.

## Avant de commencer

- Une vulnérabilité se signale en privé, jamais dans une issue publique : voir
  [`SECURITY.md`](SECURITY.md).
- Pour une évolution importante, ouvrez d'abord une issue pour en discuter. Le
  périmètre est volontairement réduit (voir « Limites et hors périmètre » dans
  le [README](README.md)) : un transport MCP réseau, ou une écriture par IA sans
  approbation humaine, ne seront pas acceptés sans discussion préalable.
- Vous travaillez avec un agent de code ? [`AGENTS.md`](AGENTS.md) décrit la
  carte du dépôt, les commandes et les règles à respecter.

## Environnement

Prérequis : Linux, Node.js 24 LTS (`>=24 <25`) et npm 11. Le fichier `.npmrc`
active `engine-strict` : une autre version de Node refuse l'installation.

```bash
npm ci
npm run dev:demo     # démo reproductible sur http://127.0.0.1:5173
```

## Avant d'ouvrir une pull request

```bash
npm run check        # typecheck + lint + tests
npm run build
npm run test:e2e     # après npx playwright install chromium
```

- Ajoutez ou adaptez un test pour tout changement de comportement.
- Formatez avec `npm run format` (Biome).
- Messages de commit au format [Conventional Commits](https://www.conventionalcommits.org/fr/)
  (`feat:`, `fix:`, `docs:`, `ci:`…).
- Ajoutez une ligne dans la section `[Non publié]` de
  [`CHANGELOG.md`](CHANGELOG.md) si le changement concerne les utilisateurs.
- N'ajoutez jamais de données d'instance (base SQLite, sauvegardes,
  justificatifs, jeton MCP) au dépôt.

## Publier une version (mainteneur)

1. Mettre à jour `version` dans `package.json` et `package-lock.json`
   (`npm version --no-git-tag-version <x.y.z>`).
2. Renommer la section `[Non publié]` du `CHANGELOG.md` en `[x.y.z] - AAAA-MM-JJ`.
3. Committer, puis pousser un tag annoté `vx.y.z` : le workflow
   `.github/workflows/release.yml` vérifie que le tag correspond à
   `package.json`, relance les contrôles et publie la release GitHub avec les
   notes du changelog.

## Licence

En contribuant, vous acceptez que votre contribution soit publiée sous la
licence MIT du projet.
