# Audit global de l'architecture POO — Vite & Gourmand

## 1. Conclusion et périmètre

Audit initial du **13 décembre 2026**, branche locale `feature/architecture-poo`,
au commit `f9857db`, actualisé après les deux corrections autorisées :

- **A01 — `f7ae93f`** : `fix(routes): preserve parent parameter callbacks`.
- **A02 — `5c621cc`** : `refactor(admin): isolate administrative access repository`.

La référence de non-régression avant ces corrections était de 277 tests réussis.

**Conclusion : les dix modules disposent de couches identifiables, de classes
composables et de dépendances injectées. La suite passe, mais le résultat n'est
ni une architecture entièrement homogène ni une conformité ECF complète.**
**A01 et A02 sont résolues** : callbacks parents préservés dans l'application,
factories conservées et SQL administratif isolé dans un repository partagé.
Les autres réserves et écarts fonctionnels restent ouverts. A03 et les conventions
transactionnelles n'ont pas été modifiés.

L'audit initial était en lecture seule. La présente actualisation accompagne
uniquement les corrections A01/A02 autorisées et leurs tests. Dépendances,
frontend, schéma, configuration et données installées restent inchangés.
Ce rapport et la fiche pédagogique sont finalisés pour le commit documentaire autorisé.
Les tests utilisent leurs données et ressources jetables.
Aucun script de connexion/provisionnement réel, push, merge, déploiement ou accès
à la production n'a été exécuté. Aucun secret n'est reproduit dans ce rapport.

## 2. Références, méthode et résultats

- Référence du code applicatif après corrections : `5c621cc` ; `develop` local :
  `1e5a34a8dc4f96d8cd05ecdaeb899dfb80009a54`, également ancêtre commun.
- Au commit applicatif `5c621cc`, douze commits d'avance sur `develop`, dont le correctif antérieur
  `2624081 fix(security): update cross-spawn dependency`.
- Diff du code au commit `5c621cc` : **85 fichiers**, 5 206 insertions et 821 suppressions,
  hors le présent lot documentaire et la mise à jour du README.
- Environnement observé : Node **v26.13.0**, npm **11.20.0**, Windows/PowerShell.
- Lecture des sources backend, points d'entrée et outils, des tests, d'AGENTS.md,
  des contraintes/privilèges SQL et des rapports des modules.
- Analyse statique des dépendances, recherche ciblée de secrets dans les fichiers
  suivis, comparaison du diff et vérifications différentielles en mémoire.
- La comparaison initiale utilisait `develop` local ; la référence distante sera vérifiée après `git fetch` avant la préparation finale de la Pull Request.

| Vérification exécutée | Résultat observé |
| --- | --- |
| `npm.cmd test --prefix backend` | **292 réussis**, 0 échec, 0 ignoré ; 33 fichiers de tests. A01 : 284 succès ; A02 : 292 succès |
| `npm.cmd audit --prefix backend --json` | **0 vulnérabilité** signalée, 101 dépendances recensées |
| `git diff --check` | Code de sortie 0, aucune erreur |
| `git diff --check develop..HEAD` | Code de sortie 0, aucune erreur |
| `node backend/check-dependency-cycles.js` | **102 fichiers JavaScript**, aucun cycle détecté |
| Comparaison différentielle HTTP `develop` / HEAD | **260 scénarios comparés**, aucune différence sur réponses, headers sélectionnés et traces SQL simulées |
| Comparaison de validateurs | **477 entrées comparées**, aucune différence de résultat ou erreur |
| Routes déclarées | **28 de chaque côté**, mêmes couples méthode/chemin |
| Exports de huit façades historiques | Mêmes noms exportés ; dix constantes SQL/statuts/durée vérifiées identiques |
| Comparaison différentielle `app.param("id")` | **40 cas comparés**, aucune différence ; invocation unique, poursuite, refus, erreur levée/transmise, HEAD |

Les comparaisons différentielles chargent les sources de `develop` en mémoire
avec un chargeur CommonJS isolé. Elles démarrent deux serveurs HTTP locaux avec
bases simulées indépendantes, sans checkout ni écriture de code. Les cas couvrent
anonyme, client, employé et administrateur, lectures, mutations invalides et
quelques mutations valides, méthodes et variantes d'URL. Elles ne constituent
pas une comparaison exhaustive des données SQL réelles de toutes les branches
de code. Les cas de succès métier sont complétés par la suite PGlite actuelle.
Les 477 entrées concernent inscription, employé, menu, décision employé et IDs.
La suite complète a également été relancée après les deux commits : 292 succès,
aucun échec ou test ignoré. Les contrôles finaux de whitespace, cycles et les
comparaisons différentielles passent. Le lot documentaire et la préparation du texte de Pull Request sont autorisés ; push et création de PR restent manuels.

## 3. Arborescence suivie du backend

Vue des fichiers suivis ; `node_modules`, journaux ignorés et caches sont exclus.
Les 33 fichiers de tests sont listés au §9. Il n'y a pas de fichier `backend/index.js`.

