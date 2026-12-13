# Création et modération des avis

## Périmètre

Refactoring depuis `323a5b3`, sur `feature/architecture-poo` : création client,
liste administrative et modération. Les avis publics, le frontend, les dépendances
et le schéma restent inchangés. Les adaptateurs `reviewHandlers` et
`adminHandlers`, leurs exports et les réponses HTTP historiques sont conservés.

## Responsabilités

- `ReviewController` : `create`, `list`, `moderate`. Session client, réponses HTTP
  et délégation au décorateur administratif existant (contrôle initial et erreurs).
- `ReviewService` : `create`, `findAll`, `moderate`. Validation, droits client,
  propriété, commande terminée, doublon et transitions de modération.
- `ReviewRepository` : `transaction`, `findClient`, `findOwnedOrder`, `insert`,
  `findForUpdate`, `findOrder`, `moderate`, `findAll`. SQL paramétré uniquement.
- `createReviewsRouter` : mêmes chemins, méthodes, limites JSON et ordre des
  protections CSRF / JSON / session. OPTIONS continue vers le 404 historique.
- `validation/admin-input.js` : déplacement sans changement des validateurs
  partagés ; `admin.js` réexporte toujours ses validateurs historiques.

Les classes utilisent CommonJS et reçoivent leurs dépendances au constructeur.
Le service ne dépend ni d'Express ni d'`admin.js`. La transaction administrative
est injectée par le controller pour réutiliser le contrôle existant sans le copier.

## Frontières transactionnelles identifiées avant modification

1. Création : validation de la session et des entrées avant transaction ; compte
   client `FOR SHARE` ; commande filtrée par `id` **et** `user_id` `FOR SHARE` ;
   vérification `terminee` ; insertion avec `ON CONFLICT(order_id) DO NOTHING`.
   Le conflit donne 409. `is_demo` provient de la commande.
2. Modération : contrôle administratif initial avant validation ; transaction
   avec nouvelle vérification de l'administrateur `FOR SHARE` ; avis `FOR UPDATE` ;
   commande `FOR SHARE` ; vérification `terminee` avant même le replay ; décision.
   `en_attente` peut devenir `valide` ou `refuse`. Même décision : replay sans
   nouvelle écriture ; décision opposée après modération : 409.

L'ordre et le périmètre des verrous sont conservés. Le wrapper SQL existant
assure BEGIN READ COMMITTED, COMMIT, ROLLBACK et libération de la connexion.
Aucune écriture du parcours ne sort de la transaction.

## Vérification

Depuis la racine :

```powershell
npm.cmd test --prefix backend
npm.cmd audit --prefix backend
git diff --check
node backend/check-dependency-cycles.js
```

Les tests existants vérifient notamment les routes et la publication après
validation. Les nouveaux tests couvrent les sessions, comptes désactivés, rôles,
propriété, statuts, doublons, paramètres SQL, ordre des verrous, révocation avant
transaction et erreurs à chaque étape. Un test PGlite isolé vérifie des rollbacks
réels après INSERT/UPDATE et deux créations lancées ensemble.

Limite : PGlite ne démontre pas la contention de plusieurs connexions PostgreSQL.
Le script de cycles analyse les `require` relatifs littéraux des fichiers JS du
backend, hors node_modules ; il ne prétend pas résoudre des imports dynamiques.

Bilan vérifié : référence à 220 tests réussis, suite finale à **227 tests réussis**,
aucun échec ni test ignoré ; `npm audit` : **0 vulnérabilité** ;
`git diff --check` : aucune erreur ; analyse de **79 fichiers JS**, aucun cycle.
Le premier audit n'avait pas pu joindre le registre ; la nouvelle exécution avec
accès réseau a abouti. Aucun commit ni accès à la production.

## Constats préexistants, sans correction métier

- Écart fonctionnel confirmé par l'utilisateur après sa vérification du sujet
  officiel Studi : les employés doivent pouvoir valider et refuser les avis,
  et les administrateurs doivent disposer des fonctionnalités des employés.
  Actuellement, la modération HTTP est réservée aux administrateurs actifs ;
  les employés reçoivent 403. Une correction fonctionnelle distincte est à prévoir,
  avec tests des deux rôles et de leur révocation. Les autorisations actuelles
  restent volontairement inchangées dans ce refactoring.
- L'insertion utilise le statut `en_attente` par défaut du schéma existant.
- Le PDF officiel n'est pas présent dans `docs/` ; les règles n'ont pas été
  réinterprétées à partir du résumé. Fournir l'énoncé et la copie à rendre pour
  une vérification ultérieure de conformité fonctionnelle.
