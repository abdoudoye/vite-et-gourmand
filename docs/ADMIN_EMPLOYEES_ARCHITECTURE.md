# Gestion administrative des comptes employés

## Référence et périmètre

Branche : `feature/architecture-poo`. Référence : **237 tests réussis**.
Le commit `cacd78b` enregistre le module des menus validé par l'utilisateur :
`refactor(admin-menus): implement layered menu administration architecture`.
Le rapport des menus documente les écarts confirmés avec le sujet Studi :
modification et suppression des menus, plats et horaires par les employés,
et accès des administrateurs aux fonctionnalités des employés. Aucun de ces
écarts n'est corrigé ici.

Ce travail extrait uniquement la liste, la création et la désactivation des
comptes employés. L'utilisateur a validé ce travail et autorisé son commit dédié.
Les commandes, les autres modules, le frontend, le schéma et les dépendances
restent inchangés. Aucun mot de passe existant, compte PostgreSQL installé,
secret, `.env` ou paramètre de production n'est modifié.

## Analyse préalable

Ont été relus : `AGENTS.md`, `admin.js`, les validateurs partagés,
`RegistrationService`, les contrôles d'authentification et de session,
`welcome-email.js`, le wrapper transactionnel `database.js`, les droits SQL et
les tests existants. L'état Git et la branche ont été vérifiés avant modification.
Les frontières décrites ci-dessous ont été identifiées avant l'extraction.

## Fichiers et méthodes

| Fichier | État | Responsabilités |
| --- | --- | --- |
| `backend/src/controllers/AdminEmployeeController.js` | Créé | Classe `AdminEmployeeController` : `list`, `create`, `deactivate`. Lie les handlers, applique le décorateur administratif injecté, transmet les données HTTP et la transaction au service, renvoie les réponses historiques. |
| `backend/src/services/AdminEmployeeService.js` | Créé | Classe `AdminEmployeeService` : `findAll(query)`, `create(userId,body,transaction)`, `notifyCreated(result)`, `deactivate(id,body,transaction)`. Validation, limitation de concurrence, hachage, orchestration transactionnelle et notifications. Fonction pure `validateEmployee(body)` déplacée sans modification et réexportée. |
| `backend/src/repositories/AdminEmployeeRepository.js` | Créé | Classe `AdminEmployeeRepository` : `findAll(offset)`, `insert(query,data,passwordHash,createdBy)`, `enqueueCreated(query,user)`, `markNotificationSent(id)`, `findForUpdate(query,id)`, `deactivate(query,id)`. Contient uniquement les accès SQL paramétrés. |
| `backend/src/routes/admin-employees.routes.js` | Créé | Fonction `createAdminEmployeesRouter` : mêmes routes et ordre des middlewares session, CSRF et parsing JSON. |
| `backend/admin.js` | Modifié | Assemble les classes et conserve le contrôle administratif partagé, le décorateur d'erreurs et la transaction. Préserve les handlers et exports historiques. |
| `backend/app.js` | Modifié | Monte le routeur des comptes employés. |
| `backend/admin-employee-architecture.test.js` | Créé | Douze tests ciblés avec plusieurs cas par test ; doubles injectés et intégration SQL/HTTP isolée. |
| `docs/ADMIN_EMPLOYEES_ARCHITECTURE.md` | Créé | Présent rapport. |
| `docs/ADMIN_EMPLOYEES_LIMITES_EXISTANTES.md` | Créé | Constats préexistants, séparés des changements d'architecture. |

CommonJS est conservé. Le service reçoit un repository, un mailer optionnel et
un outil de hachage (Argon2 par défaut). Le controller reçoit le service, le
décorateur et la transaction. Les dépendances vont du controller vers le service
et le repository ; aucune de ces classes n'importe `admin.js` ni Express.
Le validateur d'inscription est importé depuis son service existant, sans copie.

Les interfaces `adminHandlers({database,mailer,now})`, `.employees`,
`.createEmployee`, `.deactivateEmployee` et l'export `validateEmployee` restent
disponibles. Les autres exports de `admin.js` sont conservés.

## Transactions et concurrence

### Création

1. Session valide, disponibilité de la base et lecture initiale du rôle
   administrateur actif, via le décorateur existant.
2. Validation du formulaire ; les champs inconnus sont refusés.
3. Vérification du compteur : au plus deux créations simultanées par instance,
   du début du hachage à la fin de la transaction.
4. Hachage **avant** l'ouverture de la transaction : Argon2id,
   `memoryCost:65536`, `timeCost:3`, `parallelism:1`.
5. Transaction existante : nouvelle lecture de l'administrateur `FOR SHARE`.
6. INSERT du compte avec le rôle SQL littéral `employe`, actif, auteur et
   indicateur de démonstration ; `ON CONFLICT (lower(email)) DO NOTHING`.
   Un doublon donne 409, y compris pour un email de casse différente.
7. INSERT de l'événement `nouvel_employe` dans `email_outbox` sur la même
   connexion. L'échec annule aussi le compte.
8. COMMIT puis libération du compteur dans `finally`, également en cas d'erreur.
9. Envoi externe après commit et marquage SQL de la notification ; aucune
   transaction ne reste ouverte pendant SMTP.

Le wrapper SQL existant conserve READ COMMITTED, COMMIT, ROLLBACK et libération
de la connexion. Le service ne crée pas une transaction supplémentaire.