```text
backend/
├── server.js                         démarrage et arrêt
├── app.js                            composition Express et branchement HTTP
├── config.js                         environnement et configuration PostgreSQL
├── database.js                       pool, contrôle de privilèges, transactions
├── package.json / package-lock.json
├── admin.js                          assemblage admin et contrôle partagé sans SQL
├── auth.js / auth-session.js          façades historiques
├── registration.js / menus-repository.js
├── orders.js / employee-orders.js / reviews.js
├── order-rules.js                    règles pures et OrderError
├── order-email.js / welcome-email.js  contenu et transport SMTP
├── check-db.js / audit-registration.js
├── provision-demo-admin.js / provision-demo-employee.js
├── check-demo-admin.ps1 / check-dependency-cycles.js
├── *.test.js                         33 fichiers, inventaire au §9
└── src/
    ├── controllers/
    │   ├── MenuController.js
    │   ├── ReferenceController.js
    │   ├── PublicReviewController.js
    │   ├── RegistrationController.js
    │   ├── AuthController.js
    │   ├── ReviewController.js
    │   ├── AdminMenuController.js
    │   ├── AdminEmployeeController.js
    │   ├── EmployeeOrderController.js
    │   └── CustomerOrderController.js
    ├── services/
    │   ├── MenuService.js
    │   ├── ReferenceService.js
    │   ├── PublicReviewService.js
    │   ├── RegistrationService.js
    │   ├── AuthService.js
    │   ├── ReviewService.js
    │   ├── AdminMenuService.js
    │   ├── AdminEmployeeService.js
    │   ├── EmployeeOrderService.js
    │   └── CustomerOrderService.js
    ├── repositories/
    │   ├── AdminAccessRepository.js
    │   ├── MenuRepository.js
    │   ├── ReferenceRepository.js
    │   ├── PublicReviewRepository.js
    │   ├── RegistrationRepository.js
    │   ├── AuthRepository.js
    │   ├── ReviewRepository.js
    │   ├── AdminMenuRepository.js
    │   ├── AdminEmployeeRepository.js
    │   ├── EmployeeOrderRepository.js
    │   └── CustomerOrderRepository.js
    ├── routes/
    │   ├── menus.routes.js
    │   ├── references.routes.js
    │   ├── public-reviews.routes.js
    │   ├── registration.routes.js
    │   ├── auth.routes.js
    │   ├── reviews.routes.js
    │   ├── admin-menus.routes.js
    │   ├── admin-employees.routes.js
    │   ├── employee-orders.routes.js
    │   └── customer-orders.routes.js
    ├── middlewares/sameOriginMutation.js
    ├── validation/admin-input.js
    └── sessions/
        ├── LocalSessionStore.js
        ├── PostgresSessionStore.js
        ├── constants.js
        ├── session-actions.js
        ├── session-config.js
        └── session-digest.js
```

## 4. Les dix modules et les classes réelles

| Module | Classes controller / service / repository | Responsabilités principales |
| --- | --- | --- |
| Catalogue public | `MenuController`, `MenuService`, `MenuRepository` | Liste, ID de menu numérique sûr, requête agrégée images/plats/allergènes sans produit cartésien |
| Référentiels administratifs | `ReferenceController`, `ReferenceService`, `ReferenceRepository` | Thèmes/régimes, deux lectures ; autorisation via décorateur administratif injecté |
| Avis publics | `PublicReviewController`, `PublicReviewService`, `PublicReviewRepository` | Vingt derniers avis validés de commandes terminées, sans coordonnées client |
| Inscription | `RegistrationController`, `RegistrationService`, `RegistrationRepository` | Format HTTP, limitation, validation, Argon2id, CTE atomique utilisateur/adresse/outbox |
| Authentification et sessions | `AuthController`, `AuthService`, `AuthRepository` ; deux stores | Connexion, identité courante, déconnexion, rôle actif, fixation/expiration/persistance des sessions |
| Avis client et modération | `ReviewController`, `ReviewService`, `ReviewRepository` | Création propriétaire après commande terminée, doublon, liste et transitions de modération |
| Menus administratifs | `AdminMenuController`, `AdminMenuService`, `AdminMenuRepository` | Liste, validations, empreinte, références et mise à jour sous verrou |
| Comptes employés | `AdminEmployeeController`, `AdminEmployeeService`, `AdminEmployeeRepository` | Liste, création du rôle employé imposé, hachage, outbox, désactivation idempotente |
| Commandes employé | `EmployeeOrderController`, `EmployeeOrderService`, `EmployeeOrderRepository` | Filtres, détail cohérent, acceptation/refus, contact, restitution et historique |
| Commandes client | `CustomerOrderController`, `CustomerOrderService`, `CustomerOrderRepository` | Contexte, devis, confirmation/modification, idempotence, stock, consultation et annulation |

Il existe **31 classes de couches**, dont le nouveau `AdminAccessRepository`
partagé par les contrôles administratifs, deux stores héritant de `express-session.Store`,
et trois classes d'erreur (`OrderError`, `AuthError`, `RegistrationError`). Les
controllers lient leurs méthodes, les services orchestrent leurs dépendances,
les repositories encapsulent le SQL. Les stores justifient un héritage imposé
par la bibliothèque ; les autres objets utilisent surtout la composition.

Les services de simple lecture sont minces, mais séparent une interface métier
de l'accès SQL et permettent l'injection dans les tests. Aucun besoin démontré
d'une classe de base universelle, d'un ORM, d'une classe par règle de prix ou d'un
framework d'injection. Les fonctions pures de prix restent pertinentes.

### Diagramme de classes — dépendances des couches

Les flèches représentent des dépendances injectées, pas un héritage artificiel.
La configuration, le pool et le mailer sont des objets/fonctions, pas des classes
inventées pour le diagramme.

