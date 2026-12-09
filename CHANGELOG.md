# Changelog

Toutes les évolutions notables de CENTURION sont consignées ici.
Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ;
versions : [SemVer](https://semver.org/lang/fr/).

## [Non publié]

### Sécurité

- `unzipper` forcé en 0.12.5 (dépendance d'`exceljs`) : corrige CVE-2026-59972
  (HIGH, écriture de fichier arbitraire « Zip Slip »), signalée par Trivy sur
  l'image. L'import XLSX de CENTURION lit le classeur en mémoire et n'appelait
  pas le lecteur `unzipper` vulnérable ; la correction retire la dépendance
  vulnérable de l'image.

## [1.2.0] - 2026-12-06

### Ajouté

- MCP : toutes les opérations métier passent par MCP. Nouvelles lectures
  (`list_referentials`, `search_controls`, `get_control_history`,
  `get_report`, `list_evidence`, `list_proposals`, `get_proposal`) et
  nouvelles écritures (`create_plan`, `update_plan`, `clone_plan`,
  `duplicate_control`, `change_schedule`, `archive_control`,
  `set_control_clauses`, `create_clause`), soit 28 opérations. Chaque écriture
  reste une proposition approuvée dans l'interface ; l'administration reste
  hors MCP.
- Permissions MCP « Écriture — plans » et « Écriture — clauses »
  (désactivées par défaut).
- `docs/MCP.md` réécrit en tutoriel : Claude Code, Claude Desktop, Codex,
  Mistral Vibe et autres clients stdio.
- `AGENTS.md` : carte du dépôt, commandes, règles et recettes pour les agents
  de code et pour adapter l'outil.

### Sécurité

- Approuver ou refuser une proposition MCP et modifier les permissions MCP
  exigent une session navigateur : un jeton d'API, même administrateur, reçoit
  `403 session_required` (un script ou une IA munie d'un jeton ne peut plus
  approuver ses propres propositions).
- `/internal/mcp/dispatch` n'accepte que les appels de la boucle locale
  (`403 not_loopback`), même avec le jeton, et compare le jeton en temps
  constant.
- Nouveau test : chaque route de l'API appelée avec un jeton généré pour
  chaque portée, plus le parcours métier complet par jeton ; aucun secret de
  jeton dans les réponses ni l'historique.
- Captures : le jeton d'API et son préfixe sont floutés.

### Modifié

- MCP : le Code Mode (`search_api` + `execute`) est désormais le seul mode ;
  `CENTURION_MCP_MODE=tools` arrête le serveur avec un message explicite.
- Schéma de base 5 (migration `005_mcp_operations.sql`) : propositions sans
  plan et route cible enregistrée, nouvelles colonnes de permissions.
- Une opération appliquée depuis une proposition MCP est signée `mcp` dans
  tout l'historique, y compris pour la création et la copie d'un plan.

- Notice d'utilisation (`docs/NOTICE.md`, `docs/notice.html`) : logo, captures
  de la 1.1, nouvelle section « Travailler en équipe » (connexion, rôles,
  jetons d'API), actions Modifier / Dupliquer / Ajouter la clause.
- Captures régénérées ; `scripts/capture-auth-screenshots.mjs`
  (`npm run capture:auth`) capture le mode équipe avec un fournisseur OpenID
  simulé ; `SCALE=2` produit des captures haute définition.
- Tendances : le graphique compare les taux de réalisation et de conformité
  de chaque exercice (colonnes groupées, échelle 0–100 %, légende, détail au
  survol ou au clavier) au lieu du seul volume d'occurrences, qui remplissait
  toute la largeur quand un seul exercice existait. La capture montre trois
  exercices, les deux passés étant saisis par l'API.
- Le sélecteur de plan s'élargit dès 1400 px (libellé tronqué à 1440 px).
- La documentation précise que la vérification de signature demande cosign 3.
- Dependabot ne propose plus de version majeure de Node (ligne LTS 24).

### Retiré

- Supports de présentation, maquettes, explorations de logo et notes de
  processus devenus obsolètes.

## [1.1.0] - 2026-12-06

### Ajouté

- **API versionnée `/api/v1`.** Chaque réponse porte `API-Version: v1`.
  L'ancien préfixe `/api/...` reste servi comme alias déprécié (`Deprecation`,
  `Link` vers `/api/v1`). `GET /api/v1` décrit l'instance. L'interface web
  utilise `/api/v1`.
- **Authentification activable** (`CENTURION_AUTH_PROVIDERS=ldap,oidc`) ; le
  mode local sans connexion reste le défaut :
  - LDAP (OpenLDAP, Active Directory) en *search-then-bind*, LDAPS ou StartTLS,
    CA personnalisée, rôle déduit des groupes ;
  - OpenID Connect (Google, Keycloak, Entra ID…) avec PKCE, `state`, `nonce` et
    `email_verified`, rôle déduit d'une liste d'adresses ou d'un domaine ;
  - rôles lecteur, éditeur, administrateur, appliqués côté serveur ;
  - sessions en cookie `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`, avec
    expiration absolue et par inactivité ;
  - page de connexion, menu utilisateur, bandeau « lecture seule » ;
  - gestion des comptes par les administrateurs.
- **Jetons d'API personnels** (`Authorization: Bearer cent_…`) : portée `read`,
  `write` ou `admin` plafonnée par le rôle, expiration obligatoire, révocation,
  stockage haché. Créés et révoqués dans Paramètres → Jetons d'API.
- Journal d'audit : champ `actor` (qui a fait l'action). Schéma 4.
- `CENTURION_PUBLIC_URL` et `CENTURION_TRUST_PROXY` pour servir CENTURION
  derrière un reverse proxy HTTPS. Le serveur refuse de démarrer sur une
  adresse publique sans HTTPS ou sans authentification. HSTS en HTTPS.
- `deploy/compose.public.yaml` (CENTURION derrière Caddy, certificat
  automatique) et `deploy/centurion.env.example`.
- Tutoriel [docs/AUTH.md](docs/AUTH.md) : OpenLDAP, Active Directory, Google,
  autres fournisseurs OIDC, jetons, dépannage.
- **Image publiée sur GHCR** (`ghcr.io/msafla/centurion`, amd64 et arm64) par
  le workflow de release :
  - publication bloquée si Trivy trouve une vulnérabilité HIGH ou CRITICAL
    corrigeable ;
  - SBOM et provenance SLSA ;
  - signature cosign sans clé et attestation GitHub ;
  - `compose.yaml` épinglé par digest en pièce jointe de la release.
  L'installation se résume à télécharger `compose.yaml` puis à lancer
  `docker compose up -d`.
- Actions GitHub épinglées par SHA, images de base épinglées par digest,
  Dependabot pour les actions, Docker et npm. Scan Trivy bloquant aussi en CI.
- *Code Mode* MCP optionnel (`CENTURION_MCP_MODE=code`) : deux outils,
  `search_api` (déclarations TypeScript des opérations autorisées) et `execute`
  (JavaScript exécuté dans QuickJS/WebAssembly, dans un worker terminé à
  l'échéance ; 15 s, 32 MiB, 50 appels d'API par exécution). Mêmes
  permissions, validations, limites et approbations que le mode par outils,
  qui reste le défaut.

### Corrigé

- Suppression d'un justificatif depuis l'interface : la requête `DELETE`
  partait sans `X-Centurion-Request` et était refusée (`403`).
- Fiche contrôle : les réalisations venaient des 100 premières occurrences du
  plan ; au-delà, certaines manquaient. Nouveau filtre `control_id` sur
  `GET /api/plans/:planId/occurrences`, parcouru page par page.
- Fiche contrôle : une erreur remplaçait toute la page ; elle s'affiche
  désormais en bandeau.
- Import : colonnes pré-associées quand l'en-tête porte le nom attendu ; date
  d'effet par défaut calée sur l'année du plan (elle était figée à 2028-07-01).
- Un lien vers CENTURION ouvert depuis un autre site (e-mail, retour du
  fournisseur d'identité) était refusé (`cross_site_forbidden`). Les
  navigations de premier niveau vers les pages sont désormais admises ; l'API
  reste fermée aux requêtes intersites.

### Modifié

- `compose.yaml` utilise l'image publiée. Pour construire depuis les sources :
  `docker compose -f compose.yaml -f compose.build.yaml up -d --build`.

### Ajouté (interface)

- Fiche contrôle : modifier la définition, dupliquer sous un nouveau code,
  créer une clause (les clauses n'étaient créables que par l'API).
- Confirmation avant la restauration d'une sauvegarde.
- Test E2E `full-tour` : chaque fonction de l'interface est exercée et son
  effet vérifié par l'API.

### Interface

- En-tête collant en verre dépoli, navigation sur une ligne, lien d'évitement
  et focus visible.
- Bandeau violet de synthèse avec les trois taux en cartes de verre et jauges.
- Titres de colonnes collants sur le plan annuel ; fonds de dialogue floutés.
- États d'occurrence avec icône et couleur sémantique : « Non conforme »
  apparaissait en vert, il est désormais rouge.
- Replis pour transparence réduite, contraste renforcé, couleurs forcées et
  navigateurs sans `backdrop-filter`.

### Documentation

- Notice enrichie (interface en détail, lecture des états, accessibilité) et
  captures régénérées, dont défilement, dialogue et mobile.
- README général réécrit pour présenter le projet ; nouveau guide de
  maintenance (`docs/MAINTENANCE.md`) ; `docs/API.md` devient une notice
  d'utilisation (en-têtes, parcours curl vérifié, pagination, filtres,
  erreurs) suivie de la référence des routes.

### Modifié

- Les opérations MCP sont décrites une seule fois (`src/mcp/catalog.ts`) et
  partagées par les deux modes.

## [1.0.0] - 2026-12-05

Première version publique.

### Ajouté

- Plan annuel de contrôles cyber/IT avec occurrences récurrentes (mensuel,
  trimestriel, semestriel, annuel ou dates explicites) générées depuis une date
  d'ancrage, avec aperçu versionné avant application.
- Réalisations auditées (conformité, date, commentaire, référence de preuve) ;
  les corrections gardent leur identifiant et sont journalisées avant/après.
- Justificatifs uploadés (PDF, PNG, JPEG, TXT, ≤ 5 MiB) stockés sous un nom
  aléatoire avec leur hash SHA-256.
- Tendances multi-années, mapping manuel de clauses de référentiels (exemples
  ISO 27001 et ISAE 3402), recherche globale, archivage des contrôles.
- Exports CSV et rapport PDF bornés ; import CSV/XLSX revu puis appliqué de
  façon atomique.
- Sauvegardes cohérentes, catalogue externe, rétention des sauvegardes
  automatiques et restauration journalisée avec reprise après arrêt.
- Serveur MCP stdio en lecture seule par défaut (dix outils) ; les outils
  d'écriture s'activent par permission dans l'UI et ne créent que des
  propositions soumises à approbation explicite.
- Image Docker durcie : distroless Debian 13, non-root (UID 65532), système de
  fichiers en lecture seule, `cap_drop: [ALL]`, port publié sur `127.0.0.1`.
- CI GitHub : typecheck, lint, 177 tests, 9 scénarios E2E Playwright, build et
  smoke test de l'image, scan Trivy.
- Jeu de démonstration reproductible (plan 2028, horloge fixe) et notice
  d'utilisation illustrée en français.

### Sécurité

- Dépendances mises à jour : `fastify` 5.12.8, `react-router-dom` 7.18.7,
  `@modelcontextprotocol/server-legacy` 2.4.0, et correctifs transitifs
  (`cross-spawn`, `rimraf`). `npm audit --omit=dev --audit-level=high` passe.
  Reste un avis de sévérité modérée sur la chaîne de dépendances d'`exceljs`
  4.4.0 (`archiver`, `glob`, `uuid`), sans correctif publié compatible.
- Le nom de fichier d'un justificatif est de nouveau assaini au
  téléchargement (`Content-Disposition`), y compris pour des données issues
  d'une sauvegarde restaurée.

[Non publié]: https://github.com/msafla/centurion/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/msafla/centurion/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/msafla/centurion/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/msafla/centurion/releases/tag/v1.0.0