### Désactivation

Après contrôle administratif initial, validation de l'identifiant et d'un corps
vide, la transaction revérifie l'administrateur `FOR SHARE`, puis lit la cible
`FOR UPDATE`. Une cible absente ou d'un autre rôle donne 404. Un employé déjà
inactif donne `{replayed:true}` sans réécriture de sa date. Sinon l'UPDATE impose
également `role_code='employe'`, fixe `is_active=false` et `deactivated_at=now()`.
Il ne touche pas au mot de passe. Tout échec annule la transaction.

## Sécurité et contrats HTTP conservés

- Administrateur actif requis ; session absente ou expirée : 401 ; client ou
  employé : 403 ; base absente ou panne : 503 avec message contrôlé sans SQL brut.
- Le rôle n'est jamais fourni par le formulaire ; `role`, `role_code` et
  `isActive` sont rejetés. Aucun endpoint de création d'administrateur n'est ajouté.
- Même validation d'identité, téléphone, email normalisé en minuscules,
  mot de passe de 10 à 128 caractères et confirmation identique. Majuscule,
  minuscule, chiffre et caractère spécial restent exigés ; contrôles Unicode
  et interdiction des caractères de contrôle inchangés.
- Les colonnes SQL de liste et de retour excluent le hachage. L'email reçoit
  uniquement l'adresse du destinataire ; le mot de passe n'est ni retourné,
  ni envoyé, ni journalisé. Le template existant reste inchangé.
- `GET /api/admin/employees` : mêmes colonnes, tri décroissant, limite de 50,
  offset validé et HEAD implicite.
- `POST /api/admin/employees` : même réponse 201 `{employee,notification}`,
  protection CSRF puis JSON limité à 4 ko puis session.
- `POST /api/admin/employees/:id/deactivate` : même réponse 200 `{replayed}`,
  protection CSRF puis JSON limité à 1 ko puis session.
- OPTIONS et méthodes non déclarées conservent le 404 historique. Les réponses
  API restent `Cache-Control: no-store`.

La notification garde les trois résultats : `disabled` si le mailer est absent,
`sent` si envoi et marquage réussissent, `pending` si l'une de ces étapes échoue.
Le compte et l'événement sont conservés après commit. Aucune erreur SMTP brute
n'est exposée ou journalisée.

La désactivation ne détruit pas toutes les sessions en base. Les routes protégées
relisent l'état et les droits du compte ; une session déjà ouverte perd donc ses
droits à la requête suivante. La connexion refuse le compte désactivé et
`/api/auth/me` invalide sa session via le mécanisme existant. Les fichiers
d'authentification, de sessions et de commandes ne sont pas modifiés.

## Tests ciblés

1. Validateur historique, normalisation et refus d'injection de rôle.
2. Liste paginée sans secrets et controller détaché avec dépendance injectée.
3. Autorisations des trois handlers : session, expiration, rôle et compte inactif.
4. Paramètres Argon2id, rôle SQL, paramètres des requêtes, envoi après commit.
5. Validation avant hachage, doublon 409 et absence de notification après rollback.
6. Notification désactivée, panne SMTP et panne du marquage : compte conservé.
7. Limite de deux créations et libération du compteur avant SMTP.
8. Pannes de hachage ou de transaction, libération du compteur et nouvelle tentative.
9. Désactivation, replay sans UPDATE, refus des autres rôles et corps invalides.
10. Révocation des droits entre contrôle initial et transaction.
11. Pannes SQL à chaque étape : rollback et masquage des détails techniques.
12. Intégration avec schéma complet et profil `vg_app` exclusivement dans PGlite :
    Argon2id réel, deux créations du même email (201 et 409), rollback après INSERT
    du compte ou de l'outbox et après UPDATE de désactivation, anciennes sessions
    refusées, `/auth/me` et nouvelle connexion refusés, hachages existants conservés,
    CSRF, limites JSON, erreurs de parsing et variantes de routes.

Les tests existants restent la référence complémentaire pour le template email,
les notifications et la non-régression des autres modules.

## Limites de vérification

Les tests utilisent des doubles et PGlite en mémoire. Aucun `.env` ni connexion
PostgreSQL installée n'est chargé pour ces tests. Ils ne remplacent pas une
mesure de contention avec plusieurs connexions PostgreSQL ni un test SMTP réel.
L'analyse des cycles porte sur les `require` relatifs littéraux, hors dépendances
externes ; les imports dynamiques ne sont pas résolus.
Les anomalies préexistantes sont détaillées dans
[ADMIN_EMPLOYEES_LIMITES_EXISTANTES.md](ADMIN_EMPLOYEES_LIMITES_EXISTANTES.md).

## Vérification depuis la racine

```powershell
npm.cmd test --prefix backend
npm.cmd audit --prefix backend
git diff --check
node backend/check-dependency-cycles.js
```

Résultats observés : **249 tests réussis** (237 de référence et 12 nouveaux),
aucun échec, aucun test ignoré ; **0 vulnérabilité** à l'audit npm ;
`git diff --check` sans erreur ; **89 fichiers JavaScript analysés, aucun cycle**.
Ces résultats correspondent au bilan avant commit du module des comptes employés.
Le commit dédié autorisé porte le message
`refactor(admin-employees): implement layered employee account management architecture`.
Aucun push, merge, déploiement ou accès à la production n'a été effectué.