```mermaid
classDiagram
  MenuController --> MenuService
  MenuService --> MenuRepository
  ReferenceController --> ReferenceService
  ReferenceService --> ReferenceRepository
  PublicReviewController --> PublicReviewService
  PublicReviewService --> PublicReviewRepository
  RegistrationController --> RegistrationService
  RegistrationService --> RegistrationRepository
  AuthController --> AuthService
  AuthService --> AuthRepository
  ReviewController --> ReviewService
  ReviewService --> ReviewRepository
  AdminMenuController --> AdminMenuService
  AdminMenuService --> AdminMenuRepository
  AdminEmployeeController --> AdminEmployeeService
  AdminEmployeeService --> AdminEmployeeRepository
  EmployeeOrderController --> EmployeeOrderService
  EmployeeOrderService --> EmployeeOrderRepository
  CustomerOrderController --> CustomerOrderService
  CustomerOrderService --> CustomerOrderRepository
  class AdminAccessRepository {
    findById(id, options)
  }
  class LocalSessionStore {
    get(sid, callback)
    set(sid, data, callback)
    destroy(sid, callback)
  }
  class PostgresSessionStore {
    get(sid, callback)
    set(sid, data, callback)
    destroy(sid, callback)
  }
  note for CustomerOrderService "repository, config, mailer, now et uuid injectes"
  note for AdminMenuController "protect et transaction injectes depuis admin.js"
  note for AdminAccessRepository "Utilise par adminFor dans admin.js ; query injectee et FOR SHARE si verrouille"
  note for AdminEmployeeService "Utilise la fonction validateRegistration exportee par le module RegistrationService ; aucune instance de ce service injectee"
  note for ReviewController "creation et moderation assemblees dans deux facades"
  note for PostgresSessionStore "database injectee ; SQL de persistance des sessions"
```

### Injection et dépendances observées

`server.js` charge l'environnement et assemble la base/le mailer ; `app.js`
compose Express, les sessions et plusieurs modules. Les façades `admin.js`,
`orders.js`, `employee-orders.js`, `reviews.js` complètent cet assemblage.
Les constructeurs reçoivent leurs collaborateurs ; horloges, outils Argon2,
actions de session et UUID sont injectables selon les besoins du module.

Aucun `req`/`res` manipulé dans les services/repositories, et aucun SQL métier
dans les controllers/services examinés. Les paramètres nommés `query` désignent
soit un objet de filtres, soit une fonction de requête transactionnelle, jamais
une requête HTTP complète. Cette surcharge de vocabulaire reste perfectible.

Corrections réalisées et réserves architecturales :

- A02 : `adminFor` conserve la décision d'autorisation, sans SQL. Il appelle
  `AdminAccessRepository.findById(id, options)`, qui ne décide pas des droits.
  Le repository conserve exactement la projection et les deux variantes du SELECT.
  La lecture initiale utilise `database.query` ; la lecture verrouillée reçoit la
  fonction `query` de la transaction existante. Pas de cache ni de nouveau service.
  `admin.js` demeure un point d'assemblage avec décorateur HTTP et enveloppe
  transactionnelle : cette organisation n'a pas été harmonisée pendant A02.
- `app.js` conserve le health check SQL (`SELECT 1`), le dashboard délégué à
  `admin.js` et la route racine. Le health check est une préoccupation technique,
  pas une règle métier nécessitant trois nouvelles classes.
- `ReviewController` reçoit encore la base pour un test de disponibilité, en
  plus du service ; les controllers administratifs reçoivent une transaction
  provenant d'une façade. Les frontières sont fonctionnelles mais hétérogènes.
- Les transactions passent tantôt un objet `tx`, tantôt une fonction `query`,
  tantôt un callback injecté par le controller. Aucun défaut atomique trouvé
  dans les parcours testés, mais la convention devrait être clarifiée.
- `AdminEmployeeService` réutilise le validateur exporté de `RegistrationService`.
  Pas de duplication, mais un couplage entre services ; une extraction future
  de validation partagée pourrait être pertinente sans créer une classe.
- Gardes de session, messages d'indisponibilité et envoi/marquage d'outbox ont des
  répétitions. Les politiques diffèrent : ne pas les fusionner sans préserver
  codes HTTP, compteurs, durée d'occupation et résultats `pending`/`disabled`.
- Contraintes JS et SQL se recouvrent volontairement pour protéger l'intégrité.
  Cette défense supplémentaire n'est pas une duplication inutile à supprimer.

## 5. Transactions et diagramme de séquence

| Parcours | Frontière et verrous |
| --- | --- |
| Inscription | Une instruction CTE crée utilisateur, adresse et outbox ; atomicité de l'instruction, sans BEGIN supplémentaire |
| Création employé | Hachage avant transaction ; administrateur `FOR SHARE`, INSERT employé et outbox ; SMTP après commit |
| Désactivation employé | Administrateur `FOR SHARE`, cible `FOR UPDATE`, replay sans réécriture |
| Menu admin | Administrateur `FOR SHARE`, menu `FOR UPDATE`, empreinte, thèmes/régimes, UPDATE et nouvelle empreinte |
| Avis client | Compte `FOR SHARE`, commande propriétaire `FOR SHARE`, statut terminé, INSERT avec conflit unique |
| Modération | Administrateur `FOR SHARE`, avis `FOR UPDATE`, commande `FOR SHARE`, transition/replay et auteur/date |
| Détail employé | Relecture des droits, commande `FOR SHARE`, détail/historique/contacts cohérents avant commit |
| Décision employé | Relecture des droits, commande `FOR UPDATE`, contact/refus, restitution éventuelle, statut et relecture ; historique par trigger |
| Devis client | Lectures et INSERT du devis sans réservation ; pas de transaction englobante supplémentaire |
| Confirmation client | Verrou consultatif client, reçu, devis propriétaire ; commande `FOR UPDATE` si modification, puis menu `FOR UPDATE`, recalcul, écritures, outbox/reçu, relecture |
| Annulation client | Verrou consultatif client, commande propriétaire `FOR UPDATE`, replay ou restitution unique et statut |

