# CENTURION — notice d'utilisation de l'API

CENTURION expose une API HTTP JSON locale : c'est elle qu'utilise l'interface
web, et vous pouvez l'appeler depuis un script (curl, Python, PowerShell…) pour
automatiser un import, alimenter un tableau de bord ou enregistrer des
réalisations. Cette notice explique comment l'appeler ; la
[référence des routes](#référence-des-routes) suit.

Pour un assistant IA, passer plutôt par l'adaptateur [MCP](MCP.md), qui ajoute
permissions et approbation humaine.

## 1. Principes

- **Version** : l'API est versionnée sous **`/api/v1`**. Chaque réponse porte
  l'en-tête `API-Version: v1`. L'ancien préfixe `/api/...` reste accepté comme
  alias : ses réponses portent `Deprecation: true` et un en-tête
  `Link: </api/v1/...>; rel="successor-version"`. Il disparaîtra dans une
  version majeure ; utilisez `/api/v1`. `GET /api/v1` décrit l'instance
  (`api_version`, `auth_mode`). Santé : `/health`.
- **Deux modes d'accès** :
  - **local** (défaut) : `http://127.0.0.1:4317`, sans connexion, depuis la
    machine qui fait tourner CENTURION. La protection vise les pages web
    hostiles, pas les autres programmes du poste : tout programme local peut
    appeler l'API ;
  - **authentifié** (LDAP et/ou OIDC, voir [AUTH.md](AUTH.md)) : chaque appel
    porte une session navigateur ou un **jeton d'API**
    (`Authorization: Bearer cent_…`). Les rôles lecteur, éditeur et
    administrateur s'appliquent.
- **Parité** : toute action de l'interface web passe par cette API. Un script
  peut donc tout faire, dans la limite de son rôle.
- **JSON en UTF-8**, identifiants UUID, dates civiles `AAAA-MM-JJ`, horodatages
  ISO 8601 UTC.
- **Validation stricte** : un champ inconnu ou mal typé est refusé (`422`).

## 2. En-têtes obligatoires

**Mode local, ou session navigateur :**

| Requête | En-têtes |
| --- | --- |
| Toutes | `Host: 127.0.0.1:4317` (automatique si vous appelez `http://127.0.0.1:4317`), ou l'hôte de `CENTURION_PUBLIC_URL` |
| Lecture (`GET`) | Rien d'autre |
| Écriture (`POST`, `PUT`, `PATCH`, `DELETE` sous `/api`) | `Origin` (l'origine de l'instance), `X-Centurion-Request: 1`, et `Content-Type: application/json` ou `multipart/form-data` (sauf `DELETE`) |

Une requête portant `Sec-Fetch-Site: cross-site` ou une autre `Origin` est
refusée (`403`). Ces règles empêchent un site web ouvert dans votre navigateur
d'agir sur CENTURION.

**Jeton d'API (mode authentifié) :**

| Requête | En-têtes |
| --- | --- |
| Toutes | `Authorization: Bearer cent_…` |
| Écriture | en plus, `Content-Type` comme ci-dessus ; ni `Origin` ni `X-Centurion-Request` |

Un jeton invalide, expiré ou révoqué est refusé (`401 invalid_token`), même si
un cookie de session valide l'accompagne.

Raccourcis shell utilisés dans les exemples :

```bash
API=http://127.0.0.1:4317/api/v1
W=(-H 'Origin: http://127.0.0.1:4317' -H 'X-Centurion-Request: 1')
J=(-H 'Content-Type: application/json')
# Mode authentifié : API=https://grc.example.com/api/v1
#                    W=(-H "Authorization: Bearer $CENTURION_TOKEN")
```

## 3. Premier parcours complet

Créer un plan :

```bash
curl -s "${W[@]}" "${J[@]}" -X POST "$API/plans" \
  -d '{"year":2027,"name":"Plan annuel 2027","perimeter":"SI siège"}'
# 201 {"id":"7ebe53df-…","year":2027,"name":"Plan annuel 2027",…}
PLAN=7ebe53df-…   # l'id renvoyé
```

Ajouter un contrôle trimestriel ; ses occurrences de l'année sont générées :

```bash
curl -s "${W[@]}" "${J[@]}" -X POST "$API/plans/$PLAN/controls" -d '{
  "code": "IAM-01",
  "title": "Revue des comptes à privilèges",
  "description": "Revue trimestrielle des comptes administrateurs.",
  "referentials": ["iso_27001"],
  "reference": "A.5.18",
  "domain": "Identités",
  "owner_name": "RSSI",
  "method": "",
  "expected_evidence": "Export signé",
  "automated": false,
  "automation_github_url": null,
  "schedule": { "kind": "quarterly", "anchorDate": "2027-03-31" },
  "active_from": null,
  "active_to": null
}'
# 201 {"control":{…},"occurrences_generated":4}
```

`schedule.kind` vaut `once` (`date`), `monthly`, `quarterly`, `semiannual`,
`annual` (`anchorDate`) ou `explicit` (`dates`, 1 à 366 dates). Le `code` est
mis en majuscules ; `automation_github_url` n'est accepté que si
`automated` vaut `true`.

Lister les occurrences ouvertes :

```bash
curl -s "$API/plans/$PLAN/occurrences?state=open&page_size=20"
# {"items":[{"id":"cb49fd7b-…","occurrence_date":"2027-03-31","state":"open",…}],"page":1,"page_size":20,"total":4}
OCC=cb49fd7b-…
```

Enregistrer une réalisation (la date de réalisation ne peut pas être dans le
futur) :

```bash
curl -s "${W[@]}" "${J[@]}" -X PUT "$API/plans/$PLAN/occurrences/$OCC/status" \
  -d '{"fait":true,"conformite":"conforme","completed_date":"2026-11-30","comment":"RAS","evidence_ref":"GED-42"}'
# 200 {"id":"cb49fd7b-…","state":"completed",…}
```

`conformite` : `conforme`, `partiellement_conforme`, `non_conforme`,
`non_applicable`. Avec `"fait": false`, la conformité devient
`non_applicable` et `evidence_ref` est vidé. Renvoyer la même réalisation ne
change rien (`200`).

Joindre un justificatif (PDF, PNG, JPEG ou TXT, 5 MiB au plus) :

```bash
curl -s "${W[@]}" -X POST -F 'file=@preuve.pdf;type=application/pdf' \
  "$API/plans/$PLAN/occurrences/$OCC/evidence"
# 201 {"id":"125e2bde-…","original_name":"preuve.pdf","sha256":"a0f1eb8c…",…}
```

Lire la synthèse, puis exporter :

```bash
curl -s "$API/plans/$PLAN/summary?referentiel=iso_27001"
curl -s -o controles.csv "$API/plans/$PLAN/exports/controls.csv"
curl -s -o rapport.pdf   "$API/plans/$PLAN/exports/report.pdf"
```

Créer une sauvegarde avant une opération risquée :

```bash
curl -s "${W[@]}" "${J[@]}" -X POST "$API/backups" -d '{}'
# 201 {"id":"620c701f-…","reason":"manual","sha256":"f76968d2…",…}
```

## 4. Pagination

Les listes renvoient `{ "items": [...], "page": 1, "page_size": 50, "total": N }`.
Paramètres `page` (à partir de 1) et `page_size` (1 à 100, défaut 50) :

```bash
curl -s "$API/plans/$PLAN/controls?page=2&page_size=100"
```

## 5. Filtres d'occurrences

Acceptés par `occurrences`, `summary`, `report`, les exports et `trends`, en
paramètres de requête :

| Paramètre | Valeurs |
| --- | --- |
| `referentiel` | slug, ex. `iso_27001` (voir `GET /api/referentials`) |
| `control_id` | UUID d'un contrôle : ses seules occurrences |
| `domain`, `owner_name` | texte exact |
| `automated` | `true` / `false` |
| `fait` | `yes`, `no`, `unset` |
| `conformite` | `conforme`, `partiellement_conforme`, `non_conforme`, `non_applicable` |
| `state` | `open`, `completed`, `superseded` |
| `date_from`, `date_to` | `AAAA-MM-JJ` (bornes incluses, `date_from` ≤ `date_to`) |
| `search` | texte libre, 200 caractères au plus |

La liste des contrôles accepte `referentiel`, `domain`, `owner_name`,
`automated`, `search` et `status` (`active`, `archived`, `all`).

## 6. Erreurs

Toute erreur a la même forme :

```json
{ "error": { "code": "validation_error", "message": "Invalid input",
             "fields": { "year": ["Invalid input: expected number, received string"] } } }
```

Fiez-vous à `code` (stable) plutôt qu'à `message`. `fields` détaille les erreurs
de validation par champ.

| Statut | Codes fréquents | Signification |
| --- | --- | --- |
| `401` | `authentication_required`, `invalid_token`, `invalid_credentials` | Mode authentifié : pas de session ni de jeton, jeton refusé, ou identifiants faux. L'en-tête `WWW-Authenticate: Bearer` accompagne la réponse |
| `403` | `host_not_allowed`, `origin_required`, `origin_not_allowed`, `request_header_required`, `cross_site_forbidden` | En-têtes de la section 2 manquants ou incorrects |
| `403` | `insufficient_role`, `scope_exceeds_role`, `session_required`, `no_role`, `account_disabled` | Rôle ou portée insuffisants ; gestion des jetons réservée à une session ; compte sans rôle ou désactivé |
| `404` | `not_found` | Ressource inconnue ou hors du plan indiqué |
| `409` | — | Conflit : année de plan déjà prise, aperçu consommé ou périmé |
| `413` | `payload_too_large` | Corps ou fichier trop volumineux |
| `415` | `unsupported_media_type` | `Content-Type` ou type de fichier refusé |
| `422` | `validation_error`, `completed_date_in_future`, `date_range_inverted`… | Entrée invalide |
| `429` | `import_quota_exceeded`, `artifact_quota_exceeded`, `login_rate_limited` | Trop d'imports temporaires, d'exports en attente ou d'échecs de connexion : réessayer plus tard |
| `503` | `maintenance_in_progress`, `directory_unavailable` | Restauration en cours, ou annuaire LDAP injoignable |

## 7. Bonnes pratiques

- Faire une sauvegarde (`POST /api/backups`) avant un import ou une
  modification en masse ; l'application en crée aussi automatiquement avant les
  opérations sensibles.
- Pour un import, suivre le cycle aperçu puis application
  (`imports` → `mapping` → `preview` → `apply`) : rien n'est écrit avant `apply`,
  et l'application est atomique.
- Les modifications de planning passent par `schedule-preview` puis
  `schedule-apply` : l'aperçu donne l'effet exact avant de l'appliquer.
- Ne pas exposer le port 4317 sur le réseau. Pour servir une équipe, activer
  l'authentification et passer par un reverse proxy HTTPS ([AUTH.md](AUTH.md)).
- Scripts : un jeton par usage, portée minimale (`read` si le script ne fait que
  lire), durée courte ; le révoquer dès qu'il n'est plus utile.

## Référence des routes

Base : `http://127.0.0.1:4317/api/v1` (ou `CENTURION_PUBLIC_URL/api/v1`).
Les chemins ci-dessous sont écrits `/api/...` : préfixez-les par `/api/v1`
(`/api/plans` devient `/api/v1/plans`). Mutations : en-têtes de la
[section 2](#2-en-têtes-obligatoires). Rôle minimal en mode authentifié :
lecteur pour les lectures, éditeur pour les écritures, administrateur pour
`/api/backups*`, `PUT /api/mcp-policy` et `/api/auth/users*`.

### Santé

| Route | Réponse |
| --- | --- |
| `GET /health` | `{ "status": "ok", "schema_version": 4 }` |
| `GET /api/v1` | `{ "api_version": "v1", "auth_mode": "none" \| "enabled", "deprecated_prefix": "/api" }` |

### Authentification et jetons

Sans connexion requise : `config`, `me`, `ldap/login`, `oidc/*`, `logout`.

| Route | Rôle | Effet |
| --- | --- | --- |
| `GET /api/auth/config` | — | `{ mode, providers: [{ id: "ldap" \| "oidc", label, kind, start? }] }` |
| `GET /api/auth/me` | — | `{ mode, user, role, via: "local" \| "session" \| "token" }` ; `user: null` si non connecté |
| `POST /api/auth/ldap/login` | — | `{ username, password }` → cookie de session ; `401 invalid_credentials`, `403 no_role`, `429 login_rate_limited`, `503 directory_unavailable` |
| `GET /api/auth/oidc/start` | — | redirection `302` vers le fournisseur (navigateur) |
| `GET /api/auth/oidc/callback` | — | retour du fournisseur ; `302` vers `/`, ou `/?login_error=<code>` |
| `POST /api/auth/logout` | — | ferme la session |
| `GET /api/auth/tokens` | session | jetons de l'utilisateur ; `?all=1` pour un administrateur |
| `POST /api/auth/tokens` | session | `{ name, scope: "read" \| "write" \| "admin", expires_in_days: 1-365 (90) }` → `201`, champ `token` affiché une seule fois |
| `DELETE /api/auth/tokens/:tokenId` | session | révoque (le sien, ou n'importe lequel pour un administrateur) |
| `GET /api/auth/users` | admin | utilisateurs déjà connectés une fois |
| `PATCH /api/auth/users/:userId` | admin | `{ disabled: boolean }` ; désactiver ferme les sessions et bloque les jetons |

En mode local, les routes de jetons répondent `409 auth_disabled`.

Le journal d'audit (`GET .../audit-events`) comporte un champ `actor` : nom et
e-mail de l'utilisateur (`[jeton]` s'il agissait par jeton), `local`, `mcp` ou
`system`. Il vaut `null` pour les événements antérieurs au schéma 4.

### Référentiels dynamiques

Les référentiels forment un catalogue ouvert (pas d'enum figé). Un contrôle peut
en relever de plusieurs : `ControlDto.referentials` est une liste de slugs.

| Route | Réponse |
| --- | --- |
| `GET /api/referentials` | `ReferentialDto[]` (`id`, `slug`, `label`), triés par libellé |

Le catalogue initial contient `iso_27001`, `isae_3402_t2`, `pci_dss`, `soc_2`.
À l'import, la colonne `referentiel` accepte plusieurs valeurs séparées par `|`,
`+`, `,` ou `;` (ex. `ISO 27001 + PCI DSS`) : chaque valeur est normalisée en
slug, les valeurs connues sont réutilisées, les inconnues sont créées
automatiquement. L'agrégation `/summary` (`by_referentiel`) et le filtre
`referentiel` portent sur ce catalogue.

### Plans, contrôles, occurrences

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/plans` | `page`, `page_size` | `Page<PlanDto>` |
| `POST /api/plans` | `{year,name,perimeter}` | `201 PlanDto` (409 si l'année existe) |
| `GET /api/plans/:planId` | — | `PlanDto` |
| `PATCH /api/plans/:planId` | `{name?,perimeter?}` | `PlanDto` |
| `POST /api/plans/:planId/clone` | `{}` | `201 {plan,controls_created,occurrences_created}` |
| `GET /api/plans/:planId/controls` | `page`,`page_size`,`status`,`referentiel`,`domain`,`owner_name`,`automated`,`search` | `Page<ControlDto>` |
| `POST /api/plans/:planId/controls` | `CreateControlInput` | `201 {control,occurrences_generated}` |
| `GET/PATCH /api/plans/:planId/controls/:controlId` | `UpdateMetadataInput` | `ControlDto` |
| `POST .../duplicate` | `{new_code}` | `201 {control,occurrences_generated}` |
| `POST .../archive` | `{effective_date}` | `{control,occurrences_superseded}` |
| `POST .../schedule-preview` | `{schedule,active_from,active_to,effective_date}` | `201` aperçu |
| `POST .../schedule-apply` | `{preview_id}` | `{control,delta_counts}` |
| `GET .../audit-events` | `page`,`page_size` | `Page<AuditDto>` |
| `GET /api/plans/:planId/occurrences` | `FilterInput` + pagination | `Page<OccurrenceDto>` |
| `PUT /api/plans/:planId/occurrences/:occurrenceId/status` | `StatusInput` | `OccurrenceDto` (no-op 200) |
| `GET /api/plans/:planId/summary` | `FilterInput` | `SummaryDto` |
| `GET /api/plans/:planId/report` | `FilterInput` + pagination | `ReportDto` |
| `GET /api/plans/:planId/exports/controls.csv` | `FilterInput` | CSV (`attachment`) |
| `GET /api/plans/:planId/exports/report.pdf` | `FilterInput` | PDF (`attachment`) ou 422 |

### Import

| Route | Entrée | Réponse |
| --- | --- | --- |
| `POST /api/plans/:planId/imports` | multipart `file` | `201 {import_id,expires_at,sheets,headers,sample_rows}` |
| `PUT /api/plans/:planId/imports/:importId/mapping` | `ImportMappingInput` | aperçu persistant |
| `GET /api/plans/:planId/imports/:importId/preview` | pagination | `ImportPreviewDto` |
| `POST /api/plans/:planId/imports/:importId/apply` | `{}` | bilan (409 si consommé/obsolète) |
| `DELETE /api/plans/:planId/imports/:importId` | — | `204` |

### Propositions MCP

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/mcp-proposals` | pagination | `Page<ProposalDto>` |
| `POST /api/mcp-proposals/:proposalId/approve` | `{}` | résultat appliqué |
| `POST /api/mcp-proposals/:proposalId/reject` | `{}` | proposition refusée |

L'assistant peut lire la liste (`list_proposals`, `get_proposal`) ; approuver et
refuser ne sont **pas** dispatchables par MCP, et exigent une session
navigateur : un jeton d'API reçoit `403 session_required`. L'approbation applique la
proposition par injection interne sous contexte privé `source=mcp`.

### Permissions MCP

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/mcp-policy` | — | politique courante |
| `PUT /api/mcp-policy` | au moins un des booléens `read_enabled`, `exports_enabled`, `write_plans_enabled`, `write_create_enabled`, `write_update_enabled`, `write_clauses_enabled`, `write_set_occurrence_enabled` | politique mise à jour |

`PUT /api/mcp-policy` exige une session navigateur administrateur (`403
session_required` avec un jeton).

Le backend revalide chaque appel MCP contre cette politique (`403
mcp_tool_disabled`) et réécrit `runtime/backend.json` pour que l'adaptateur
n'expose que les outils autorisés.

### Artefacts

`GET /exports/:exportId/download` sert un artefact connu et non expiré
(`attachment`), 404 sinon.

### Sauvegardes (T3)

Catalogue autoritaire externe : fichiers `backups/<uuid>.sqlite` + manifeste
`backups/<uuid>.json` (`format_version=1`). Aucun chemin n'est exposé.

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/backups` | `page`, `page_size` | `Page<BackupDto>` |
| `POST /api/backups` | `{}` | `201 BackupDto` |
| `POST /api/backups/:backupId/restore-preview` | `{}` | `201` aperçu (TTL 15 min) |
| `POST /api/backups/:backupId/restore` | `{ "preview_id": "<uuid>" }` | `{ "restored": true, "engine_epoch": "<uuid>" }` |

`BackupDto` : `id`, `reason`, `created_at`, `sha256`, `size_bytes`,
`schema_version`. Motifs : `manual`, `pre_import`, `pre_schedule_change`,
`pre_archive`, `pre_restore`.

#### Restauration

`restore-preview` enregistre un aperçu (backup_id, hash, révisions globales des
plans, epoch, expiration 15 min). `restore` exige `preview_id` et :

1. revalide l'aperçu, l'epoch, l'expiration, le hash source et les révisions ;
2. crée une sauvegarde `pre_restore` vérifiée ;
3. prépare une candidate vérifiée (intégrité, FK, invariants), migrée, en
   effaçant aperçus/imports/propositions MCP ;
4. draine, checkpoint WAL TRUNCATE, ferme, journalise `prepared` ;
5. renomme l'ancienne base puis la candidate, journalise `old_moved` /
   `new_installed` ;
6. rouvre, écrit `restore_completed` dans l'audit, crée un nouvel epoch,
   journalise `committed`, nettoie.

Pendant l'installation, les requêtes sont refusées avec
`503 maintenance_in_progress`.

#### Reprise après arrêt

Au démarrage, avant d'ouvrir la base :

- journal absent : rien à faire ;
- `prepared` : l'original est intact, la candidate est supprimée ;
- `old_moved` / `new_installed` : retour à la base précédente (les fichiers
  WAL/SHM de la candidate ne sont jamais rattachés) ;
- `committed` : la nouvelle base vérifiée est conservée ;
- phase inconnue ou fichier précédent manquant : démarrage refusé.

#### Erreurs

`403` origine/host, `404` backup/aperçu inconnu, `409` aperçu consommé/expiré/
périmé, `422` schéma trop récent ou sauvegarde corrompue, `503` maintenance.

### Tendances, clauses, recherche et justificatifs

#### Recherche

| Route | Réponse |
| --- | --- |
| `GET /api/search?q=` | Jusqu’à 50 contrôles (actifs et archivés) dont le code, le titre ou la description correspond — LIKE échappé, insensible à la casse. `q` requis, ≤ 120 caractères. |

#### Tendances

| Route | Réponse |
| --- | --- |
| `GET /api/trends` | `TrendPoint[]` : pour chaque exercice, plan, synthèse et taux. Accepte les filtres d’occurrence (`referentiel`, `state`, `date_from`, `date_to`, etc.). |

#### Clauses

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/clauses` | `referential` optionnel | `ClauseDto[]` |
| `POST /api/clauses` | `{ referential_slug?, code, title }` | `201 ClauseDto` |
| `PUT /api/plans/:planId/controls/:controlId/clauses` | `{ clause_ids: UUID[] }` | `{ control_id, clause_ids }` |

#### Justificatifs

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/plans/:planId/occurrences/:occurrenceId/evidence` | — | `EvidenceDto[]` |
| `POST /api/plans/:planId/occurrences/:occurrenceId/evidence` | multipart `file` (≤ 5 MiB, PDF/PNG/JPEG/TXT) | `201 EvidenceDto` |
| `GET .../evidence/:evidenceId/download` | — | fichier (`attachment`) |
| `DELETE .../evidence/:evidenceId` | — | `204` |
