# CENTURION — guide de maintenance

Ce document s'adresse à qui maintient, modifie ou reprend CENTURION. Pour
l'usage de l'application, voir la [notice](NOTICE.md) ; pour l'API HTTP, la
[notice de l'API](API.md) ; pour l'adaptateur IA, [MCP.md](MCP.md).

## 1. Architecture

Un seul processus Node possède la base SQLite et les fichiers de l'instance.
Tout le reste passe par lui.

```text
Navigateur ──HTTP──▶ Fastify (src/server) ──▶ SQLite (better-sqlite3)
                         ▲   │                 + fichiers de l'instance
                         │   └─ sert l'UI compilée (dist/web)
Hôte IA ──stdio──▶ adaptateur MCP (src/mcp)
                   POST /internal/mcp/dispatch + jeton local
```

- **Backend** (`src/server`) : API Fastify sous `/api`, garde navigateur
  (`Host`, `Origin`, `X-Centurion-Request`), domaine métier, sauvegardes,
  imports, rapports PDF/CSV, dispatch MCP interne.
- **Interface** (`src/web`) : React 19 + Vite, composants shadcn/Radix,
  Tailwind. Aucune ressource externe (police locale, pas de CDN).
- **Schémas partagés** (`src/shared/schemas.ts`) : schémas zod utilisés par l'API,
  l'UI et l'adaptateur MCP. Toute entrée est validée en mode strict.
- **Adaptateur MCP** (`src/mcp`) : processus stdio séparé, sans accès SQLite. Il
  relaie des opérations bornées au backend, qui revalide tout.

### Arborescence

| Chemin | Rôle |
| --- | --- |
| `src/server/index.ts` | Démarrage : verrou d'instance, reprise de restauration, migrations, écoute |
| `src/server/app.ts` | Construction de l'application Fastify et enregistrement des routes |
| `src/server/config.ts` | Configuration (mode, hôtes et origines autorisés, répertoire de données) |
| `src/server/http/` | Gardes navigateur, erreurs typées, en-têtes de sécurité, filtres |
| `src/server/routes/` | Une route Fastify par domaine (plans, contrôles, occurrences…) |
| `src/server/domain/` | Logique métier : planification, réalisations, synthèses, clauses |
| `src/server/db/` | Connexion SQLite, migrations SQL (`migrations/00N_*.sql`), audit |
| `src/server/backups/` | Sauvegarde, catalogue, restauration et reprise après arrêt |
| `src/server/imports/` | Import CSV/XLSX : téléversement, contrôle du ZIP, aperçu, application |
| `src/server/reports/` | Rapport PDF (composants pdfcn intégrés) et export CSV |
| `src/server/mcp/` | Politique MCP, allowlist, limites, propositions à approuver |
| `src/server/storage/` | Verrou d'instance, chemins privés, fichiers runtime, porte d'opérations |
| `src/mcp/catalog.ts` | Les 13 opérations MCP (entrée, sortie, limite), décrites une fois |
| `src/mcp/tools.ts` | Mode MCP par défaut : un outil par opération |
| `src/mcp/code-mode/` | Code Mode : `search_api`, `execute`, sandbox QuickJS en worker |
| `scripts/` | Développement, démo, captures, diagnostic, healthcheck Docker |
| `tests/` | `unit`, `integration`, `security`, `mcp` (Vitest) et `e2e` (Playwright) |
| `docs/process/` | Historique de conception : specs, plans, revues, journal d'exécution |

### Données d'une instance

Le répertoire de données vaut `CENTURION_DATA_DIR`, ou par défaut
`~/.local/share/centurion` (Linux). Dans Docker : `/data/app`, dans le volume
`centurion-data`.

| Élément | Contenu |
| --- | --- |
| `centurion.sqlite` (+ `-wal`, `-shm`) | Base de l'application |
| `backups/` | Sauvegardes `<uuid>.sqlite` et manifestes `<uuid>.json` |
| `evidence/` | Justificatifs, nommés `<uuid>.bin`, hash SHA-256 en base |
| `imports/`, `exports/` | Fichiers temporaires, nettoyés au démarrage et périodiquement |
| `runtime/backend.json`, `runtime/mcp-token` | Origine, epoch, politique MCP et jeton (droits `0600`) |
| `restore-journal.json` | Journal de restauration en cours, lu au démarrage |
| `<dataDir>.lock` | Verrou exclusif, à côté du répertoire : une seule instance à la fois |

Ne jamais versionner ces fichiers (le `.gitignore` les exclut).

### Variables d'environnement

| Variable | Effet |
| --- | --- |
| `CENTURION_DATA_DIR` | Répertoire de données |
| `CENTURION_LISTEN_HOST` | `127.0.0.1` (défaut) ou `0.0.0.0` (conteneur uniquement) |
| `CENTURION_DEMO=1` | Mode démo (utilisé par `npm run dev:demo`) |
| `CENTURION_DEV=1` / `NODE_ENV=development` | Mode développement (origine Vite `:5173` autorisée) |
| `CENTURION_MCP_MODE` | Adaptateur MCP : `tools` (défaut) ou `code` |
| `CENTURION_PUBLIC_URL` | Origine publique (défaut `http://127.0.0.1:4317`) ; hors bouclage : `https://` et authentification obligatoires |
| `CENTURION_TRUST_PROXY=1` | Faire confiance à `X-Forwarded-*` (derrière un reverse proxy) |
| `CENTURION_AUTH_PROVIDERS` | `ldap`, `oidc`, `ldap,oidc` ; vide = mode local sans connexion |
| `CENTURION_LDAP_*`, `CENTURION_OIDC_*`, `CENTURION_SESSION_*` | Voir [AUTH.md](AUTH.md#7-référence-des-variables) |

Le port (`4317`) est fixe. L'origine de bouclage `http://127.0.0.1:4317` reste
toujours acceptée (healthcheck, adaptateur MCP).

### Authentification

- `src/server/auth/` : configuration (`config.ts`), stockage des utilisateurs,
  sessions et jetons (`store.ts`, fichier `auth.sqlite` séparé des données
  métier et des sauvegardes), LDAP (`ldap.ts`), OIDC (`oidc.ts`), hook
  d'identité, contrôle des rôles et routes `/api/auth/*` (`plugin.ts`).
- Le rôle exigé par une route vient de `requiredRole()` dans `plugin.ts` :
  lecture → lecteur, écriture → éditeur, `/api/backups*`, `PUT /api/mcp-policy`
  et `/api/auth/users*` → administrateur. Une nouvelle route d'administration
  doit y être ajoutée.
- L'auteur de chaque événement d'audit vient d'un `AsyncLocalStorage`
  (`actorContext` dans `context.ts`), posé par le hook d'identité.

### Versionnage de l'API

Les routes sont déclarées une fois sous `/api/...`. `rewriteUrl`
(`src/server/http/versioning.ts`) fait servir `/api/v1/...` par ces routes ;
l'ancien préfixe reçoit `Deprecation` et `Link`. Pour une v2 incompatible,
déclarer les routes modifiées sous `/api/v2/...` et garder v1 tant qu'elle est
annoncée.

## 2. Environnement de développement

Prérequis : Linux, Node.js 24 LTS (`>=24 <25`), npm 11. `.npmrc` active
`engine-strict` et `save-exact` : une autre version majeure de Node refuse
l'installation, et les dépendances sont épinglées.

Sans Node 24 sur le poste, travailler dans l'image de build :

```bash
docker run --rm -it -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD":/app -w /app node:24-trixie-slim bash
```

Commandes courantes :

```bash
npm ci
npm run dev          # backend + Vite sur http://127.0.0.1:5173
npm run dev:demo     # démo reproductible : data/demo, horloge fixe 2028-04-15, plan 2028
npm run demo:reset -- --confirm   # remet la démo à zéro (refuse hors data/demo ou si une instance tourne)
npm run build        # typecheck, UI (Vite) puis API et adaptateur MCP (esbuild) dans dist/
npm run start        # UI compilée + API sur http://127.0.0.1:4317
npm run diagnose     # état de l'instance locale
npm run capture      # régénère docs/screenshots à partir de la démo
```

`build:api` produit trois points d'entrée : `dist/server/index.js`,
`dist/mcp/server.js` et `dist/mcp/code-mode/sandbox-worker.js`. Le worker doit
rester un point d'entrée séparé : le Code Mode le lance dans un `worker_thread`.

## 3. Qualité et tests

```bash
npm run check        # typecheck + lint (Biome) + tests unit/integration/security/mcp
npm run test:e2e     # Playwright Chromium contre un build de production
npm run audit:deps   # npm audit --omit=dev --audit-level=high (réseau requis)
npm run format       # formatage Biome
```

- `tests/unit` : fonctions pures (dates, planification, sanitisation…).
- `tests/integration` : application Fastify complète via `app.inject()`, base
  SQLite temporaire.
- `tests/security` : gardes navigateur, en-têtes, refus cross-site.
- `tests/mcp` : politique, stdio (modes `tools` et `code`), sandbox, propositions.
- `tests/e2e` : 9 scénarios navigateur. Ils réécrivent
  `docs/presentation/assets/*.png` : restaurer ces fichiers avant de committer
  (`git checkout -- docs/presentation/assets`).

Règle du projet : tout changement de comportement est accompagné d'un test.

## 4. Base de données et migrations

- SQLite en WAL via `better-sqlite3`. Version de schéma courante :
  `CURRENT_SCHEMA_VERSION` dans `src/server/db/migrate.ts` (3).
- Ajouter une migration : créer `src/server/db/migrations/00N_nom.sql`,
  incrémenter `CURRENT_SCHEMA_VERSION`, ajouter un test d'intégration qui part
  d'une base au schéma précédent. `scripts/copy-assets.mjs` copie les fichiers
  SQL dans `dist/`.
- Une sauvegarde d'un schéma plus récent que l'application est refusée à la
  restauration (`422`).
- Toute modification métier écrit un événement d'audit (avant/après) dans la
  même transaction.

## 5. Image Docker

- Build en deux étapes : `node:24-trixie-slim` (compilation, `npm prune
  --omit=dev`), puis `gcr.io/distroless/nodejs24-debian13:nonroot`.
- Exécution non-root (UID 65532), sans shell ni gestionnaire de paquets ;
  fichiers applicatifs appartenant à root et non inscriptibles ; seul `/data`
  appartient à l'utilisateur de l'application.
- Images de base épinglées par digest ; Dependabot (`.github/dependabot.yml`)
  propose les mises à jour des images, des actions et des paquets npm.
- `compose.yaml` utilise l'image publiée (`ghcr.io/msafla/centurion`) ;
  `compose.build.yaml` la remplace par un build local. `deploy/compose.public.yaml`
  sert CENTURION derrière Caddy en HTTPS.
- `compose.yaml` : système de fichiers en lecture seule, `tmpfs /tmp`,
  `cap_drop: [ALL]`, `no-new-privileges`, `pids_limit: 128`, `mem_limit: 512m`,
  port publié sur `127.0.0.1` seulement.
- `HEALTHCHECK` : `scripts/healthcheck.mjs` appelle `GET /health`.

Diagnostic d'un conteneur (pas de shell dans l'image) :

```bash
docker logs centurion
docker inspect -f '{{.State.Health.Status}}' centurion
curl -H 'Host: 127.0.0.1:4317' http://127.0.0.1:4317/health
```

Sauvegarder le volume hors de Docker :

```bash
docker run --rm -v centurion-data:/data -v "$PWD":/out debian:trixie-slim \
  tar czf /out/centurion-data.tgz -C /data .
```

Préférer toutefois les sauvegardes de l'application (cohérentes, cataloguées) :
`POST /api/backups` ou Paramètres → Sauvegardes.

## 6. Intégration continue

`.github/workflows/check.yml`, à chaque push et pull request :

| Job | Étapes |
| --- | --- |
| `check` | `npm ci`, `npm run check`, `npm run build` |
| `e2e` | build puis les scénarios Playwright Chromium, dont `full-tour` qui exerce chaque fonction de l'interface |
| `docker` | build de l'image, scan Trivy bloquant (HIGH/CRITICAL corrigeables, secrets), refus d'une URL publique sans authentification, conteneur durci, `/health`, utilisateur non-root, healthcheck, tests MCP stdio (modes `tools` et `code`) |

`.github/workflows/release.yml` se déclenche sur un tag `v*.*.*` :

| Job | Étapes |
| --- | --- |
| `verify` | tag = version de `package.json`, check, build, audit |
| `image` | image amd64 scannée par Trivy (bloquant), puis image amd64 + arm64 poussée sur GHCR avec SBOM et provenance SLSA (`mode=max`), signature cosign sans clé, attestation GitHub, vérification de la signature, SBOM CycloneDX |
| `release` | notes du `CHANGELOG.md`, puis `scripts/release-assets.sh` : `compose.yaml` et `compose.public.yaml` épinglés sur le digest, exemple d'environnement, SBOM, commandes de vérification |

Toutes les actions sont épinglées par SHA de commit.

Au premier push, le paquet GHCR est **privé** : dans GitHub, *Packages →
centurion → Package settings → Change visibility → Public*, une seule fois.

Vérifier une image publiée :

```bash
cosign verify ghcr.io/msafla/centurion@sha256:<digest> \
  --certificate-identity https://github.com/msafla/centurion/.github/workflows/release.yml@refs/tags/vX.Y.Z \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
gh attestation verify oci://ghcr.io/msafla/centurion@sha256:<digest> --repo msafla/centurion
docker buildx imagetools inspect ghcr.io/msafla/centurion:X.Y.Z --format '{{ json .SBOM }}'
```

## 7. Publier une version

1. `npm version --no-git-tag-version <x.y.z>` (met à jour `package.json` et
   `package-lock.json`).
2. Dans `CHANGELOG.md`, renommer `[Non publié]` en `[x.y.z] - AAAA-MM-JJ`,
   ouvrir une nouvelle section `[Non publié]` vide et ajouter le lien de
   comparaison en bas du fichier.
3. Vérifier : `npm run check`, `npm run build`, `npm run test:e2e`,
   `npm run audit:deps`, build Docker.
4. Committer, pousser `main`, puis le tag annoté :
   `git tag -a vx.y.z -m "CENTURION vx.y.z" && git push origin vx.y.z`.
5. Suivre le workflow `release` : l'image paraît sur GHCR, puis la release avec
   les notes du changelog et le `compose.yaml` épinglé.

Ne jamais déplacer un tag déjà publié : corriger par une version suivante.

## 8. Dépendances

- Versions exactes (`save-exact`) ; mettre à jour une dépendance à la fois,
  puis lancer toute la chaîne de vérification.
- `npm run audit:deps` bloque sur les vulnérabilités hautes et critiques en
  production. Avis connu : sévérité modérée dans la chaîne d'`exceljs` 4.4.0
  (`archiver`, `glob`, `uuid`), sans correctif compatible publié.
- Dépendances natives ou WebAssembly à surveiller lors d'une montée de Node :
  `better-sqlite3` (binaire précompilé) et QuickJS
  (`quickjs-emscripten-core`, `@jitl/quickjs-wasmfile-release-sync`).
- Inventaire et licences : [DEPENDENCIES.md](DEPENDENCIES.md).

## 9. Sécurité : points à préserver

- Gardes navigateur dans `src/server/http/guards.ts` : `Host` autorisé, refus
  `Sec-Fetch-Site: cross-site` (sauf navigation de premier niveau vers une page
  de l'application), `Origin` canonique et `X-Centurion-Request: 1` pour toute
  mutation en session. Une requête `Authorization: Bearer` en est dispensée,
  car un jeton n'est pas un identifiant ambiant. En mode local, ces gardes ne
  protègent pas contre un autre processus local.
- Authentification : `ldap://` en clair refusé, mot de passe LDAP vide refusé
  (bind anonyme), filtres échappés (RFC 4515), OIDC avec PKCE, `state`,
  `nonce` et `email_verified`. Sessions et jetons ne sont stockés que hachés.
  Une URL publique hors bouclage exige HTTPS et authentification.
- Le dispatch MCP interne n'est accessible qu'avec le jeton de `runtime/` et
  un contexte privé `AsyncLocalStorage` que rien ne peut forger depuis HTTP.
- Les routes d'approbation des propositions MCP et de politique MCP ne sont
  jamais dispatchables par MCP.
- Code Mode : le code de l'IA ne s'exécute que dans QuickJS/WebAssembly, dans
  un worker terminé à l'échéance. Ne jamais remplacer ce sandbox par `node:vm`,
  qui n'est pas une frontière de sécurité.
- Les noms de fichiers téléversés sont assainis à l'écriture et au
  téléchargement ; les justificatifs sont stockés sous un nom aléatoire.
- Signalement des vulnérabilités : [SECURITY.md](../SECURITY.md).

## 10. Dépannage

| Symptôme | Cause probable | Action |
| --- | --- | --- |
| `npm ci` : `notsup Required: {"node":">=24 <25"}` | Mauvaise version de Node | Node 24, ou l'image `node:24-trixie-slim` |
| Démarrage refusé, verrou présent | Une autre instance utilise le même répertoire | Arrêter l'autre instance ; ne pas supprimer le verrou à la main si elle tourne |
| `403 host_not_allowed` | En-tête `Host` différent de `127.0.0.1:4317` | Passer par `http://127.0.0.1:4317` |
| `503 maintenance_in_progress` | Restauration en cours | Réessayer quelques secondes plus tard |
| Adaptateur MCP : `backend_unavailable` | Backend arrêté ou `runtime/` illisible | Démarrer le backend, vérifier `CENTURION_DATA_DIR` |
| Code Mode : `execution_failed` / `timeout` | Script trop long, boucle, trop d'appels | Réduire le travail par exécution |
| Captures modifiées après `test:e2e` | Les scénarios réécrivent les images de présentation | `git checkout -- docs/presentation/assets` |