`database.js` impose `BEGIN ISOLATION LEVEL READ COMMITTED`, contrôle le compte
technique et ses privilèges, commit/rollback et libère la connexion. Les échecs
de rollback écartent la connexion du pool. Les tests de wrapper utilisent un pool
simulé ; les tests PGlite vérifient les opérations métier mais pas ce pool réel.

```mermaid
sequenceDiagram
  actor Client
  participant HTTP as Routes Express / CSRF / session
  participant C as CustomerOrderController
  participant S as CustomerOrderService
  participant R as CustomerOrderRepository
  participant W as Wrapper database.js
  participant DB as PostgreSQL
  participant M as Mailer injecte
  Client->>HTTP: POST /api/orders/quote (saisie)
  HTTP->>C: quote(req,res)
  C->>S: authorize(userId), quote(customer,id,body)
  S->>R: menu, distance et eventuelle commande proprietaire
  R->>DB: SELECT parametres
  S->>S: validateOrder, priceOrder, empreintes
  S->>R: saveQuote (15 minutes, aucun stock reserve)
  R->>DB: INSERT devis
  C-->>Client: 200 prix detaille et quoteId
  Client->>HTTP: POST /api/orders (quoteId, idempotencyKey)
  HTTP->>C: create(req,res)
  C->>S: authorize puis create(customer,body)
  S->>R: transaction(work)
  R->>W: database.transaction(work)
  W->>DB: controle du compte puis BEGIN READ COMMITTED
  S->>R: lockCustomer, findClient, findReceipts
  R->>DB: verrou consultatif puis SELECT
  alt Paire deja confirmee
    S->>R: findOrder du proprietaire
    R->>DB: SELECT
    W->>DB: COMMIT apres retour du callback
    C-->>Client: 200 replay, aucune ecriture ni email
  else Nouvelle confirmation
    S->>R: devis proprietaire et valide
    opt Modification
      R->>DB: commande FOR UPDATE et empreinte
    end
    R->>DB: menu FOR UPDATE et distance valide
    S->>S: recalcul, comparaison des empreintes
    S->>R: reservation si creation, commande et ligne
    R->>DB: UPDATE/INSERT parametres, triggers existants
    S->>R: outbox, recu, relecture du total
    R->>DB: INSERT puis SELECT
    W->>DB: COMMIT apres retour du callback
    opt Transport configure
      S->>M: sendOrderConfirmation
      S->>R: markConfirmationSent si succes
      R->>W: database.query
      W->>DB: UPDATE outbox hors transaction metier
    end
    C-->>Client: 201 order et confirmationEmail sent/pending
  end
  Note over S,DB: Une erreur avant commit annule toutes les ecritures metier.
  Note over S,M: Une panne SMTP apres commit conserve la commande et l'outbox.
  Note over R,DB: Les requetes transactionnelles utilisent la fonction query liee a la connexion du wrapper.
```

## 6. Audit de sécurité

| Contrôle | Constat et limites |
| --- | --- |
| Authentification | Argon2id, réponse générique pour identifiants invalides, hachage de secours pour compte absent ; compte actif et rôle provenant de la base |
| Autorisations | Contrôles serveur sur chaque famille protégée ; client uniquement sur commandes client, personnel sur commandes employé, administrateur seul sur `/api/admin/*` |
| Mots de passe | Inscription/employé : 10–128 caractères, catégories imposées, Argon2id mémoire 65 536 Kio, 3 passes, parallélisme 1 ; aucune réponse ou email contenant le mot de passe/hachage |
| Sessions | Régénération à connexion, sauvegarde attendue, destruction/nettoyage après échec ; durée 2 h, SID haché dans les stores ; expiration à la plus petite durée cookie/connexion |
| Cookies | HttpOnly, SameSite=Lax, Secure et préfixe `__Host-` en configuration de production ; stockage PostgreSQL et origine HTTPS exigés dans cette configuration |
| CSRF | Mutations authentifiées : en-tête non simple, Origin, Fetch Metadata, absence de CORS permissif ; HTTPS vérifié en production. Inscription publique : JSON obligatoire, aucune session créée, pas le même middleware CSRF |
| Entrées | Validation serveur, bornes, textes et dates contrôlés ; différences de restrictions de texte documentées ; champs inconnus ignorés ou refusés selon contrat historique |
| SQL | Valeurs paramétrées. L'INSERT générique du repository client interpole uniquement tables/colonnes fixes du code ; aucune donnée HTTP ne fournit d'identifiant SQL |
| Propriété | IDs client dans les SELECT des commandes/devis, y compris modification/annulation ; tests d'accès croisé entre clients |
| Prix | Calcul serveur en centimes/BigInt, distance serveur sourcée et non expirée ; recalcul et empreintes avant confirmation ; paramètres navigateur ignorés |
| Idempotence | Verrou consultatif, reçus uniques et normalisation UUID ; rejouages sans seconde réservation/outbox ; clés/paires incohérentes en 409 |
| Stocks/historique | Décrément conditionnel, contrainte non négative, verrous de commande partagés entre parcours, restitution unique, triggers et snapshots SQL |
| Notifications | Outbox atomique avec métier, SMTP après commit, échec conservé ; pas de livraison exactement une fois ni de worker de reprise identifié |
| Compte PostgreSQL | `vg_app` imposé, contrôle de privilèges avant requêtes/transactions, TLS distant requis ; rôles métier contrôlés par Express, pas par RLS |
| Journaux | Erreurs SQL/SMTP/session masquées aux frontières ; scripts de provisioning renvoient des diagnostics filtrés ; aucun de ces outils réels n'a été lancé |

