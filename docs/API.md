# CENTURION — notice d'utilisation de l'API

CENTURION expose une API HTTP JSON locale : c'est elle qu'utilise l'interface
web, et vous pouvez l'appeler depuis un script (curl, Python, PowerShell…) pour
automatiser un import, alimenter un tableau de bord ou enregistrer des
réalisations. Cette notice explique comment l'appeler ; la
[référence des routes](#référence-des-routes) suit.

Pour un assistant IA, passer plutôt par l'adaptateur [MCP](MCP.md), qui ajoute
permissions et approbation humaine.

## 1. Principes

- **Adresse** : `http://127.0.0.1:4317`, uniquement depuis la machine qui fait
  tourner CENTURION. Routes métier sous `/api`, santé sur `/health`.
- **Pas d'authentification** : l'application est mono-utilisateur. La
  protection vise les pages web hostiles, pas les autres programmes du poste :
  tout programme local peut appeler l'API.
- **JSON en UTF-8**, identifiants UUID, dates civiles `AAAA-MM-JJ`, horodatages
  ISO 8601 UTC.
- **Validation stricte** : un champ inconnu ou mal typé est refusé (`422`).

## 2. En-têtes obligatoires

| Requête | En-têtes |
| --- | --- |
| Toutes | `Host: 127.0.0.1:4317` (automatique si vous appelez `http://127.0.0.1:4317`) |
| Lecture (`GET`) | Rien d'autre |
| Écriture (`POST`, `PUT`, `PATCH`, `DELETE` sous `/api`) | `Origin: http://127.0.0.1:4317`, `X-Centurion-Request: 1`, et `Content-Type: application/json` ou `multipart/form-data` (sauf `DELETE`) |

Une requête portant `Sec-Fetch-Site: cross-site` ou une autre `Origin` est
refusée (`403`). Ces règles empêchent un site web ouvert dans votre navigateur
d'agir sur CENTURION.

Raccourcis shell utilisés dans les exemples :

```bash
API=http://127.0.0.1:4317
W=(-H 'Origin: http://127.0.0.1:4317' -H 'X-Centurion-Request: 1')
J=(-H 'Content-Type: application/json')
```

## 3. Premier parcours complet

Créer un plan :

```bash
curl -s "${W[@]}" "${J[@]}" -X POST "$API/api/plans" \
  -d '{"year":2027,"name":"Plan annuel 2027","perimeter":"SI siège"}'
# 201 {"id":"7ebe53df-…","year":2027,"name":"Plan annuel 2027",…}
PLAN=7ebe53df-…   # l'id renvoyé
```

Ajouter un contrôle trimestriel ; ses occurrences de l'année sont générées :

```bash
curl -s "${W[@]}" "${J[@]}" -X POST "$API/api/plans/$PLAN/controls" -d '{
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
curl -s "$API/api/plans/$PLAN/occurrences?state=open&page_size=20"
# {"items":[{"id":"cb49fd7b-…","occurrence_date":"2027-03-31","state":"open",…}],"page":1,"page_size":20,"total":4}
OCC=cb49fd7b-…
```

Enregistrer une réalisation (la date de réalisation ne peut pas être dans le
futur) :

```bash
curl -s "${W[@]}" "${J[@]}" -X PUT "$API/api/plans/$PLAN/occurrences/$OCC/status" \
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
  "$API/api/plans/$PLAN/occurrences/$OCC/evidence"
# 201 {"id":"125e2bde-…","original_name":"preuve.pdf","sha256":"a0f1eb8c…",…}
```

Lire la synthèse, puis exporter :

```bash
curl -s "$API/api/plans/$PLAN/summary?referentiel=iso_27001"
curl -s -o controles.csv "$API/api/plans/$PLAN/exports/controls.csv"
curl -s -o rapport.pdf   "$API/api/plans/$PLAN/exports/report.pdf"
```

Créer une sauvegarde avant une opération risquée :

```bash
curl -s "${W[@]}" "${J[@]}" -X POST "$API/api/backups" -d '{}'
# 201 {"id":"620c701f-…","reason":"manual","sha256":"f76968d2…",…}
```

## 4. Pagination

Les listes renvoient `{ "items": [...], "page": 1, "page_size": 50, "total": N }`.
Paramètres `page` (à partir de 1) et `page_size` (1 à 100, défaut 50) :

```bash
curl -s "$API/api/plans/$PLAN/controls?page=2&page_size=100"
```

## 5. Filtres d'occurrences

Acceptés par `occurrences`, `summary`, `report`, les exports et `trends`, en
paramètres de requête :

| Paramètre | Valeurs |
| --- | --- |
| `referentiel` | slug, ex. `iso_27001` (voir `GET /api/referentials`) |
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
| `403` | `host_not_allowed`, `origin_required`, `origin_not_allowed`, `request_header_required`, `cross_site_forbidden` | En-têtes de la section 2 manquants ou incorrects |
| `404` | `not_found` | Ressource inconnue ou hors du plan indiqué |
| `409` | — | Conflit : année de plan déjà prise, aperçu consommé ou périmé |
| `413` | `payload_too_large` | Corps ou fichier trop volumineux |
| `415` | `unsupported_media_type` | `Content-Type` ou type de fichier refusé |
| `422` | `validation_error`, `completed_date_in_future`, `date_range_inverted`… | Entrée invalide |
| `429` | `import_quota_exceeded`, `artifact_quota_exceeded` | Trop d'imports temporaires ou d'exports en attente : réessayer plus tard |
| `503` | `maintenance_in_progress` | Restauration en cours : réessayer quelques secondes plus tard |

## 7. Bonnes pratiques

- Faire une sauvegarde (`POST /api/backups`) avant un import ou une
  modification en masse ; l'application en crée aussi automatiquement avant les
  opérations sensibles.
- Pour un import, suivre le cycle aperçu puis application
  (`imports` → `mapping` → `preview` → `apply`) : rien n'est écrit avant `apply`,
  et l'application est atomique.
- Les modifications de planning passent par `schedule-preview` puis
  `schedule-apply` : l'aperçu donne l'effet exact avant de l'appliquer.
- Ne pas exposer le port 4317 sur le réseau : l'API n'a pas d'authentification.

## Référence des routes

Base : `http://127.0.0.1:4317`. Toutes les routes métier sont sous `/api`.
Mutations : en-têtes de la [section 2](#2-en-têtes-obligatoires).

### Santé

| Route | Réponse |
| --- | --- |
| `GET /health` | `{ "status": "ok", "schema_version": 3 }` |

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

### Propositions MCP (UI uniquement)

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/mcp-proposals` | pagination | `Page<ProposalDto>` |
| `POST /api/mcp-proposals/:proposalId/approve` | `{}` | résultat appliqué |
| `POST /api/mcp-proposals/:proposalId/reject` | `{}` | proposition refusée |

Ces trois routes ne sont **pas** dispatchables par MCP. L'approbation applique la
proposition par injection interne sous contexte privé `source=mcp`.

### Permissions MCP

| Route | Entrée | Réponse |
| --- | --- | --- |
| `GET /api/mcp-policy` | — | politique courante |
| `PUT /api/mcp-policy` | au moins un des booléens `read_enabled`, `exports_enabled`, `write_create_enabled`, `write_update_enabled`, `write_set_occurrence_enabled` | politique mise à jour |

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
