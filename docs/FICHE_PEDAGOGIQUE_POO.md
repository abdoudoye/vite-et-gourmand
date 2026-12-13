# Fiche pédagogique — expliquer l'architecture au jury Studi

Cette fiche décrit le code de `feature/architecture-poo` au commit `5c621cc`,
après les corrections A01 (`f7ae93f`) et A02 (`5c621cc`).
Elle accompagne [le rapport global](AUDIT_ARCHITECTURE_POO.md). Elle ne remplace
ni l'énoncé officiel ni la compréhension personnelle du projet. Les exigences
fonctionnelles manquantes doivent être annoncées, pas présentées comme terminées.

## 1. Présentation orale possible en deux minutes

« Vite & Gourmand utilise un frontend HTML/CSS/JavaScript et un backend Express
en CommonJS. J'ai séparé le backend en routes, controllers, services et repositories.
Les routes choisissent le traitement et appliquent les middlewares. Les controllers
gèrent la requête HTTP et la réponse. Les services appliquent les règles métier.
Les repositories exécutent les requêtes SQL paramétrées.

Les objets sont assemblés avec leurs dépendances : par exemple, le service de
commande reçoit un repository, une configuration, un mailer et une horloge. Cela
permet de tester ses décisions sans connexion à une base installée.

Pour confirmer une commande, le serveur utilise un devis qu'il a calculé lui-même.
Il ne fait pas confiance au prix du navigateur. Dans une transaction, il vérifie
le client et le devis, traite l'idempotence, verrouille les données nécessaires,
réserve le stock et crée la commande, sa ligne et sa notification. Une erreur
avant commit annule l'ensemble. L'email est envoyé après le commit.

Les 292 tests passent, dont des tests SQL PGlite. Cela ne valide pas une concurrence
entre plusieurs connexions PostgreSQL ni la production. L'audit identifie aussi
des réserves d'architecture et des fonctionnalités Studi encore absentes. »

À adapter avec ses propres mots ; pouvoir ouvrir et expliquer les fichiers cités.

## 2. Les quatre responsabilités avec un exemple réel

| Couche | Question traitée | Exemple réel |
| --- | --- | --- |
| Routes | Quel traitement reçoit cette URL et quels contrôles HTTP le précèdent ? | `customer-orders.routes.js` : POST `/api/orders` avec CSRF, JSON 2 ko, session, puis `controller.create` |
| Controller | Comment passer de HTTP au service et former la réponse ? | `CustomerOrderController.create` transmet le client et le corps, renvoie 201 ou 200 selon `replayed` |
| Service | Cette action est-elle autorisée et quels effets faut-il appliquer ensemble ? | `CustomerOrderService.create` vérifie le reçu, le devis, les empreintes, le stock et les écritures atomiques |
| Repository | Comment lire ou écrire dans PostgreSQL ? | `CustomerOrderRepository.reserveStock` exécute l'UPDATE conditionnel avec `$1` |

Extrait réel du controller :

```javascript
async create(req, res) {
  const result = await this.service.create(req.customer, req.body);
  res.status(result.replayed ? 200 : 201).json(result);
}
```

Le service ne reçoit pas `res` et ne choisit pas lui-même `res.status(...)`.
Il reçoit des données et renvoie un résultat ou une erreur contrôlée. Le
controller ne calcule pas le prix et ne construit pas une requête SQL.

Nuance à connaître : `admin.js` garde la décision d'autorisation, le décorateur et
la transaction commune. Depuis A02, il ne contient plus de SQL : la lecture est
dans `AdminAccessRepository.findById`. Le repository ne décide pas si le rôle
est autorisé. La lecture verrouillée reçoit la fonction `query` de la transaction
déjà ouverte ; elle ne revient pas au pool pour prendre un verrou isolé.

## 3. Ce que la POO apporte réellement

- **Classe** : définition d'un type d'objet avec constructeur et méthodes,
  par exemple `CustomerOrderService`.