**Secrets :** recherche initiale sur les 164 fichiers suivis de `f9857db` pour clés privées,
formats de jetons usuels, URI avec identifiants et affectations de secrets.
Aucun secret réel identifié. Les candidats sont des valeurs fictives de tests
et un message de validation ; aucune valeur n'a été imprimée par le scan.
Les trois champs sensibles examinés de `.env.example` sont vides ; aucun `.env`
réel, fichier de clé ou fichier d'identifiants usuel n'est suivi.
`.gitignore` exclut ces fichiers. Cette recherche heuristique ne certifie pas
l'absence de tout format de secret et **ne scanne pas exhaustivement tous les
anciens objets Git**. Les fichiers locaux ignorés n'ont pas été lus.

Réserves de sécurité existantes : limitations de tentatives en mémoire par
processus ; pas de quota/entretien identifié pour les devis ; sessions expirées
non purgées globalement ; relecture des comptes sans verrou dans transactions
client/employé, donc révocation après lecture non synchronisée. Aucun exploit
critique n'est démontré par cet audit ; cela ne signifie pas sécurité exhaustive.

## 7. Non-régression face à develop

Le diff ne touche **ni frontend, ni SQL, ni `package.json`, ni configuration,
wrapper de base, serveur, règles de prix ou contenu des emails**. Le seul
changement de dépendance est `cross-spawn` **7.0.6 → 7.1.2** dans le lockfile,
porté par le commit de sécurité antérieur aux refactorisations ; aucune nouvelle
dépendance architecturale n'a été ajoutée.

Les messages, autorisations, montants, limites de corps, ordres des verrous et
projections ont été examinés avec les sources d'origine, les tests et les
comparaisons différentielles. Les huit façades gardent les mêmes exports.
Les constantes vérifiées sont `MENUS_SQL`, `LOGIN_SQL`, `ME_SQL`,
`SESSION_DURATION`, `REGISTER_SQL`, `MENU_SQL`, `CLIENT_SQL`, `ORDER_SELECT`,
`STATUSES`, `STAFF_SQL`.

**Régression A01 reproduite avant correction :** avec un callback ajouté par
`app.param("id", callback)` à l'application retournée par `createApp`, callback
qui lève une erreur contrôlée de test, `develop` répond 503 tandis que HEAD
répond 401 sur ces exemples anonymes :

- `GET /api/employee/orders/1` ;
- `POST /api/admin/menus/1` ;
- `POST /api/admin/employees/1/deactivate` ;
- `POST /api/orders/1/review`.

Cause : les paramètres des routeurs enfants ne déclenchent plus les callbacks
de paramètres de l'application parente. Le même essai sur `GET /api/orders/1`
donnait 503 dans les deux versions : l'enregistrement client direct préservait ce
comportement. Le code applicatif ne déclare pas de callback parent actif hors test.

**Correction A01 (`f7ae93f`) :** les quatre modules de routes concernés exposent
désormais `registerEmployeeOrderRoutes`, `registerAdminEmployeeRoutes`,
`registerAdminMenuRoutes` et `registerReviewRoutes`. `app.js` les appelle sur
l'application parente, aux mêmes emplacements. Chaque déclaration de route reste
unique. Les factories `create…Router` historiques réutilisent ces déclarations et
conservent leur sortie OPTIONS historique pour un usage autonome.

Les six chemins corrigés sont le détail employé (GET et HEAD), la décision employé,
la désactivation d'employé, la modification de menu, la modération d'avis et le
dépôt d'avis client. Les sept nouveaux tests de `route-parameter-callbacks.test.js`
vérifient invocation unique, poursuite, refus, erreurs, HEAD, `next('route')`,
gardes et limites JSON, ainsi que l'équivalence des factories avec l'enregistrement
direct. Les 40 comparaisons de callbacks avec `develop` n'ont plus de différence.

**Correction A02 (`5c621cc`) :** huit nouveaux tests dans
`admin-access-repository.test.js` couvrent les projections, valeurs paramétrées,
absence de décision métier dans le repository, connexion transactionnelle imposée
au parcours verrouillé, neuf gardes initiales, quatre doubles vérifications,
révocation avant relecture, erreurs et absence de cache. Le dashboard est testé :
seule sa lecture de contrôle d'accès est exécutée, sans calcul de statistiques.

Aucune autre modification involontaire de règle métier n'est identifiée dans
les périmètres examinés. Cela reste une conclusion bornée aux vérifications
décrites, pas une preuve d'équivalence de toutes les exécutions. La suite entière
de `develop` n'a pas été exécutée dans un checkout distinct.
Les deux applications comparées utilisent les dépendances actuellement installées :
le lockfile historique de `develop` n'a pas été réinstallé pour cette comparaison.

## 8. Façades, doublons, conventions et fichiers hors serveur

- `admin.js`, `orders.js`, `employee-orders.js`, `reviews.js`, `auth-session.js`
  restent utilisés par l'application ou ses modules. Leur suppression casserait
  les interfaces historiques.
- `auth.js` n'est plus utilisé par le chemin `server.js → app.js`, mais reste
  consommé par les tests et constitue une interface préservée.
- `menus-repository.js` est encore utilisé par `check-db.js` et des tests.
- `registration.js` est encore utilisé par l'audit d'inscription, les scripts
  de provisioning et des tests. Aucune façade n'est déclarée inutile.
- `check-db.js`, `audit-registration.js`, `provision-demo-admin.js`,
  `provision-demo-employee.js` et `check-demo-admin.ps1` sont des outils manuels,
  pas du code mort parce qu'absents du graphe du serveur. Ils peuvent se connecter
  à une vraie base : ils ont été lus, jamais exécutés ici.
- `check-dependency-cycles.js` est un outil de validation, pas une route.
- Aucun fichier source suivi n'est identifié comme supprimable sans analyse de
  ses consommateurs externes. Le graphe statique seul ne le prouverait pas.
