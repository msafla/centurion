<p align="center">
  <picture>
    <source srcset="brand/centurion-logo-dark.svg" media="(prefers-color-scheme: dark)">
    <img src="brand/centurion-logo.svg" alt="CENTURION" width="300">
  </picture>
</p>

# Notice d'utilisation

> Version page web autonome : **[docs/notice.html](notice.html)** (mêmes contenus,
> captures intégrées, ouvrable directement dans un navigateur).

CENTURION est une application **locale**, mono-utilisateur par défaut, de suivi d'un plan
annuel de contrôles cyber et IT. Elle enregistre les occurrences de l'année,
les réalisations auditées, les justificatifs, les tendances d'un exercice à
l'autre, et propose des exports, des sauvegardes — ainsi qu'un serveur MCP pour
interroger les données depuis un assistant IA. Pour une équipe, la connexion
par annuaire LDAP ou par Google s'active par configuration, avec trois rôles
(voir [section 4](#4-travailler-en-équipe--connexion-rôles-jetons)).

> CENTURION est un outil de suivi et de traçabilité. Ses exemples ISO 27001 /
> ISAE 3402 / PCI DSS servent à illustrer le suivi ; ils ne constituent **ni
> une évaluation de conformité, ni une opinion d'assurance**.

Toutes les captures ci-dessous sont des écrans réels de la version 1.1, prises
sur le jeu de données de démonstration (`npm run dev:demo`).

---

## 1. Installation et lancement

**Plateforme supportée : Linux, via Docker** (image distroless, non-root,
système de fichiers en lecture seule). Windows et macOS ne sont pas supportés
nativement. Aucun accès réseau n'est requis au runtime.

```bash
curl -fsSLO https://github.com/msafla/centurion/releases/latest/download/compose.yaml
docker compose up -d
```

Ouvrez <http://127.0.0.1:4317> dans votre navigateur. Le port n'est publié que
sur `127.0.0.1` de l'hôte ; un seul processus peut accéder aux données (verrou
d'instance).

Le `compose.yaml` d'une release fixe l'image par son empreinte
(`ghcr.io/msafla/centurion:x.y.z@sha256:…`, amd64 et arm64). L'image est signée :
les notes de chaque release donnent la commande `cosign verify` (cosign 3 ou
plus récent).

Pour servir une équipe en HTTPS avec connexion : voir
[section 4](#4-travailler-en-équipe--connexion-rôles-jetons) et
[AUTH.md](AUTH.md).

Les données vivent dans le volume Docker `centurion-data` monté sur `/data`
(`CENTURION_DATA_DIR=/data/app` dans l'image ; le verrou d'instance
`/data/app.lock` est un frère du répertoire de données et doit rester dans le
volume inscriptible).

**Démo reproductible** (développement, Linux + Node 24 LTS `>=24 <25` et npm 11,
données fictives, horloge fixe 2028-04-15, plan 2028) :

```bash
npm run dev:demo                 # seed si vide, aucun reset implicite
npm run demo:reset -- --confirm  # retour à l'état déterministe (data/demo uniquement)
```

---

## 2. Tour des écrans

La barre de navigation en haut donne accès à toutes les pages ; le sélecteur à
droite choisit le plan annuel actif. Elle reste visible en haut de l'écran
pendant le défilement (voir [l'interface en détail](#interface-en-détail)).

### Synthèse

Vue d'ensemble du plan sélectionné. Le bandeau violet regroupe les trois taux
clés (réalisation, conformité, automatisation) : chacun affiche le pourcentage,
la fraction exacte (par exemple `6/22`) et une jauge verte proportionnelle.
Dessous : compteurs (total, à renseigner, réalisés, non réalisés) et
prochaines occurrences à traiter.

![Synthèse](screenshots/synthese.png)

### Recherche

Recherche globale sur les contrôles (code, titre, description), résultats
plafonnés à 50, contrôles archivés inclus.

![Recherche](screenshots/recherche.png)

### Plan annuel

Tableau des occurrences de l'année avec filtres (texte, référentiel, état),
pagination, et vue « Douze mois ». Le bouton **Nouveau contrôle** ouvre la
fiche de création. Dans la colonne *Conformité*, chaque état a sa couleur, son
icône et son libellé (voir [les états](#lire-les-états-dune-occurrence)).

![Plan annuel](screenshots/plan-annuel.png)

### Tendances

Évolution multi-années : pour chaque exercice, taux de réalisation et taux de
conformité côte à côte sur une même échelle de 0 à 100 %. Le survol (ou le
focus clavier) d'un exercice affiche le détail (fractions exactes, nombre
d'occurrences). Mêmes filtres que le plan, tableau détaillé et export CSV.

![Tendances](screenshots/tendances.png)

### Fiche contrôle

Définition du contrôle (référentiels, clauses, responsables…), calendrier et
aperçu de changement de planning, réalisations avec justificatifs, et historique
d'audit (qui a modifié quoi, quand). En haut à droite : **Modifier la
définition** et **Dupliquer** (copie sous un nouveau code, même planning). Sous
les clauses, un formulaire crée une nouvelle clause sans quitter la fiche.

![Fiche contrôle](screenshots/fiche-controle.png)

### Référentiels

Agrégation par référentiel (ISO 27001, ISAE 3402 Type 2, combinés) : suivi par
famille, pas une couverture certifiée.

![Référentiels](screenshots/referentiels.png)

### Archivés

Liste des contrôles archivés de tous les plans, avec leur exercice d'origine.

![Archivés](screenshots/archives.png)

### Reporting

Rapport filtrable avec exports **CSV** (toutes les occurrences filtrées) et
**PDF** (rapport paginé, borné à 1 000 occurrences).

![Reporting](screenshots/reporting.png)

### Import

Import **CSV/XLSX** revu : upload, mapping des colonnes (pré-rempli quand
l'en-tête porte le nom attendu, par exemple `code` ou `frequency_kind`), aperçu
paginé (create / update / unchanged / invalid), puis application **atomique**.

![Import](screenshots/import.png)

### Paramètres

Nom et périmètre du plan, création de l'année suivante, **sauvegardes** (créer,
restaurer avec aperçu et confirmation), **jetons d'API** (mode équipe),
**permissions MCP** et approbations des écritures proposées par un assistant IA.

![Paramètres](screenshots/parametres.png)

### Interface en détail

**Navigation toujours visible.** L'en-tête est en verre dépoli : il reste fixé en
haut de l'écran et laisse deviner, flouté, le contenu qui défile dessous. Sur le
plan annuel, la ligne de titres du tableau reste aussi visible : on sait toujours
à quelle colonne correspond une valeur, même en bas de l'année.

![Plan annuel en cours de défilement : en-tête et titres de colonnes fixes](screenshots/plan-annuel-defilement.png)

**Fenêtres de saisie.** Création d'un contrôle, réalisation, aperçu de planning :
la fenêtre s'ouvre au-dessus de la page, qui passe au second plan, floutée et
assombrie. `Échap` ou **Annuler** referment la fenêtre sans rien enregistrer.

![Fenêtre de création d'un contrôle](screenshots/dialogue.png)

**Sur mobile.** Les pages s'adaptent à un écran étroit : le bandeau de synthèse
empile les indicateurs, la navigation défile horizontalement sous le logo, et
les tableaux larges défilent dans leur propre zone.

![Synthèse sur un écran de téléphone](screenshots/mobile-synthese.png)

#### Lire les états d'une occurrence

La couleur n'est jamais le seul indice : chaque état porte aussi une icône et un
libellé, lisibles en impression noir et blanc ou par un lecteur d'écran.

| État | Icône | Couleur | Signification |
| --- | --- | --- | --- |
| À renseigner | cercle pointillé | neutre | Occurrence ouverte, rien n'est encore saisi |
| Conforme | cercle coché | vert | Réalisé et conforme |
| Partiellement conforme | triangle d'alerte | ambre | Réalisé, écarts mineurs |
| Non conforme | cercle barré | rouge | Réalisé, écarts à traiter |
| Non applicable | cercle moins | gris | Réalisé, contrôle sans objet sur la période |
| Non réalisé | cercle barré | ambre | Le contrôle n'a pas été fait |
| Supplantée | historique | gris | Remplacée après un changement de planning |

#### Accessibilité

- **Clavier** : `Tab` parcourt les liens et les champs ; le premier `Tab` fait
  apparaître le lien **Aller au contenu**, qui saute la navigation. Le focus est
  toujours signalé par un contour violet.
- **Transparence réduite** : si le système demande de réduire la transparence
  (macOS, iOS, Windows), les effets de verre et de flou sont remplacés par des
  surfaces pleines.
- **Contraste renforcé** : avec l'option de contraste élevé du système, les
  dégradés disparaissent et les bordures sont renforcées ; le mode
  « couleurs forcées » de Windows est respecté.
- **Mouvement réduit** : les animations et le défilement doux sont désactivés si
  le système le demande.

---

## 3. Les workflows du quotidien

### Créer un contrôle

Plan annuel → **Nouveau contrôle** : code, titre, description, référentiels,
fréquence (mensuel / trimestriel / semestriel / annuel / dates explicites) et
date d'ancrage. Les occurrences de l'année sont générées automatiquement.

### Renseigner une réalisation

Depuis le plan annuel, cliquez sur le badge de conformité d'une occurrence :
**FAIT** oui/non, conformité (conforme, partiellement conforme, non conforme,
non applicable — forcée à *non applicable* si FAIT = non), date de réalisation
(antérieure acceptée, future refusée), commentaire, référence de preuve.
Les corrections gardent le même identifiant et sont auditées (avant/après).

### Joindre des justificatifs

Dans la fiche contrôle, onglet **Réalisations** : déposez un fichier
(**PDF, PNG, JPEG ou TXT, ≤ 5 MiB**) sur une occurrence. Le fichier est stocké
sous le répertoire de données (hash SHA-256), téléchargeable, supprimable.
Les justificatifs sont bornés et typés, mais **non scannés par antivirus**.

### Modifier ou dupliquer un contrôle

Fiche contrôle → **Modifier la définition** : titre, description, référence,
domaine, responsable, méthode, preuve attendue, référentiels. Le code et le
planning ont leurs propres actions : **Dupliquer** crée une copie sous un
nouveau code ; l'onglet **Calendrier** change le planning avec aperçu.
Chaque modification est inscrite dans l'historique.

### Lier des clauses

Fiche contrôle → onglet **Définition** → section **Clauses** : créez une clause
(code, intitulé, référentiel facultatif) avec **Ajouter la clause**, cochez les
clauses à associer, puis **Enregistrer les clauses**. La synthèse et les
tendances agrègent alors la couverture par clause.

### Archiver un contrôle

Fiche contrôle → onglet **Calendrier** : choisissez une **date d'effet** puis
**Archiver**. Les occurrences ouvertes à partir de cette date passent
« supplantées », les réalisées sont conservées telles quelles. L'archivage est
réversible visuellement via la page **Archivés**.

### Sauvegarder et restaurer

Paramètres → **Sauvegardes** : sauvegarde cohérente (copie SQLite à chaud),
rétention 20 automatiques + manuelles, restauration journalisée avec aperçu
de 15 minutes et reprise possible après arrêt. La restauration demande une
confirmation : elle remplace les données actuelles (une sauvegarde
« pre_restore » est créée juste avant).

---

## 4. Travailler en équipe : connexion, rôles, jetons

Par défaut, CENTURION s'utilise seul, sans connexion. Pour une équipe,
l'administrateur active l'annuaire **LDAP** (OpenLDAP, Active Directory), la
connexion **Google** (ou un autre fournisseur OpenID Connect), ou les deux, et
publie CENTURION en HTTPS. Le tutoriel pas à pas est dans [AUTH.md](AUTH.md).

![Page de connexion : annuaire LDAP et Google](auth/connexion.png)

Une fois connecté, vos initiales apparaissent en haut à droite ; le survol
indique votre nom et votre rôle. L'icône à côté vous déconnecte.

![Synthèse d'un administrateur connecté](auth/session-administrateur.png)

| Rôle | Ce qu'il peut faire |
| --- | --- |
| **Lecteur** | tout consulter, exporter, télécharger les justificatifs |
| **Éditeur** | en plus : créer et modifier contrôles, réalisations, clauses, plans, imports ; approuver les propositions MCP |
| **Administrateur** | en plus : sauvegardes et restaurations, permissions MCP, gestion des comptes |

Le rôle vient de l'annuaire (groupes) ou de la liste d'adresses Google, et il
est recalculé à chaque connexion. Un lecteur voit un bandeau « lecture seule » ;
ses tentatives de modification sont refusées par le serveur.

![Plan annuel vu par un lecteur](auth/lecture-seule.png)

**Jetons d'API.** Paramètres → **Jetons d'API** : donnez un nom, une portée
(lecture, écriture, administration) et une durée, puis copiez le jeton : il
n'est affiché qu'une fois. Un script l'envoie dans l'en-tête
`Authorization: Bearer <jeton>` sur `/api/v1` (voir [API.md](API.md)). Un jeton
n'agit jamais au-delà de votre rôle ; **Révoquer** l'arrête immédiatement. Les
administrateurs voient aussi la liste des utilisateurs et peuvent désactiver un
compte.

![Jetons d'API et utilisateurs](auth/jetons-api.png)

Chaque modification est signée dans l'historique du contrôle :
`Camille Bernard <camille.bernard@example.org>`, suivi de `[jeton]` quand
l'action vient d'un script.

---

## 5. Connecter un assistant IA (MCP)

Tout ce que fait l'interface se fait aussi depuis un assistant IA (Claude Code,
Claude Desktop, Codex, Mistral Vibe, OpenCode, VS Code…) par le serveur **MCP
en stdio** de CENTURION :

1. Démarrez le backend : `docker compose up -d`
2. Dans la configuration MCP de votre hôte (ex. `.mcp.json`) :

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

En développement (hors Docker, Linux + Node 24), le lanceur
`scripts/mcp-stdio.sh` reste disponible (voir [`docs/MCP.md`](MCP.md)).

`docker compose up -d` démarre l'application ; le serveur MCP, lui, est lancé
**à la demande** par votre assistant (`docker exec -i centurion …`) et
s'arrête avec sa session. Rien d'autre à démarrer.

Le serveur fonctionne en **Code Mode**, par défaut et sans alternative : l'assistant reçoit deux outils,
`search_api` (la liste des opérations, décrites en TypeScript) et `execute`
(un script isolé qui enchaîne les appels). Les **28 opérations** couvrent les
lectures (plans, contrôles, occurrences, synthèse, tendances, rapport,
historique, recherche, clauses, référentiels, justificatifs), les exports CSV
et PDF, et les écritures (plans, contrôles, planning, archivage, clauses,
réalisations).

Par défaut, l'assistant peut lire et exporter ; les **écritures** sont
désactivées. On les active par famille dans Paramètres → Permissions MCP.
Chaque écriture ne crée qu'une **proposition** avec son diff : aucune donnée
n'est modifiée avant une approbation explicite dans Paramètres → Approbations
MCP. L'administration (comptes, jetons, sauvegardes, permissions, approbations)
n'est jamais accessible par MCP.

Voir [`docs/MCP.md`](MCP.md) pour le tutoriel pas à pas (Claude, Codex, Vibe),
la liste des opérations et les limites. Attention : les données renvoyées à l'hôte IA peuvent être
transmises par cet hôte à son fournisseur de modèle.

---

## 6. Sécurité et limites

- Par défaut, mono-utilisateur sans connexion ; l'app protège les requêtes du
  navigateur (Origin, en-tête `X-Centurion-Request`, hôte) mais pas les autres
  processus du même poste.
- En équipe : HTTPS et connexion obligatoires (le serveur refuse de démarrer
  sinon), rôles appliqués côté serveur, sessions et jetons stockés hachés.
- Aucune donnée ne quitte le serveur, sauf via le serveur MCP stdio (voir
  ci-dessus) ou ce que vous exportez.
- Pas de notion automatique de retard/SLA, pas de chiffrement applicatif, pas
  d'inviolabilité de l'audit.
- MCP en stdio uniquement (pas de transport réseau).

---

## 7. Commandes utiles

```bash
npm run check        # typecheck + lint + tests unitaires/intégration/sécurité/MCP
npm run test:e2e     # tests Playwright contre un build de production
npm run diagnose     # état rapide des artefacts de build
npm run audit:deps   # npm audit (réseau requis)
```

Régénérer les captures de cette notice :

```bash
npm run build && npm run demo:reset -- --confirm
CENTURION_DEMO=1 CENTURION_DATA_DIR="$PWD/data/demo" npm run start &
npm run capture                        # écrit docs/screenshots/*.png
```

Les captures du mode équipe (`docs/auth/*.png`) viennent de
`npm run capture:auth` : le mode d'emploi est en tête de
`scripts/capture-auth-screenshots.mjs`.