- **Instance** : objet créé avec `new`, possédant ses propres dépendances et
  éventuellement son état. `AuthService` contient ses compteurs de tentatives ;
  `AdminEmployeeService` contient son compteur de créations actives.
- **Encapsulation** : regrouper les opérations et les dépendances d'une
  responsabilité. Ici les propriétés ne sont pas toutes privées avec `#` :
  ce n'est pas une encapsulation stricte garantie par le langage.
- **Composition** : le controller utilise un service qui utilise un repository.
  Il n'hérite pas du service. Les collaborateurs peuvent être remplacés.
- **Injection de dépendances** : fournir les collaborateurs au constructeur au
  lieu de les créer à l'intérieur des méthodes métier.
- **Héritage pertinent** : `LocalSessionStore` et `PostgresSessionStore` étendent
  `express-session.Store`, parce que la bibliothèque attend ce contrat.

Extrait réel du constructeur du service client :

```javascript
constructor({ repository, config, mailer = null, now = Date.now, uuid = randomUUID }) {
  this.repository = repository;
  this.config = config;
  this.mailer = mailer;
  this.now = now;
  this.uuid = uuid;
}
```

Dans les tests, une horloge fixe permet de vérifier exactement l'expiration.
Un repository simulé peut déclencher une panne après une étape précise. Un mailer
simulé permet de vérifier qu'aucun email ne part avant le commit.
JavaScript utilise ici un contrat implicite de méthodes : pas d'interface
TypeScript ni de conteneur d'injection supplémentaire.

`AdminEmployeeService` réutilise la **fonction** `validateRegistration` exportée
par le fichier `RegistrationService.js`. Il ne reçoit pas une instance de
`RegistrationService` : dépendre d'un export de module et injecter un objet sont
deux mécanismes différents.

Les fonctions `priceOrder`, `validateOrder`, `hash` et `addressKey` restent des
fonctions pures partagées. Il n'est pas nécessaire de transformer chaque calcul
en classe pour faire de la POO. Aucun ORM ou framework supplémentaire n'est requis.

## 4. Parcours concret d'une commande

1. Le client obtient le contexte : menu disponible, identité du compte et adresse.
2. Il envoie la saisie à `/api/orders/quote`. Le serveur valide et calcule le prix.
3. Le devis est stocké pendant 15 minutes avec son propriétaire et ses empreintes.
   Il ne réserve pas de stock.
4. Le client confirme avec `quoteId` et `idempotencyKey`.
5. Le serveur traite le reçu d'idempotence, revalide et réserve une unité si c'est
   une nouvelle commande. Il écrit commande, ligne, outbox et reçu ensemble.
6. Après commit, l'email peut être envoyé. Une panne SMTP ne supprime pas la commande.

Exemple **fictif**, déjà utilisé dans les tests : minimum 6 personnes pour 180 €.
Pour 11 personnes : prorata 330 €, remise de 33 €, menu à 297 €. Avec une distance
fictive de test de 12,345 km hors Bordeaux : livraison arrondie à 12,28 €, total
309,28 €. Cette distance reste uniquement dans le moteur SQL de test ; elle ne
doit jamais être présentée comme une distance réelle.

Distinction à expliquer : la remise de 10 % dès minimum + 5 et la formule de
livraison viennent des exigences rappelées ; le prorata des personnes
supplémentaires est une décision de projet documentée.

## 5. Transaction, verrou, empreinte et idempotence

**Transaction** : groupe de modifications validées ensemble par COMMIT ou annulées
par ROLLBACK. Exemple : si la création d'outbox échoue, le stock réservé et la
commande doivent également être annulés. `database.js` gère la connexion et
READ COMMITTED ; le service détermine quelles opérations appartiennent au groupe.
Les repositories délèguent l'ouverture au wrapper `database.transaction` ; ce sont
ses méthodes qui exécutent BEGIN, COMMIT ou ROLLBACK et libèrent la connexion.
Le service n'envoie pas lui-même ces instructions SQL.