- PascalCase pour classes, suffixe `.routes.js`, kebab-case pour façades : ensemble
  compréhensible ; variantes de `.js` explicite dans `require`, constructors
  positionnels/objets, `list`/`findAll`, `tx`/`query` et formatage restent hétérogènes.
- `package.json` indique `main: index.js`, absent du dossier. `npm start` utilise
  `server.js` et fonctionne indépendamment : dette de métadonnée préexistante.

## 9. Qualité des tests et limites de preuve

Les **292 succès** ne sont pas 292 scénarios de bout en bout indépendants.
Plusieurs tests bouclent sur de nombreux cas ; plusieurs niveaux sont parfois
présents dans le même fichier. Aucun taux de couverture de lignes/branches ni
test de mutation n'a été mesuré pendant cet audit.

| Niveau | Exemples et portée |
| --- | --- |
| Unitaires / doubles | Règles de prix, dates Paris, validateurs, services injectés, horloges, pannes, ordre des appels, contrôles de session ; ne démontrent pas le verrouillage PostgreSQL |
| HTTP local avec doubles | Express réel, fetch local, méthodes, chemins, JSON, CSRF, codes/headers, stores simulés ; pas une base réelle ni un navigateur complet |
| Intégration PGlite | 13 fichiers importent PGlite ; schémas complets ou minimaux, contraintes, profils SQL, triggers et rollbacks réels dans le moteur WASM en mémoire |
| UI simulée | DOM/VM ou objets de formulaire dans les tests frontend ; pas une recette visuelle à 375 px ou une validation RGAA complète |
| PostgreSQL réel | **Aucun test connecté exécuté pendant cet audit**, et aucun test de concurrence multi-connexion. Le pool est testé par doubles, le store PostgreSQL par requêtes simulées |
| SMTP réel / production | Aucun envoi réel, aucune recette de production. Les anciens rapports datés ne sont pas une preuve nouvelle de cet audit |

Points solides : tests d'accès croisé, limites monétaires et de dates, double
confirmation et dernier stock, replays, changements de prix/stock/empreinte,
révocation avant transaction, échecs après INSERT/UPDATE et relecture finale,
comparaisons de snapshots métier complets, hachage réel, absence de secrets en
réponse et conservation du compte/commande après panne de notification.

Points à renforcer après validation : contention multi-connexion et
deadlocks, pool réel, persistance/revocation des sessions après redémarrage,
reprise SMTP, tests indépendants de l'ordre des fichiers et scénarios plus larges
de modèle métier. Certains doubles répondent selon des sous-chaînes SQL ; ils
sont utiles pour l'orchestration mais fragiles au formatage et ne valident pas
une vraie contrainte SQL. Les tests de copies exactes de requêtes ne suffisent
pas seuls ; l'intégration PGlite et les comparaisons de résultats les complètent.

Inventaire des 33 fichiers :

```text
admin-employee-architecture.test.js   admin-menu-architecture.test.js
admin-access-repository.test.js      route-parameter-callbacks.test.js
admin-ui.test.js                     admin.test.js
api.test.js                          auth-architecture.test.js
auth-sql.test.js                     auth-ui.test.js
auth.test.js                         catalogue-http.test.js
catalogue.test.js                    config.test.js
customer-order-architecture.test.js  database.test.js
employee-order-architecture.test.js  employee-orders.test.js
employee-ui.test.js                  encoding.test.js
menu-architecture.test.js            order-rules.test.js
order-ui.test.js                     orders.test.js
provision-demo-admin.test.js         provision-demo-employee.test.js
reference-public-review.test.js      registration-architecture.test.js
registration-privileges.test.js      registration-ui.test.js
registration.test.js                 review-architecture.test.js
session-architecture.test.js
```

## 10. Conformité Studi centralisée

Les statuts suivants portent sur le code et les preuves locales, **pas sur une
certification de conformité globale**. Le PDF officiel et la copie à rendre
restent nécessaires pour la vérification finale du périmètre et des livrables.
Les confirmations de l'utilisateur sur les droits des employés sont reprises.

