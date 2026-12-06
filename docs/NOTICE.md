# CENTURION — Notice d'utilisation

> Version page web autonome : **[docs/notice.html](notice.html)** (mêmes contenus,
> captures intégrées, ouvrable directement dans un navigateur).

CENTURION est une application **locale**, mono-utilisateur par défaut, de suivi d'un plan
annuel de contrôles cyber et IT. Elle enregistre les occurrences de l'année,
les réalisations auditées, les justificatifs, les tendances d'un exercice à
l'autre, et propose des exports, des sauvegardes — ainsi qu'un serveur MCP pour
interroger les données depuis un assistant IA.

> CENTURION est un outil de suivi et de traçabilité. Ses exemples ISO 27001 /
> ISAE 3402 / PCI DSS servent à illustrer le suivi ; ils ne constituent **ni
> une évaluation de conformité, ni une opinion d'assurance**.

Toutes les captures ci-dessous sont des écrans réels de l'application, prises sur
le jeu de données de démonstration (`npm run dev:demo`).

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

Évolution multi-années : un point par exercice (occurrence, réalisation,
conformité) avec les mêmes filtres, tableau + graphique, et export CSV.

![Tendances](screenshots/tendances.png)

### Fiche contrôle

Définition du contrôle (référentiels, clauses, responsables…), calendrier et
aperçu de changement de planning, réalisations avec justificatifs, et historique
d'audit (qui a modifié quoi, quand).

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

Import **CSV/XLSX** revu : upload, mapping explicite des colonnes, aperçu paginé
(create / update / unchanged / invalid), puis application **atomique**.

![Import](screenshots/import.png)

### Paramètres

Nom et périmètre du plan, création de l'année suivante, **sauvegardes** (créer,
restaurer avec aperçu), **permissions MCP** et approbations des écritures
proposées par un assistant IA.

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

### Lier des clauses

Fiche contrôle → onglet **Définition** → section **Clauses** : cochez les clauses
à associer (créables via l'API `POST /api/clauses`) et enregistrez. La synthèse
et les tendances agrègent alors la couverture par clause.

### Archiver un contrôle

Fiche contrôle → onglet **Calendrier** : choisissez une **date d'effet** puis
**Archiver**. Les occurrences ouvertes à partir de cette date passent
« supplantées », les réalisées sont conservées telles quelles. L'archivage est
réversible visuellement via la page **Archivés**.

### Sauvegarder et restaurer

Paramètres → **Sauvegardes** : sauvegarde cohérente (copie SQLite à chaud),
rétention 20 automatiques + manuelles, restauration journalisée avec aperçu
de 15 minutes et reprise possible après arrêt.

---

## 4. Connecter un assistant IA (MCP)

CENTURION expose un serveur **MCP en stdio**, agnostique de l'hôte (OpenCode,
Codex, VS Code, Claude Desktop…) :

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

**Lecture seule par défaut — 10 outils** : `list_plans`, `get_plan`,
`list_controls`, `get_control`, `list_occurrences`, `get_summary`, `get_trends`,
`list_clauses`, `export_controls_csv`, `generate_report_pdf`.

Les **écritures** (`create_control`, `update_control_metadata`, `set_occurrence`)
sont désactivées par défaut. On les active par permission dans
Paramètres → Permissions MCP ; chaque appel d'écriture ne crée qu'une
proposition, et aucune donnée n'est modifiée avant une approbation explicite
dans l'UI (Paramètres → Approbations MCP).

Voir [`docs/MCP.md`](MCP.md) pour les détails (jeton runtime, limites, frontière
de confiance). Attention : les données renvoyées à l'hôte IA peuvent être
transmises par cet hôte à son fournisseur de modèle.

---

## 5. Sécurité et limites

- Par défaut, mono-utilisateur sans connexion ; l'app protège les requêtes du
  navigateur (Origin, en-tête `X-Centurion-Request`, hôte) mais pas les autres processus du même poste.
  Pour une équipe : connexion LDAP ou Google, rôles et jetons d'API, voir
  [AUTH.md](AUTH.md).
- Aucune donnée ne quitte la machine, sauf via le serveur MCP stdio (voir ci-dessus).
- Pas de notion automatique de retard/SLA, pas de chiffrement applicatif, pas
  d'inviolabilité de l'audit.
- MCP en stdio uniquement (pas de transport réseau).

---

## 6. Commandes utiles

```bash
npm run check        # typecheck + lint + tests unitaires/intégration/sécurité/MCP
npm run test:e2e     # tests Playwright contre un build de production
npm run diagnose     # état rapide des artefacts de build
npm run audit:deps   # npm audit (réseau requis)
```

Régénérer les captures de cette notice :

```bash
npm run build && npm run seed:demo
CENTURION_DATA_DIR="$PWD/data/demo" npm run start &
node scripts/capture-screenshots.mjs   # écrit docs/screenshots/*.png
```
