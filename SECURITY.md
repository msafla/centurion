# Politique de sécurité

## Versions supportées

Seule la lignée 1.0.x reçoit des correctifs de sécurité.

## Signaler une vulnérabilité

Merci de ne pas ouvrir d'issue publique. Utilisez le *Private Vulnerability
Reporting* de GitHub : onglet **Security** du dépôt `msafla/centurion`, puis
« Report a vulnerability ».

## Modèle de menace (rappel)

- Par défaut, application mono-utilisateur sans connexion, à l'écoute
  uniquement sur `127.0.0.1` ; la protection vise les requêtes du navigateur,
  pas les autres processus du même poste.
- Exposition à une équipe : authentification LDAP ou OIDC obligatoire, HTTPS
  obligatoire (le serveur refuse de démarrer sinon), trois rôles, jetons d'API
  hachés, à portée limitée, expirants et révocables. Détails :
  [docs/AUTH.md](docs/AUTH.md#8-sécurité--ce-que-fait-centurion).
- Image publiée sur GHCR signée avec cosign (sans clé), avec SBOM et
  provenance SLSA ; publication bloquée si Trivy trouve une vulnérabilité
  HIGH ou CRITICAL corrigeable.
- En déploiement Docker, le conteneur tourne non-root (UID 65532), avec un
  système de fichiers racine en lecture seule, sans capabilities, et le port
  publié uniquement sur `127.0.0.1` de l'hôte.
- Aucun chiffrement applicatif, aucune inviolabilité de l'audit.
- Les justificatifs sont bornés et typés, mais ne sont pas scannés par
  antivirus.
- MCP stdio uniquement (pas de transport réseau) ; la route interne du MCP
  n'accepte que la boucle locale. Les données renvoyées à un host IA peuvent
  être transmises par ce host à son fournisseur.
- Approbation des propositions MCP et permissions MCP : session navigateur
  obligatoire, jamais par jeton d'API.