| Exigence | État | Preuve / écart conservé |
| --- | --- | --- |
| Catalogue, fiches, photos/thèmes/régimes/plats/allergènes, prix minimum et stock | Satisfaite sur le périmètre de démonstration | Projection SQL et tests du catalogue ; données fictives signalées |
| Filtres dynamiques prix maximum/fourchette/thème/régime/minimum | Satisfaite dans les tests existants | Frontend inchangé, tests de filtres ; pas de nouvelle recette navigateur complète |
| Inscription, identité/adresse/téléphone, mot de passe robuste, rôle client | Satisfaite côté backend | Validations et CTE avec rôle SQL imposé |
| Email de bienvenue | Partiellement satisfaite | Outbox et transport développés ; envoi dépend de la configuration, sans reprise automatique |
| Connexion, menu conservé pendant connexion | Satisfaite dans les tests existants | Auth et navigation locale testées ; pas d'authentification externe |
| Réinitialisation par lien temporaire à usage unique | Non satisfaite | Aucun endpoint/parcours de réinitialisation implémenté |
| Commande, détail du prix avant confirmation, minimum | Satisfaite côté API/parcours testé | Devis serveur, données du compte, consentement et contrôles côté serveur |
| Remise 10 % dès minimum + 5 | Satisfaite | Calcul et tests de seuil/arrondis ; livraison exclue de la remise |
| Livraison hors Bordeaux 5 € + 0,59 €/km | Partiellement satisfaite | Formule présente, distance serveur requise ; pas de calcul/alimentation automatique d'itinéraire, source et convention réelles à documenter |
| Prix des personnes supplémentaires | À vérifier avec sujet officiel | Prorata validé comme décision de projet, pas une obligation attribuée au sujet |
| Modifier/annuler avant acceptation, menu immuable | Satisfaite pour les parcours implémentés | Propriété, `en_attente`, empreintes/verrous ; menu archivé/non fictif peut bloquer la modification |
| Suivi chronologique | Partiellement satisfaite | Historique des statuts présent ; cycle post-acceptation employé non implémenté |
| Confirmation de commande par email | Partiellement satisfaite | Outbox atomique, SMTP après commit et échec conservé ; pas de garantie de livraison effective/reprise |
| Avis après commande terminée et publication validée | Satisfaite côté backend | Propriété, note/commentaire, unicité et modération ; parcours complet limité par le cycle employé incomplet |
| Employé valide/refuse les avis | Non satisfaite | `/api/admin/reviews*` refuse les employés ; écart confirmé par l'utilisateur |
| Employé modifie/supprime menus, plats, horaires | Non satisfaite | Routes menus réservées à l'admin ; suppression/CRUD plats/horaires absents du module |
| Filtrer commandes par statut/client | Satisfaite | Deux filtres combinables et validés, client par identifiant |
| Contact avant modification/annulation employé | Partiellement satisfaite | Contact déclaré obligatoire pour refus ; pas de modification/annulation générale employé, ni preuve automatique du contact |
| Accepté → préparation → livraison → livré → attente matériel → terminée | Non satisfaite pour le cycle complet | Statuts consultables mais seules acceptation/refus initiaux sont exposés |
| Retour matériel : notification, 10 jours ouvrés, frais 600 € | Non satisfaite fonctionnellement | Champs et montant SQL existent ; pas de calcul ouvré, notification ni gestion de restitution/frais opérationnelle |
| Administrateur dispose des fonctions employé | Partiellement satisfaite | Commandes employé autorisées à l'admin ; autres fonctions employé manquantes ne deviennent pas disponibles |
| Créer/désactiver employés, pas de création admin publique | Satisfaite côté backend | Rôle imposé, transactions, hachage, révocation à la relecture ; admin initial via outil hors application |
| Notification employé sans mot de passe | Partiellement satisfaite | Contenu et transport sûrs testés ; envoi dépend de la configuration, accès initial par canal distinct |
| NoSQL, statistiques par menu, graphique et CA/période | Non satisfaite | Dashboard annonce indisponibilité ; pas de client/projection MongoDB. MongoDB est un choix technique, pas l'unique base NoSQL possible |
| Accueil entreprise/professionnalisme/avis validés | Non satisfaite pour l'accueil complet | Racine Express de bienvenue ; API avis disponible sans page d'accueil complète |
| Contact transmis par email | Non satisfaite dans le backend examiné | Aucun endpoint de contact ni parcours dédié trouvé |
| Navigation, horaires lundi-dimanche, mentions légales et CGV | Non satisfaite pour l'ensemble attendu | Pages dédiées/footer complet non identifiés dans l'inventaire ; textes contractuels réels restent à valider |
| Accessibilité, responsive, RGPD complet | À vérifier / partiel | Tests de labels, clavier simulé, états et données fictives ; ni audit RGAA, ni vérification exhaustive de conservation/droits RGPD |
| Livrables PDF, maquettes, manuel, suivi de projet, déploiement final | À vérifier avec sujet/copie à rendre | Hors preuve de cet audit backend ; anciennes URLs/confirmations ne valent pas recette actuelle |

Sources centralisées : `AVIS_ARCHITECTURE.md`, `ADMIN_MENUS_ARCHITECTURE.md`,
`ADMIN_EMPLOYEES_ARCHITECTURE.md`, `ADMIN_EMPLOYEES_LIMITES_EXISTANTES.md`,
`AUTH_LIMITES_EXISTANTES.md`, `EMPLOYEE_ORDERS_ARCHITECTURE.md`,
`EMPLOYEE_ORDERS_LIMITES_EXISTANTES.md`, `CUSTOMER_ORDERS_ARCHITECTURE.md`,
`CUSTOMER_ORDERS_LIMITES_EXISTANTES.md`, `ADMINISTRATION.md`, `COMMANDES.md`.
Les indications de production datées dans les anciens documents ne sont pas
revalidées ici. Aucun écart n'a été corrigé.

## 11. Anomalies et réserves par criticité

Criticité : **élevée** = manque fonctionnel majeur pour l'ECF ou risque important ;
**moyenne** = compatibilité, intégrité/maintenance ou sécurité à traiter ;
**faible** = homogénéité/ergonomie/documentation. Ce classement n'est pas un score CVSS.

