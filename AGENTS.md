# AGENTS.md — travailler sur CENTURION avec un agent de code

Ce fichier s'adresse aux agents de code (Claude Code, Codex, Mistral Vibe,
Cursor…) et aux personnes qui adaptent CENTURION à leur contexte. Il dit où
sont les choses, comment vérifier un changement, et quelles règles ne doivent
jamais être cassées. La documentation utilisateur est dans `docs/` ; ce
fichier ne la remplace pas.

## En bref

CENTURION suit un plan annuel de contrôles cyber et IT : plans, contrôles,
occurrences générées par un planning, réalisations (FAIT, conformité, preuve),
justificatifs, clauses, référentiels, synthèse, tendances, exports CSV/PDF,
sauvegardes. Il est auto-hébergé (Docker), mono-utilisateur par défaut, avec
connexion LDAP/OIDC, rôles et jetons d'API en option.

Trois façons d'agir, qui doivent rester **équivalentes** :

1. l'interface web (React) ;
2. l'API REST versionnée `/api/v1` ;
3. le serveur MCP en Code Mode (`search_api` + `execute`), dont les écritures
   sont des propositions approuvées par une personne.

Toute nouvelle fonction se livre sur les trois, ou explique pourquoi non.

## Stack

- Node 24 (`engines: >=24 <25`, `engine-strict`), TypeScript strict, ESM.
- Serveur : Fastify 5, SQLite via better-sqlite3 (synchrone), zod 4.
- Web : React 19, Vite, Tailwind v4, composants shadcn dans
  `src/web/components/ui`.
- MCP : `@modelcontextprotocol/server` en stdio, sandbox QuickJS/WebAssembly.
- Tests : Vitest (unitaires, intégration, sécurité, MCP), Playwright (E2E).
- Lint et format : Biome.
- Versions de dépendances **exactes** dans `package.json` (pas de `^`).

## Carte du dépôt