**Verrou de ligne** : `FOR UPDATE` empêche des modifications concurrentes de
prendre une décision incompatible sur la même commande. Le client et l'employé
utilisent la même ligne verrouillée. `FOR SHARE` protège notamment la lecture
cohérente du détail employé.

**Empreinte** : résumé calculé avec `hash` des valeurs utiles. Si une commande ou
un prix change après le devis, la confirmation détecte la différence et demande
un rechargement. Une empreinte détecte une donnée périmée ; elle ne remplace pas
une autorisation ni un verrou.

**Idempotence** : un nouveau clic ou une nouvelle tentative réseau avec la même
paire devis/clé retrouve le reçu existant. Il n'y a pas de seconde commande,
réservation ou notification. La clé ne remplace pas l'authentification.

Extrait réel de réservation dans le repository :

```javascript
async reserveStock(query, menuId) {
  return (await query(
    "UPDATE vg.menus SET stock_available=stock_available-1 WHERE id=$1 AND stock_available>0 RETURNING id",
    [menuId]
  )).rows.length > 0;
}
```

`$1` contient la valeur séparée du SQL ; `stock_available>0` empêche de réserver
une unité absente. La contrainte SQL de stock non négatif ajoute une protection.
Le devis seul ne garantit pas la disponibilité au moment de confirmer.

## 6. Questions de sécurité à savoir défendre

| Question du jury | Réponse fondée sur le code |
| --- | --- |
| Pourquoi le rôle ne vient-il pas du navigateur ? | Le compte est relu en base ; l'inscription impose `utilisateur`, la création employé impose `employe` dans le SQL. Aucune API ne crée un administrateur. |
| Comment protéger la commande d'un autre client ? | Les SELECT de commandes et devis filtrent par identifiant de commande/devis et par propriétaire. |
| Pourquoi ne pas stocker le mot de passe ? | Argon2id produit un hachage salé. Les réponses et emails n'exposent ni mot de passe ni hachage. Les secrets techniques viennent de l'environnement. |
| Comment est protégée la session ? | Cookie HttpOnly/SameSite, Secure en production, régénération à connexion, expiration et contrôle du compte actif. Les IDs de session sont hachés dans les stores. |
| Qu'est-ce qui bloque une mutation depuis un autre site ? | Middleware de contrôle d'en-tête, Origin et Fetch Metadata, sans CORS permissif ; le JSON a aussi une limite de taille. |
| Pourquoi un prix à 1 centime envoyé par le client ne fonctionne-t-il pas ? | Le serveur utilise son devis stocké puis recalcule le prix dans la transaction de confirmation, après verrouillage du menu et relecture de la distance serveur valide. |
| Que se passe-t-il si le mail tombe en panne ? | Le métier est déjà committé ; l'outbox reste en attente. Il n'y a pas encore de worker automatique de reprise. |
| Désactiver supprime-t-il immédiatement toutes les sessions ? | Non. Les requêtes protégées relisent le compte ; `/auth/me` peut détruire la session courante. Une purge globale n'est pas implémentée. |

Ne pas dire « l'application est totalement sécurisée ». Les limites connues
incluent les compteurs par processus, les reprises de notifications et la course
possible entre relecture de compte et révocation pendant une transaction.

La distance est **relue** dans la base avec sa source et sa validité. Le backend
ne calcule pas d'itinéraire routier. Le calcul du prix de livraison utilise cette
distance ; les deux notions ne doivent pas être confondues.

## 7. Ce que prouvent les tests

Commandes depuis la racine :

```powershell
npm.cmd test --prefix backend
npm.cmd audit --prefix backend
git diff --check
git diff --check develop..HEAD
node backend/check-dependency-cycles.js
```

Résultats après A01/A02 : **292 tests réussis** (277 de référence + 7 pour A01 + 8
pour A02), **0 vulnérabilité npm**, aucun problème de whitespace et aucun cycle
détecté sur **102 fichiers JavaScript**. Les comparaisons avec `develop` couvrent
260 cas HTTP, 40 cas de callbacks parents et 477 entrées de validateurs, sans écart.

