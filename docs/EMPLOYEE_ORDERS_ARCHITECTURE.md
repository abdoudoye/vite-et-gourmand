# Commandes côté employé : architecture

## Référence et périmètre

Branche : `feature/architecture-poo` ; référence vérifiée : **249 tests réussis**.
Le commit `72c5711` enregistre le module des comptes employés validé :
`refactor(admin-employees): implement layered employee account management architecture`.
Ses deux rapports ont été relus et le rapport d'architecture actualisé avant commit.

Le présent travail extrait uniquement les commandes côté employé : liste, détail,
acceptation et refus. L'utilisateur a validé ce travail et autorisé son commit dédié.
Les règles métier et interfaces historiques sont conservées. Aucun changement
dans `orders.js`, `order-rules.js`, `order-email.js`, le frontend, les fichiers de
session, le schéma, les dépendances, les secrets ou les paramètres de production.
Aucun accès à une base installée ou à la production.

## Analyse avant modification

Ont été relus : `AGENTS.md`, `employee-orders.js`, `orders.js`, `order-rules.js`,
`order-email.js`, `app.js`, les tests des commandes employé et client, les
validateurs partagés, les contrôles de session, les privilèges SQL et les triggers
d'historique. `docs/ESPACE_EMPLOYE.md` explicite le périmètre historique limité
aux décisions initiales. Le PDF officiel n'est pas présent dans le dépôt ;
les exigences rappelées par l'utilisateur et AGENTS.md servent à identifier les
écarts, sans inventer ni implémenter de règles manquantes.

## Frontières transactionnelles conservées

### Liste

Contrôle de session puis lecture du compte actif et de son rôle. Validation des
filtres `status`, `clientId`, `offset`, puis SELECT paginé. Pas de transaction
supplémentaire : même tri, limite de 50, paramètres séparés du SQL et mêmes
colonnes de résumé. Le total est converti en nombre, les identifiants restent
des chaînes, y compris au-delà de la précision entière de JavaScript.

### Détail

Après le contrôle initial et la validation de l'identifiant :

1. Ouverture de la transaction existante sur une seule connexion.
2. Nouvelle lecture du compte et vérification de ses droits.
3. Verrou `FOR SHARE` sur la commande, ou 404 si absente.
4. Lecture séquentielle du résumé, des coordonnées et détails, des montants et
   conditions historiques, de l'historique et des contacts.
5. COMMIT avant réponse ; toute panne de lecture provoque le rollback.

Le verrou de commande empêche qu'une décision concurrente produise un détail
mélangeant ancien résumé et nouvel historique.

### Décision

Après le contrôle initial : validation de l'identifiant et de la décision avant
l'ouverture de la transaction. La décision utilise ensuite :

1. Nouvelle lecture des droits du personnel dans la transaction.
2. Commande `FOR UPDATE`, avant toute lecture de la réservation ou écriture de stock.
3. Même statut déjà appliqué : relecture du détail et `{replayed:true}`, sans
   écriture, nouveau contact, historique ou restitution.
4. Autre statut que `en_attente` : 409. Commande absente : 404.
5. Refus : lecture de la ligne de commande ; 409 si absente ; insertion du contact
   déclaré avec action `annulation`, puis restitution d'**une unité par commande**.
6. UPDATE conditionné à `status_code='en_attente'`, avec acteur et motif.
   L'acceptation renseigne `accepted_at` et ne change pas le stock.
7. Les triggers existants datent le changement et créent l'historique. Aucune
   insertion directe dans l'historique n'est ajoutée.
8. Relecture complète du détail **avant** COMMIT. Une panne à cette étape annule
   aussi contact, stock, statut, date d'acceptation et historique.

READ COMMITTED, COMMIT, ROLLBACK et libération de la connexion restent gérés par
`database.js`. Aucun nouveau niveau d'isolation ou verrou n'est introduit.
La lecture du compte dans la transaction reste un SELECT simple, comme auparavant.

## Dépendances avec les commandes client

- Les deux parcours partagent les mêmes commandes, lignes, réservations, totaux,
  statuts et triggers d'historique, ainsi que `OrderError` et `fail` de
  `order-rules.js`. Le calcul des prix n'est ni déplacé ni dupliqué.
- La création client réserve une unité ; la modification client conserve cette
  réservation. L'acceptation employé ne réserve pas de nouveau stock.
- Modification/annulation client et décision employé prennent le même verrou
  `FOR UPDATE` de commande. Pour les commandes existantes, l'ordre reste
  commande puis stock/menu. Le parcours employé ne prend aucun verrou utilisateur
  après le verrou de commande et n'ajoute pas le verrou consultatif client.
- Le refus et l'annulation client peuvent restituer une unité, chacun sous le
  verrou de commande et après examen de l'état. Un seul peut sortir de
  `en_attente` ; le second rencontre un état terminal ou un replay sans restitution.
- L'annulation client conserve son endpoint, son statut `annulee`, ses validations
  et son 204. Le personnel ne reçoit pas un nouvel endpoint d'annulation.
- La confirmation email appartient à la création/modification client dans
  `orders.js`, après sa transaction. Aucune décision employé n'envoie de
  notification ou n'écrit dans l'outbox. Le cas client d'échec SMTP reste intact.

## Fichiers et méthodes

