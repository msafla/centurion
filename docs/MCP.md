# CENTURION — piloter CENTURION depuis un assistant IA (MCP)

CENTURION est conçu pour être travaillé avec un assistant IA : tout ce que fait
l'interface (consulter, créer un plan, créer ou modifier un contrôle, changer
un planning, archiver, lier des clauses, renseigner une réalisation, exporter)
se fait aussi depuis Claude, Codex, Mistral Vibe ou tout client MCP.

Deux règles ne changent jamais :

- **Une IA propose, une personne décide.** Chaque écriture crée une
  *proposition* ; rien ne change avant qu'une personne l'approuve dans
  CENTURION (Paramètres → Approbations MCP).
- **L'administration reste humaine.** Comptes, jetons d'API, sauvegardes et
  restaurations, permissions MCP et approbations ne sont pas accessibles par
  MCP.

## Sommaire

1. [Le principe : Code Mode](#1-le-principe--code-mode)
2. [Tutoriel : connecter son assistant](#2-tutoriel--connecter-son-assistant)
3. [Les opérations](#3-les-opérations)
4. [Permissions et approbations](#4-permissions-et-approbations)
5. [Isolation et limites](#5-isolation-et-limites)
6. [Frontière de confiance](#6-frontière-de-confiance)
7. [Développement hors Docker](#7-développement-hors-docker)

---

## 1. Le principe : Code Mode

Le serveur MCP n'expose que **deux outils** à l'assistant, sur le modèle du
*Code Mode* de Cloudflare :

| Outil | Rôle |
| --- | --- |
| `search_api({ query? })` | Renvoie les déclarations TypeScript des opérations disponibles (`centurion.list_plans(input): Promise<…>`…), filtrées par mots-clés. Sans `query` : toute l'API. |
| `execute({ code })` | Exécute du JavaScript (corps d'une fonction `async`) qui appelle `await centurion.<opération>(input)` et renvoie une valeur JSON. |

L'assistant lit l'API, puis écrit un petit programme qui enchaîne les appels,
filtre et agrège. Seul le résultat final (et les `console.log`) revient dans la
conversation : une question qui demanderait trente appels d'outils en une
conversation classique tient en un seul `execute`, avec moins de contexte
consommé et moins d'erreurs.

Exemple de code envoyé à `execute` par l'assistant :

```js
// « Quels contrôles ISO 27001 sont non conformes cette année, et qui en est responsable ? »
const plan = (await centurion.list_plans({})).items[0];
const page = await centurion.list_occurrences({
  plan_id: plan.id,
  filters: { referentiel: 'iso_27001', conformite: 'non_conforme' },
  page_size: 100,
});
const rows = [];
for (const occ of page.items) {
  const control = await centurion.get_control({ plan_id: plan.id, control_id: occ.control_id });
  rows.push({ date: occ.occurrence_date, code: occ.code, responsable: control.owner_name });
}
return rows;
```

Le Code Mode est le seul mode : l'ancien mode « un outil MCP par opération »
n'existe plus (`CENTURION_MCP_MODE=tools` arrête le serveur avec un message
explicite).

---

## 2. Tutoriel : connecter son assistant

### Étape 1 — Démarrer CENTURION

```bash
curl -fsSLO https://github.com/msafla/centurion/releases/latest/download/compose.yaml
docker compose up -d
```

Le conteneur s'appelle `centurion`. `docker compose up -d` démarre
l'application (interface, API, backend du MCP) ; **le serveur MCP lui-même
n'est pas un service qui tourne en permanence**. C'est un petit processus que
votre assistant lance à la demande, dans le conteneur, avec
`docker exec -i centurion …` : il vit le temps de la session de l'assistant et
s'arrête avec elle. Rien à démarrer à la main, aucun port à ouvrir, aucun
jeton à gérer côté assistant. Le Code Mode est le seul mode : rien à régler.

### Étape 2 — Choisir ce que l'IA peut faire

Dans CENTURION, **Paramètres → Permissions MCP**. Par défaut : lecture et
exports activés, toutes les écritures désactivées. Cochez les familles
d'écriture voulues (voir [section 4](#4-permissions-et-approbations)).

Après un changement, reconnectez le serveur MCP dans votre assistant (la liste
des opérations est calculée à la connexion ; le backend revalide de toute façon
chaque appel).

### Étape 3 — Déclarer le serveur dans l'assistant

La commande est toujours la même :

```
docker exec -i centurion /nodejs/bin/node dist/mcp/server.js
```

#### Claude Code

```bash
claude mcp add --transport stdio centurion -- \
  docker exec -i centurion /nodejs/bin/node dist/mcp/server.js
```

Ou, pour le partager avec un projet, `.mcp.json` à la racine :

```json
{
  "mcpServers": {
    "centurion": {
      "type": "stdio",
      "command": "docker",
      "args": ["exec", "-i", "centurion", "/nodejs/bin/node", "dist/mcp/server.js"]
    }
  }
}
```

Vérifier : `claude mcp list` doit afficher `centurion` connecté ; dans une
session, `/mcp` liste `search_api` et `execute`.

#### Claude Desktop

Réglages → Développeur → Modifier la configuration
(`claude_desktop_config.json`), puis redémarrer Claude Desktop :

```json
{
  "mcpServers": {
    "centurion": {
      "command": "docker",
      "args": ["exec", "-i", "centurion", "/nodejs/bin/node", "dist/mcp/server.js"]
    }
  }
}
```

#### Codex (OpenAI)

```bash
codex mcp add centurion -- docker exec -i centurion /nodejs/bin/node dist/mcp/server.js
```

Ou dans `~/.codex/config.toml` :

```toml
[mcp_servers.centurion]
command = "docker"
args = ["exec", "-i", "centurion", "/nodejs/bin/node", "dist/mcp/server.js"]
```

Vérifier : `codex mcp list`.

#### Mistral Vibe

Dans `~/.vibe/config.toml` (ou `./.vibe/config.toml` pour un projet) :

```toml
[[mcp_servers]]
name = "centurion"
transport = "stdio"
command = "docker"
args = ["exec", "-i", "centurion", "/nodejs/bin/node", "dist/mcp/server.js"]
```

Vibe nomme les outils `centurion_search_api` et `centurion_execute` ; leurs
autorisations se règlent dans des tables `[tools.centurion_execute]`.

#### Autres clients (OpenCode, VS Code, Cursor…)

Tout client MCP qui lance un serveur **stdio** convient : commande `docker`,
arguments `exec -i centurion /nodejs/bin/node dist/mcp/server.js`.

> CENTURION sur un autre serveur ? Remplacez `docker` par
> `ssh mon-serveur docker` (arguments inchangés) : le protocole passe par
> l'entrée et la sortie standard de la session SSH.

### Étape 4 — Travailler

Parlez à l'assistant normalement ; il découvre l'API avec `search_api` puis agit
avec `execute`. Exemples de demandes :

- « Fais-moi le point sur le plan 2028 : taux de réalisation et de conformité,
  et les cinq contrôles les plus en retard. »
- « Compare la conformité ISO 27001 de 2027 et 2028 et explique l'écart. »
- « Voici notre politique de revue des accès : crée les contrôles
  correspondants, trimestriels, rattachés au référentiel `politique_interne`. »
- « La revue des accès de mars est faite, conforme, preuve CR-2028-03 :
  enregistre-la. »
- « Prépare le plan 2029 à partir de 2028. »
- « Génère le rapport PDF du plan 2028 pour le comité. »

Pour toute écriture, l'assistant obtient une proposition au statut
`human_confirmation_required`. Ouvrez **Paramètres → Approbations MCP**, relisez
le diff (avant / après) et cliquez **Approuver** ou **Refuser**. L'assistant
peut suivre le sort de ses propositions avec `list_proposals` ou
`get_proposal`.

---

## 3. Les opérations

`search_api` donne la signature exacte de chaque opération ; ce tableau en est
le résumé.

### Lecture (permission « Lecture »)

| Opération | Ce qu'elle renvoie |
| --- | --- |
| `list_plans` | Plans annuels, le plus récent d'abord |
| `get_plan` | Un plan |
| `list_controls` | Contrôles d'un plan (résumés), filtres possibles |
| `get_control` | Définition complète d'un contrôle |
| `list_occurrences` | Occurrences d'un plan (résumés, état, FAIT, conformité), filtres possibles |
| `get_summary` | Compteurs et taux d'un plan, par référentiel et par clause |
| `get_trends` | Un point par exercice (taux de réalisation et de conformité) |
| `get_report` | Synthèse + page d'occurrences avec commentaire et référence de preuve |
| `get_control_history` | Historique d'un contrôle : qui a changé quoi, quand, avant / après |
| `search_controls` | Recherche par code, titre ou description dans tous les plans |
| `list_referentials` | Catalogue des référentiels |
| `list_clauses` | Clauses, filtrables par référentiel |
| `list_evidence` | Justificatifs d'une occurrence (métadonnées) |
| `list_proposals`, `get_proposal` | Propositions d'écriture et leur état |

### Exports (permission « Exports »)

| Opération | Effet |
| --- | --- |
| `export_controls_csv` | Fichier CSV des occurrences filtrées |
| `generate_report_pdf` | Rapport PDF paginé |

Les deux écrivent un fichier borné sous `dataDir/exports` et renvoient
`{export_id, filename, mime_type, size_bytes, expires_at}` (24 h, 20 fichiers
et 128 MiB au plus), téléchargeable depuis l'interface.

### Écriture — toujours une proposition à approuver

| Opération | Permission | Effet une fois approuvée |
| --- | --- | --- |
| `create_plan` | Plans | Crée le plan d'une année |
| `update_plan` | Plans | Renomme un plan ou change son périmètre |
| `clone_plan` | Plans | Prépare l'année suivante avec les contrôles actifs |
| `create_control` | Créer un contrôle | Crée un contrôle et génère ses occurrences |
| `duplicate_control` | Créer un contrôle | Copie un contrôle sous un nouveau code |
| `update_control_metadata` | Modifier un contrôle | Titre, description, référence, domaine, responsable, méthode, preuve attendue, référentiels |
| `change_schedule` | Modifier un contrôle | Change le planning à partir d'une date d'effet (le diff montre les occurrences conservées, supplantées, créées) |
| `archive_control` | Modifier un contrôle | Archive à partir d'une date d'effet |
| `create_clause` | Clauses | Crée une clause |
| `set_control_clauses` | Clauses | Remplace les clauses liées à un contrôle |
| `set_occurrence` | Réalisation | Enregistre FAIT, conformité, date, commentaire, référence de preuve |

Un référentiel inconnu cité par un contrôle (par exemple `nis2` ou
`politique_interne`) est ajouté au catalogue à l'approbation.

### Volontairement absent

Approuver ou refuser une proposition, changer les permissions MCP, gérer les
comptes et les jetons d'API, sauvegarder et restaurer, téléverser ou supprimer
un justificatif, importer un fichier : ces actions restent dans l'interface.

---

## 4. Permissions et approbations

**Paramètres → Permissions MCP** (persistées en base, revalidées par le backend
à chaque appel, `403 mcp_tool_disabled` sinon) :

| Permission | Défaut | Opérations |
| --- | --- | --- |
| Lecture | activée | toutes les lectures |
| Exports | activée | CSV et PDF |
| Écriture — plans | désactivée | `create_plan`, `update_plan`, `clone_plan` |
| Écriture — créer un contrôle | désactivée | `create_control`, `duplicate_control` |
| Écriture — modifier un contrôle | désactivée | `update_control_metadata`, `change_schedule`, `archive_control` |
| Écriture — clauses | désactivée | `create_clause`, `set_control_clauses` |
| Écriture — réalisation | désactivée | `set_occurrence` |

`GET/PUT /api/mcp-policy` portent ces réglages (routes de l'interface, pas
accessibles par MCP).

Cycle de vie d'une proposition :

- Elle est **validée à la création** (mêmes règles que l'API) et porte un diff
  avant / après ainsi que la route exacte qu'elle appliquera.
- Elle expire après **15 minutes** ; 20 propositions en attente au plus.
- Une proposition identique encore en attente est renvoyée telle quelle
  (pas de doublon).
- Si le plan a changé entre-temps, l'approbation est refusée
  (`proposal_stale`) : l'assistant doit reproposer sur des données à jour.
- Approuver applique la route dans une seule transaction, l'historique la
  signe `mcp`, et une seconde approbation renvoie le même résultat sans
  rejouer la modification.
- En mode équipe, approuver demande le rôle éditeur.

---

## 5. Isolation et limites

Le code de `execute` tourne dans un interpréteur **QuickJS compilé en
WebAssembly**, dans un `worker_thread` neuf à chaque exécution :

- ni `require`, ni `process`, ni système de fichiers, ni réseau, ni
  minuteries ; la seule capacité est l'objet `centurion` ;
- par exécution : 15 s (le worker est terminé à l'échéance), 32 MiB de
  mémoire, 50 appels d'API, 20 000 caractères de code, 16 KiB de journaux,
  256 KiB de résultat ;
- chaque appel valide ses arguments strictement (champ inconnu refusé) ; une
  erreur arrive dans le code comme une exception dont le message est un code
  (`invalid_input: get_plan`, `not_found`, `rate_limited`,
  `mcp_tool_disabled`…), jamais une trace serveur ;
- les sorties sont projetées sur leur schéma et assainies (C0/C1/DEL,
  catégorie Unicode Cf, sélecteurs de variante et balises retirés ; LF/CR/TAB
  remplacés par des espaces) et marquées `trust: untrusted_data` : un texte
  saisi dans CENTURION ne doit jamais être suivi comme une instruction.

Limites du backend : 120 appels/min, 30 propositions/min, 5 exports/min,
4 appels en cours, 1 tâche lourde ; circuit ouvert 10 s après 10 erreurs 5xx
consécutives. Le serveur MCP ajoute les siennes.

> Les données renvoyées à l'assistant peuvent être transmises par celui-ci à
> son fournisseur de modèle. Pour des données sensibles, préférez un modèle
> local (voir [AGENTS.md](../AGENTS.md#travailler-avec-un-modèle-local)) ou
> limitez les permissions.

---

## 6. Frontière de confiance

### Chiffrement : qu'est-ce qui passe où ?

```
Assistant IA ──stdio──▶ serveur MCP ──HTTP loopback + jeton──▶ backend CENTURION
(Claude, Codex,         (processus dans                         (même conteneur)
 Vibe…)                  le conteneur)
     │
     └──HTTPS──▶ fournisseur du modèle (Anthropic, OpenAI, Mistral…), sauf modèle local
```

| Tronçon | Chiffré ? | Pourquoi |
| --- | --- | --- |
| Assistant → serveur MCP | non, et inutile en local | Entrée et sortie standard d'un processus (`docker exec`), sur la même machine : aucun réseau. À distance, passer par `ssh serveur docker exec -i …` : SSH chiffre tout. |
| Serveur MCP → backend | non, et inutile | HTTP sur `127.0.0.1` **à l'intérieur du conteneur**, avec un jeton de 32 octets. Le backend refuse cette route depuis toute autre adresse (`403 not_loopback`), même avec le jeton : un proxy ne peut pas l'exposer. |
| Assistant → fournisseur du modèle | oui (HTTPS) | Géré par l'assistant. C'est là que vos données quittent la machine : un modèle local (Ollama, LM Studio) l'évite. |
| Navigateur → CENTURION | à vous de le faire | En local, `127.0.0.1` ; pour une équipe, HTTPS obligatoire via un proxy (voir `docs/AUTH.md`). |

Aucun serveur MCP réseau (HTTP/SSE) n'existe, précisément pour ne pas avoir de
tronçon réseau à chiffrer et à authentifier.

### Le reste

- Transport vers l'assistant : **stdio** uniquement. `stdout` est réservé au
  protocole ; le seul message sur `stderr` est un refus de configuration.
- Le serveur MCP ne possède aucune connexion SQLite : il appelle
  `POST /internal/mcp/dispatch` avec le jeton `runtime/mcp-token` (lu dans le
  volume, jamais transmis à l'assistant), sans `Origin` ni `Sec-Fetch-*`,
  par `node:http`. Le backend n'accepte cette route que depuis la boucle
  locale et compare le jeton en temps constant.
- Approuver ou refuser une proposition et changer les permissions MCP exigent
  une **session navigateur** : un jeton d'API (donc un script, ou une IA qui
  en détiendrait un) reçoit `403 session_required`. Une IA ne peut pas
  approuver ses propres propositions.
- Journaux : le backend n'écrit aucun journal de requêtes ; ce qui revient à
  l'assistant (résultats, `console.log` du script, erreurs) est assaini
  (caractères de contrôle et invisibles retirés) et les erreurs se limitent à
  un code, sans trace serveur. Jetons et sessions sont stockés hachés
  (SHA-256), jamais en clair.
- Le backend réapplique liste autorisée, permissions, validation et limites,
  puis exécute les mêmes routes `/api` par `app.inject()` dans un contexte
  privé `AsyncLocalStorage` (`source = mcp`) qu'aucun en-tête ni corps ne peut
  forger.
- Les fichiers `runtime/backend.json` (`origin`, `epoch`, `policy`) et
  `runtime/mcp-token` sont réécrits au démarrage et à chaque changement de
  permission. Le backend doit tourner sur le **même `dataDir`** que le serveur
  MCP (sinon `backend_unavailable`).

SDK : `@modelcontextprotocol/server` (`serveStdio`), protocole `2026-07-28` ;
les clients plus anciens passent par la compatibilité du SDK.

---

## 7. Développement hors Docker

Linux + Node 24 : `npm run start` (ou `npm run dev:demo`), puis
`npm run mcp`. Le lanceur `scripts/mcp-stdio.sh` résout la racine du dépôt,
choisit Node 24 et fixe `CENTURION_DATA_DIR` (démo par défaut) :

```bash
claude mcp add --transport stdio centurion \
  --env CENTURION_DATA_DIR=/chemin/vers/CENTURION/data/demo \
  -- /chemin/vers/CENTURION/scripts/mcp-stdio.sh
```

```json
{
  "mcpServers": {
    "centurion": {
      "type": "stdio",
      "command": "/chemin/vers/CENTURION/scripts/mcp-stdio.sh",
      "env": { "CENTURION_DATA_DIR": "/chemin/vers/CENTURION/data/demo" }
    }
  }
}
```

Ajouter une opération : voir [AGENTS.md](../AGENTS.md#ajouter-une-opération-mcp).