- Un test unitaire avec doubles vérifie une décision et l'ordre des appels.
- Un test HTTP local vérifie Express, les middlewares et les réponses.
- PGlite exécute des contraintes, triggers et rollbacks SQL en mémoire.
- Une requête en parallèle avec `Promise.all` dans PGlite ne prouve pas une
  concurrence entre plusieurs connexions PostgreSQL : **elle n'a pas été testée ici**.
- Les doubles DOM ne remplacent pas une recette navigateur/RGAA.
- Aucun SMTP réel ni accès à la production n'a été testé.

Le nombre seul ne prouve pas la qualité : les tests d'accès croisé, de limites,
de panne après écriture et de snapshots complets donnent des preuves plus utiles
que des assertions qui recopient seulement l'implémentation.

L'audit initial avait trouvé une différence : plusieurs routeurs enfants ne
déclenchaient plus les callbacks `app.param` parents. A01 la corrige par
l'enregistrement direct des routes sur l'application. Les déclarations restent
uniques et les factories `create…Router` les réutilisent pour conserver leur
interface historique. Les nouveaux tests couvrent les six chemins, HEAD,
les refus, erreurs, CSRF, sessions, validations et limites JSON.
Même avec ces résultats, ne pas annoncer une preuve d'équivalence de toutes
les exécutions ou de concurrence PostgreSQL réelle.

Pour la prochaine phase Docker, le §13 du rapport décrit notamment les scénarios
de révocation avant/après lecture du compte, les verrous FOR SHARE, les doubles
confirmations, le dernier stock, les annulations contre décisions employé, les
modifications concurrentes et les rollbacks observés depuis une autre connexion.
Ils nécessitent une base jetable, au moins deux connexions et des barrières
explicites. **A03 n'est ni corrigée ni validée par ces seuls tests en mémoire.**

## 8. Fonctions terminées et fonctions manquantes

À présenter comme développés/testés sur leur périmètre : catalogue fictif,
inscription/connexion, devis et commandes client, décisions initiales employé,
création/désactivation d'employés, édition des menus par admin et avis backend.

À annoncer comme manquants ou incomplets : droits employés sur avis/menus/plats/
horaires, suppression/gestion complète de ces objets, cycle après acceptation,
retour matériel et notifications/délai ouvré/frais opérationnels, réinitialisation
du mot de passe, statistiques NoSQL, contact et accueil publics complets.
Les montants/champs de matériel en base ne constituent pas une fonctionnalité
opérationnelle. La conformité finale et les livrables nécessitent le sujet officiel.

## 9. Parcours de lecture conseillé pour préparer la soutenance

1. `backend/app.js` puis les modules `src/routes/*` : retrouver l'URL et comprendre
   pourquoi les routes à identifiant sont enregistrées directement pour conserver
   `app.param`, avec des factories adaptatrices là où elles existaient.
2. `CustomerOrderController.create` et `protect` : session, appel et réponse.
3. `CustomerOrderService.quote/create/cancel` : règles et unité transactionnelle.
4. `CustomerOrderRepository.reserveStock/findReceipts/insertOrder` : SQL paramétré.
5. `backend/order-rules.js` : prix, dates Europe/Paris et adresse normalisée.
6. `backend/database.js` : connexion, transaction et masquage d'erreur.
7. `backend/orders.test.js` : expliquer un rollback après écriture et un replay.
8. `backend/src/services/EmployeeOrderService.js` : expliquer le **même verrou de
   commande FOR UPDATE** utilisé par les parcours client et employé, et la
   prévention d'une double restitution. Cela ne désigne pas le mode FOR SHARE.
9. `backend/admin.js` et `AdminAccessRepository.js` : distinguer la décision
   d'autorisation de la lecture SQL, puis montrer la connexion transactionnelle.

L'assistance IA ne dispense pas de comprendre et de défendre ces choix ; respecter
les règles d'évaluation de Studi et expliquer honnêtement le travail réalisé.