| Fichier | État | Responsabilités |
| --- | --- | --- |
| `backend/src/controllers/EmployeeOrderController.js` | Créé | Classe : `protect`, `list`, `detail`, `decision`. Contrôle de session, liaison des handlers, délégation métier et réponses/erreurs HTTP. Conserve `req.staff`. |
| `backend/src/services/EmployeeOrderService.js` | Créé | Classe : `authorize`, `findAll`, `readDetail`, `detail`, `decision`. Droits métier, filtres, transitions, orchestration transactionnelle et DTO. Exporte `validateDecision` et `STATUSES` historiques. |
| `backend/src/repositories/EmployeeOrderRepository.js` | Créé | Classe : `isAvailable`, `transaction`, `findStaff`, `findAll`, `lockForShare`, `findForUpdate`, `findSummary`, `findDetails`, `findAmounts`, `findHistory`, `findContacts`, `findMenuItem`, `recordContact`, `restoreStock`, `updateStatus`. SQL paramétré et passage de la fonction de requête transactionnelle. Exporte `STAFF_SQL`. |
| `backend/src/routes/employee-orders.routes.js` | Créé | Fonction `createEmployeeOrdersRouter` : trois routes historiques, session, CSRF, parsing JSON. |
| `backend/employee-orders.js` | Modifié | Façade d'assemblage ; conserve `employeeOrderHandlers({database,now})`, les trois handlers et tous les exports historiques. |
| `backend/app.js` | Modifié | Monte le routeur, sans changement des routes client. |
| `backend/employee-order-architecture.test.js` | Créé | Neuf tests ciblés avec dépendances simulées et HTTP local. |
| `backend/employee-orders.test.js` | Modifié | Douze tests existants conservés, trois tests SQL supplémentaires ; injections de pannes et mailer simulé dans la fixture. |
| `docs/EMPLOYEE_ORDERS_ARCHITECTURE.md` | Créé | Présent rapport. |
| `docs/EMPLOYEE_ORDERS_LIMITES_EXISTANTES.md` | Créé | Écarts Studi et faiblesses préexistantes, séparés de l'architecture. |

CommonJS et classes JavaScript sont utilisés. Le service reçoit le repository et
l'horloge ; le controller reçoit le service et l'horloge. Le repository reçoit
la base, sans charger de configuration ou de client PostgreSQL. Le validateur
d'identifiant commun est réutilisé à l'identique ; les validations de décision
sont déplacées sans changement. Aucune dépendance vers la façade depuis les couches.

## Contrats et protections

- Employés et administrateurs actifs autorisés. Client : 403 ; session absente,
  expirée ou compte inactif : 401. Même relecture des droits avant chaque action
  et dans les transactions du détail et des décisions.
- `GET /api/employee/orders` et `GET /api/employee/orders/:id` conservent leurs
  réponses 200, HEAD implicite, projections et `Cache-Control: no-store`.
- `POST /api/employee/orders/:id/decision` garde le contrôle CSRF avant JSON
  limité à 4 ko, puis la session. JSON invalide : 400 ; trop volumineux : 413.
- OPTIONS et méthodes non déclarées conservent le comportement de routage
  historique. Un GET `/orders/extra` correspond à `:id` et contrôle les droits
  avant de rejeter l'identifiant en 404.
- Décisions limitées à `accepte` et `refusee`. Refus : motif non vide, trim,
  maximum 500 caractères et mêmes caractères interdits ; contact `telephone`
  ou `email`, date UTC ISO valide non future, normalisée en millisecondes.
- L'acceptation garde son motif fixe et ne requiert pas de contact. Les champs
  supplémentaires historiquement ignorés restent ignorés, sans durcissement implicite.
- Même statut cible : replay après validation du formulaire ; autre état terminal :
  409. Mêmes textes d'erreur ; pannes masquées en 503 sans SQL ni donnée personnelle.
- Aucun total ni snapshot de commande n'est modifié par ce module.

## Tests et niveau de preuve

Les neuf nouveaux tests couvrent les interfaces et validations, les rôles et
sessions, tous les statuts filtrables, les filtres combinés, la pagination,
les identifiants bigint, les requêtes paramétrées, l'injection des dépendances,
la cohérence du détail, la révocation avant transaction, l'ordre des écritures,
les replays et conflits, les commandes incomplètes, les erreurs à chaque étape
et les contrats HTTP/CSRF/JSON.

Les trois nouveaux tests SQL vérifient, sur le schéma complet et le profil
restreint en mémoire : rollback après insertion du contact, restitution, UPDATE
et chacune des lectures finales ; restauration de `accepted_at` et de l'historique
après échec ; absence de modification ou réémission des confirmations client,
y compris lorsqu'une panne SMTP les a laissées en attente.

Les tests existants lancent aussi des appels HTTP avec `Promise.all` : double
acceptation/refus, décisions opposées, refus contre annulation client et acceptation
contre annulation client. **Il s'agit de concurrence simulée dans PGlite**, moteur
en mémoire qui sérialise ses transactions. Les rollbacks et triggers y sont réels,
mais cela ne démontre pas la contention et les attentes de verrous entre plusieurs
connexions PostgreSQL. **Aucun test multi-connexion PostgreSQL n'a été exécuté.**
Les tests de doubles vérifient l'ordre des requêtes, pas l'efficacité des verrous.

L'analyse des cycles couvre les `require` relatifs littéraux, hors `node_modules`,
et ne résout pas les imports construits dynamiquement. Aucun envoi SMTP réel.

## Vérification depuis la racine

```powershell
npm.cmd test --prefix backend
npm.cmd audit --prefix backend
git diff --check
node backend/check-dependency-cycles.js
```

Résultats observés : **261 tests réussis** (249 de référence et 12 nouveaux),
aucun échec, aucun test ignoré ; **0 vulnérabilité** à l'audit npm ;
`git diff --check` sans erreur ; **94 fichiers JavaScript analysés, aucun cycle**.
Ces résultats correspondent au bilan avant commit du module des commandes employé.
Le commit dédié autorisé porte le message
`refactor(employee-orders): implement layered employee order management architecture`.
Aucun push, merge, déploiement ou accès à la production n'a été effectué.