| ID | Criticité / type | Origine | Constat et recommandation à valider |
| --- | --- | --- | --- |
| A01 | Résolue — non-régression | Introduite puis corrigée | `f7ae93f` : enregistrement direct, factories conservées, 7 tests ciblés et 40 comparaisons de callbacks sans différence |
| A02 | Résolue — architecture | Dette isolée | `5c621cc` : SQL dans `AdminAccessRepository`, décision hors repository, connexion/verrou et double vérification préservés, 8 tests ciblés |
| A03 | Moyenne — sécurité/concurrence | Préexistante | Révocation après relecture de compte non synchronisée avec commandes client/employé. Étudier l'ordre des verrous et le besoin fonctionnel de révocation immédiate |
| A04 | Élevée — conformité | Préexistante | Droits et opérations employés incomplets : avis, modification/suppression menus, plats et horaires. Correction fonctionnelle distincte |
| A05 | Élevée — conformité | Préexistante | Cycle post-acceptation et retour matériel absents, dont notification/10 jours ouvrés/600 €. Ne pas confondre champs SQL et fonctionnalité |
| A06 | Élevée — conformité | Préexistante | Réinitialisation par email, statistiques NoSQL/graphique/CA et fonctionnalités publiques attendues manquantes |
| A07 | Moyenne — notification | Préexistante | Pas de worker outbox ; envoi et marquage non atomiques ; reprise à concevoir avec idempotence et observabilité |
| A08 | Moyenne — disponibilité/données | Préexistante | Compteurs par processus, devis et sessions expirés sans entretien global ; définir quotas, rétention et purge sans casser reçus ni RGPD |
| A09 | Moyenne — preuve | Limite de validation | Pas de concurrence multi-connexion, pool réel ni SMTP réel validés ; ne pas assimiler PGlite à cette recette |
| A10 | Moyenne — intégrité historique | Préexistante | Restitution suppose une réservation initiale ; seeds/imports ne la prouvent pas. Analyser mouvements et données avant toute correction réelle |
| A11 | Faible à moyenne — contrat | Préexistante | Menus convertis en Number ; bigint hors précision JS mal couverts ; contexte limité aux menus fictifs actifs |
| A12 | Faible — notification | Préexistante | Replay client retourne `confirmationEmail:pending` sans lire l'état réel ; clarifier le contrat lors d'une évolution fonctionnelle |
| A13 | Faible — maintenance | Résiduelle | Conventions tx/query, erreurs/guards et validateurs hétérogènes ; factoriser seulement les politiques réellement identiques |
| A14 | Faible — métadonnée | Préexistante | `main: index.js` absent, malgré `npm start` correct ; rectifier ultérieurement si le package doit être importé |

Autres limites préexistantes conservées : motifs d'annulation et d'employé avec
restrictions Unicode différentes, coordonnées déclaratives, pas d'événement de
statut pour changement d'adresse/quantité sans transition, pas de purge globale
de sessions au moment d'une désactivation. Voir les rapports spécifiques.

## 12. Recommandations avant intégration dans develop

1. Les deux commits A01/A02 et cette actualisation documentaire sont validés. Les deux
   réserves sont résolues dans leur périmètre, sans correction d'A03.
2. Conserver les conventions transactionnelles actuelles ; toute harmonisation
   ou modification de la politique de révocation demande une autorisation distincte.
3. Après mise à disposition de Docker et autorisation, exécuter les scénarios
   multi-connexion du §13 ; conserver les tests de rollback/compatibilité.
4. Planifier les écarts Studi prioritaires dans des travaux fonctionnels distincts,
   après relecture du PDF et de la copie à rendre ; ne pas les mélanger au merge
   d'architecture.
5. Préparer rétention, reprise des notifications, observabilité et recette des
   sessions avant exploitation ; vérifier les configurations réelles séparément,
   sans publier ni copier de secrets.
6. Faire relire les changements et le correctif de lockfile séparément ; relancer
   les contrôles si du code change. Le commit documentaire est autorisé ; merge et push restent manuels après vérification.

**Décision : commit documentaire et préparation du texte de Pull Request autorisés. Aucun push, merge, déploiement ou début de phase Docker.**

## 13. Prochaine phase Docker : tests PostgreSQL multi-connexion

Ces scénarios sont documentés, **pas exécutés**. Utiliser une base jetable et des
identifiants de test dédiés, sans toucher les comptes ou données installés.
Deux connexions réelles au minimum, éventuellement une troisième pour observer
`pg_locks`/`pg_stat_activity`. Des barrières déterministes doivent imposer les
entrelacements ; `Promise.all` ou un délai arbitraire ne suffit pas à les prouver.

| Scénario | Entrelacement et assertions |
| --- | --- |
| Révocation avant relecture | B désactive/rétrograde le compte et commit ; A relit ensuite : refus et aucune écriture métier |
| Révocation après relecture client/employé | A relit le compte, pause ; B révoque et commit ; A reprend. Caractériser A03 sans présupposer une politique nouvelle ; ne pas présenter cette phase comme une correction |
| Lecture de compte sous FOR SHARE | A détient le verrou, B tente de révoquer : vérifier l'attente jusqu'à la fin de A. Tester aussi B gagnant avant la lecture de A |
| Même paire devis/clé | Deux confirmations : une création, un replay ; une réservation, une outbox et un reçu |
| Clés/devis incompatibles | Même devis avec deux clés, puis même clé avec deux devis : un gagnant et un conflit sans effet supplémentaire |
| Dernier stock et clients différents | Deux confirmations pour une unité : un gagnant, un refus, jamais de stock négatif |
| Annulation contre décision employé | Refus ou acceptation contre annulation : un seul état compatible et au plus une restitution, historique cohérent |
| Modifications et acceptation | Deux devis de modification ou modification contre acceptation : conflit ou refus explicite, menu immuable et aucune seconde réservation |
| Menu admin contre réservation/restitution | Empreinte périmée détectée, aucun écrasement silencieux du stock |
| Échec après écriture ou perte de connexion | Rollback complet et verrous libérés ; visibilité depuis B avant/après commit ; reçu permettant une reprise sans double commande |
| Ordre des verrous et pool | Croiser les parcours, détecter les attentes/deadlocks, vérifier délais, libération et non-réutilisation d'une connexion invalidée |

Il faut distinguer une requête autorisée avant révocation qui finit normalement
d'une politique exigeant une sérialisation stricte avec la révocation. Cette
décision fonctionnelle reste ouverte. Le code et les doubles montrent l'absence
de synchronisation après une lecture simple ; aucun exploit PostgreSQL réel
multi-connexion n'a été démontré à ce stade. Ne pas ajouter de verrou ni changer
le niveau d'isolation dans cette étape A01/A02.