| Chemin | Contenu |
| --- | --- |
| `src/shared/schemas.ts` | Schémas zod et DTO partagés serveur / web / MCP. **Toute entrée d'API s'y valide.** |
| `src/shared/limits.ts` | Bornes (TTL d'aperçu, quotas, plafonds) |
| `src/server/routes/` | Routes HTTP, une par domaine ; minces : valider, déléguer au domaine |
| `src/server/domain/` | Règles métier (plans, contrôles, planning, réalisations, rapports…) |
| `src/server/db/` | Ouverture SQLite, `withPlanMutation`, audit, migrations `migrations/NNN_*.sql` |
| `src/server/http/` | Erreurs typées (`AppError`), en-têtes, gardes (Origin, CSRF, hôte), versionnement `/api/v1` |
| `src/server/auth/` | LDAP, OIDC, sessions, rôles, jetons d'API (base `auth.sqlite` séparée) |
| `src/server/mcp/` | Côté backend du MCP : liste des opérations et permissions (`policy.ts`), arguments d'écriture (`write-arguments.ts`), propositions (`proposals.ts`), dispatch |
| `src/mcp/` | Serveur MCP stdio (processus séparé) : catalogue (`catalog.ts`), Code Mode (`code-mode/`), assainissement des sorties |
| `src/server/backups/`, `imports/`, `reports/` | Sauvegardes et restauration, import CSV/XLSX, CSV et PDF |
| `src/web/pages/` | Une page par écran ; `src/web/lib/api.ts` est le seul client HTTP |
| `tests/` | `unit`, `integration`, `security`, `mcp`, `e2e` |
| `scripts/` | Démo, captures d'écran, assets de release |
| `docs/` | Notice, API, AUTH, MCP, maintenance |

## Commandes

```bash
npm ci
npm run dev:demo          # démo (données fictives, horloge fixée au 15/04/2028)
npm run check             # typecheck + lint + tests unitaires/intégration/sécurité/MCP
npm run build
npm run test:e2e          # Playwright contre le build de production
npm run format            # Biome (ne formater que les fichiers touchés)
```

Sans Node 24 local, tout passe par Docker :

```bash
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/app -w /app \
  node:24-trixie-slim sh -c 'npm ci && npm run check'
docker run --rm --ipc=host -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/app -w /app \
  mcr.microsoft.com/playwright:v1.63.0-noble sh -c 'npm run test:e2e'
```

Un changement est terminé quand `npm run check` **et** `npm run test:e2e`
passent. Si `data/<dir>.lock` reste après un arrêt brutal, le supprimer
(verrou d'instance).

## Règles à ne pas casser

1. **Valider avec zod, en mode strict.** Chaque entrée (corps, query,
   arguments MCP) passe par `parseInput(Schema, …)` ; un champ inconnu est
   refusé. Les schémas réutilisables vont dans `src/shared/schemas.ts`.
2. **Muter un plan via `withPlanMutation`.** Il ouvre la transaction,
   incrémente `data_revision`, écrit l'audit dans la même transaction et
   consomme une proposition MCP le cas échéant. Pas d'`UPDATE` métier en
   dehors.
3. **Tout auditer.** Chaque modification métier écrit un `audit_events` avec
   avant / après. La source (`api`, `mcp`, `import`, `system`) et l'acteur
   viennent du contexte, jamais de la requête.
4. **Une IA ne modifie rien seule.** Une écriture MCP crée une proposition ;
   seule l'approbation dans l'interface l'applique. Ne jamais exposer par MCP :
   approbation, permissions MCP, comptes, jetons, sauvegardes, restauration.
5. **Sécurité HTTP.** Les écritures navigateur exigent `Origin` correct et
   `X-Centurion-Request: 1` ; l'hôte est vérifié ; en mode équipe, rôle minimal
   par route dans `src/server/auth/plugin.ts` (`requiredRole`). Ne pas
   affaiblir ces gardes pour faire passer un test.
6. **Schéma de base** : une migration `NNN_nom.sql` par changement, jamais de
   modification d'une migration publiée ; incrémenter `CURRENT_SCHEMA_VERSION`
   dans `src/server/db/migrate.ts`.
7. **Pas de réseau au runtime**, sauf LDAP/OIDC configurés. Pas de télémétrie.
8. **Données des tests** : fictives. Jamais de secret, jeton ou donnée réelle
   dans le dépôt (`gitleaks` tourne avant chaque push).

## Recettes

### Ajouter une fonction métier

1. Schéma d'entrée dans `src/shared/schemas.ts`.
2. Logique dans `src/server/domain/…` (via `withPlanMutation` si elle modifie
   un plan).
3. Route dans `src/server/routes/…` ; elle est servie sous `/api/v1`
   automatiquement.
4. Interface dans `src/web/pages/…` via `src/web/lib/api.ts`.
5. Opération MCP (recette suivante).
6. Tests : intégration (route), sécurité si la surface change, MCP, et E2E si
   l'interface change (`tests/e2e/full-tour.spec.ts` parcourt tout).
7. Docs : `docs/API.md`, `docs/NOTICE.md` (+ `docs/notice.html`),
   `docs/MCP.md` ; ligne dans `CHANGELOG.md` sous `[Non publié]`.

### Ajouter une opération MCP

- **Lecture** : ajouter le nom dans `READ_ONLY_TOOLS` et sa permission dans
  `TOOL_PERMISSION` (`src/server/mcp/policy.ts`), sa résolution vers une route
  `GET` dans `resolveTool`, puis sa définition dans `READ_DEFS`
  (`src/mcp/catalog.ts`) avec un schéma d'entrée strict et un schéma de sortie
  (la sortie est projetée dessus : un champ absent du schéma n'atteint jamais
  l'assistant).
- **Écriture** : ajouter le nom dans `WRITE_TOOLS` et `TOOL_PERMISSION`, ses
  arguments dans `src/server/mcp/write-arguments.ts`, un cas dans `prepare()`
  de `src/server/mcp/proposals.ts` (validation, diff avant / après, route
  cible) et sa description dans `WRITE_DESCRIPTIONS` (`src/mcp/catalog.ts`).
  Ajouter son libellé dans `PROPOSAL_LABELS` (`src/web/pages/Settings.tsx`).
- `tests/mcp/full-operations.test.ts` vérifie que le catalogue de
  l'adaptateur et la liste du backend restent identiques et que chaque
  écriture passe par une proposition : l'étendre.

### Adapter CENTURION à son organisation

- **Référentiels** : catalogue ouvert ; un slug inconnu (`nis2`,
  `politique_interne`…) est créé à l'import ou à la création d'un contrôle.
  Alias et libellés connus (`ISO 27001` → `iso_27001`…) :
  `src/server/domain/referentials.ts`.
- **Plan existant** : import CSV/XLSX (exemples dans `examples/import/`).
- **Identité** : LDAP ou OIDC par variables d'environnement, voir
  `docs/AUTH.md`.
- **Charte** : couleurs et typographie dans `src/web/styles.css` et
  `DESIGN.md`, logo dans `docs/brand/`, icône dans `public/favicon.svg`.
- **Démo** : `scripts/demo-data.ts`.

## Travailler avec un modèle local

Pour garder les données chez soi, le serveur MCP fonctionne avec un modèle
local, à condition que l'hôte MCP sache l'utiliser : par exemple Mistral Vibe
ou Codex configurés sur un serveur compatible OpenAI (Ollama, LM Studio,
llama.cpp, vLLM) qui sert un modèle capable d'appeler des outils et d'écrire du
JavaScript (Qwen, Mistral, Devstral…). Le Code Mode aide les petits modèles :
deux outils seulement, et une API décrite en TypeScript.

## Style

- Interface, documentation et messages d'erreur visibles en **français** ;
  code, identifiants et commentaires en **anglais**.
- Commentaires : le *pourquoi*, pas le *quoi*.
- Commits : Conventional Commits (`feat:`, `fix:`, `docs:`…), un sujet par
  commit.
- Ne reformater que les fichiers modifiés (`npx biome check --write <fichiers>`).
