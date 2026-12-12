# Authentification et sessions : limites préexistantes conservées

Cette refactorisation conserve le comportement existant. Les points ci-dessous
ne sont pas des protections nouvellement ajoutées ni des changements métier.

- La limitation des connexions reste en mémoire, par IP et par processus Node.js.
  Plusieurs processus ont donc des compteurs indépendants ; un redémarrage les
  réinitialise. Le stockage PostgreSQL des sessions ne partage pas ces compteurs.
- Le stockage local des sessions reste réservé à l'usage hors production dans la
  configuration normale. La configuration de production exige PostgreSQL.
  L'injection explicite d'un store, utilisée dans les tests, conserve son interface.
- Le store PostgreSQL ignore les sessions expirées à la lecture. Il ne supprime
  pas automatiquement toutes les anciennes lignes ; aucun traitement périodique
  de nettoyage n'est ajouté par cette refactorisation.
- Lorsqu'une destruction de session échoue à la déconnexion, la réponse reste
  `503` et la déconnexion n'est pas confirmée. L'invalidation du stockage ne peut
  pas être garantie tant que le store reste indisponible.

Toute évolution de ces comportements devra faire l'objet d'une modification
explicite avec ses propres tests. Aucun accès à une base de production n'est
nécessaire pour les vérifier : les tests utilisent des doubles ou PostgreSQL WASM
en mémoire.
