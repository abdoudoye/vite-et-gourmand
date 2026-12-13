# Refactoring de la gestion administrative des menus

## Référence et périmètre

Branche : `feature/architecture-poo`.

Le commit `fd7c749` enregistre uniquement le refactoring précédent des avis,
avec le message demandé :
`refactor(reviews): implement layered review and moderation architecture`.
Avant ce commit, la suite complète a été relancée : **227 tests réussis**.
L'écart de droits de modération confirmé par l'utilisateur est documenté dans
`AVIS_ARCHITECTURE.md` ; aucune autorisation n'a été modifiée.

Ce nouveau travail extrait uniquement les deux opérations administratives
existantes sur les menus : liste et modification. L'utilisateur a validé ce travail
et autorisé son commit dédié.
Les comptes employés, les commandes, les avis, les référentiels publics ou
administratifs, le frontend, les dépendances et le schéma ne sont pas refactorisés.

## Analyse préalable et frontières transactionnelles

`AGENTS.md`, `admin.js`, les validateurs partagés, le catalogue public, les tests
administratifs, les contraintes SQL et les droits de `vg_app` ont été examinés.

La liste suit cet ordre : contrôle de session, disponibilité de la base,
lecture du rôle actif, validation de l'offset, SELECT paginé de 50 menus,
calcul d'une empreinte pour chaque ligne. Elle n'ouvre pas de transaction.

La modification suit cet ordre, conservé exactement :

1. Contrôle de session et lecture initiale de l'administrateur actif.
2. Validation de l'identifiant et du formulaire, avant la transaction.
3. Ouverture de la transaction existante, avec nouvelle lecture du compte
   administrateur `FOR SHARE` : une révocation entre les deux contrôles bloque
   l'opération.
4. Lecture du menu `FOR UPDATE`, puis 404 si absent.
5. Comparaison de l'empreinte complète avec `body.version` : 409 si le menu ou
   son stock a changé.
6. Vérification du thème puis du régime. Comme auparavant, si le thème est absent,
   la lecture du régime n'est pas exécutée. Ces deux SELECT ne prennent pas de
   nouveau verrou explicite ; les clés étrangères existantes restent inchangées.
7. UPDATE paramétré sur la même connexion et dans la même transaction, avec
   `RETURNING` des mêmes colonnes ; calcul de la nouvelle empreinte.
8. COMMIT avant réponse ; toute erreur remonte au wrapper SQL existant pour
   ROLLBACK et libération de la connexion.

L'empreinte utilise toujours `hash` de `order-rules.js` et les mêmes colonnes,
alias et conversions d'identifiants en texte. Le niveau READ COMMITTED, les
verrous et la gestion du pool restent ceux de `database.js`.

## Fichiers et responsabilités

| Fichier | État | Responsabilité et méthodes |
| --- | --- | --- |
| `backend/src/controllers/AdminMenuController.js` | Créé | Classe `AdminMenuController` : `list(req,res)`, `update(req,res)`. Applique le décorateur administratif injecté, lie les méthodes et transmet la transaction au service. |
| `backend/src/services/AdminMenuService.js` | Créé | Classe `AdminMenuService` : `findAll(query)`, `update(id,body,transaction)`. Pagination, validations, empreintes, contrôles d'existence et orchestration atomique. Exporte aussi la fonction pure `validateMenu(body)`, déplacée sans modification. |
| `backend/src/repositories/AdminMenuRepository.js` | Créé | Classe `AdminMenuRepository` : `findAll(offset)`, `findForUpdate(query,id)`, `themeExists(query,id)`, `dietExists(query,id)`, `update(query,id,data)`. SQL uniquement ; les opérations de modification utilisent la fonction de requête transactionnelle injectée. |
| `backend/src/routes/admin-menus.routes.js` | Créé | Fonction `createAdminMenusRouter(controller,{mutation,sessionMiddleware})` : déclare les routes et leurs middlewares. |
| `backend/admin.js` | Modifié | Assemble les trois classes, conserve `adminFor`, le décorateur et la transaction partagés. Préserve `adminHandlers().menus`, `adminHandlers().updateMenu` et l'export `validateMenu`. Aucun changement des opérations sur les comptes employés. |
| `backend/app.js` | Modifié | Monte le routeur administratif des menus avec les protections existantes. |
| `backend/admin-menu-architecture.test.js` | Créé | Dix tests ciblés, avec plusieurs cas par test et une base SQL isolée en mémoire. |
| `docs/ADMIN_MENUS_ARCHITECTURE.md` | Créé | Présent rapport. |

Les trois classes utilisent CommonJS et l'injection de dépendances. Le service
et le repository ne dépendent ni d'Express ni d'`admin.js`. La transaction et le
contrôle administratif existants sont réutilisés pour éviter leur duplication.
Les validateurs `validId`, `object`, `text`, `integer`, `page` ne sont pas modifiés.

## Contrats conservés

- `GET /api/admin/menus`, avec HEAD implicite : mêmes lignes, pagination,
  empreintes et absence de filtre supplémentaire.
- `POST /api/admin/menus/:id` : même réponse JSON 200, mêmes erreurs, mêmes
  contrôles CSRF, même limite JSON de 48 ko et ordre mutation / JSON / session.
- OPTIONS et méthodes non déclarées continuent vers les autres routes puis
  le 404 API historique. Un POST sur `/api/admin/menus/extra` correspond à `:id` :
  il effectue le contrôle administratif avant de rejeter l'identifiant en 404.
- Droits inchangés : administrateur actif uniquement ; anonyme 401,
  client/employé 403 ; erreurs techniques 503 sans détail SQL.
- Titre : 150 caractères maximum ; description et conditions : 5 000 ; textes
  non vides après trim, mêmes caractères interdits et règles multilignes.
- Minimum : entier de 1 à 10 000 ; prix en centimes : entier de 0 à 100 000 000 ;
  stock : entier de 0 à 1 000 000 ; préavis : entier de 0 à 8 760.
- Identifiants de thème/régime : même validation bigint positif et vérification
  SQL de leur existence ; version : même empreinte hexadécimale de 64 caractères.
- Les champs inconnus restent interdits, notamment `dishes`, `allergens`,
  `isDemo` et `archivedAt`. L'UPDATE n'écrit que les dix champs historiques.

## Tests ciblés

1. Identité de l'export historique du validateur, valeurs limites et normalisation.
2. Entrées invalides : types, bornes, textes, références, version et champs interdits ;
   aucune transaction ni écriture n'est lancée.
3. Liste paginée, empreinte complète, identifiants texte et controller injecté.
4. Session absente/expirée, base absente, comptes inactifs et rôles interdits.
5. Révocation des droits après le contrôle initial : rollback avant lecture du menu.
6. Succès : ordre des verrous, valeurs SQL paramétrées, transaction unique et version.
7. Menu absent, version périmée après changement de stock/prix/titre/archivage,
   thème ou régime inexistant : arrêt sans UPDATE.
8. Pannes à chacune des étapes SQL de modification et à la lecture de liste :
   propagation et masquage des détails techniques, rollback.
9. Schéma complet et profil SQL `vg_app` dans PGlite : rollback réel après UPDATE,
   deux modifications lancées ensemble avec la même version (200 et 409),
   conservation des plats, allergènes, associations et lignes de commande historiques.
10. Tests HTTP : routes et variantes, méthodes, cache, session, CSRF, JSON invalide
    et dépassement de la limite JSON avant tout accès SQL.

## Limites et constats préexistants

- La gestion des plats et allergènes n'est pas implémentée dans les deux opérations
  administratives existantes. Leurs champs restent refusés et leurs tables ne sont
  pas écrites. Le catalogue public conserve son module et ses contrôles existants.
  Aucun nouveau CRUD ou validateur métier n'a été inventé pour combler cette limite.
- Écart fonctionnel confirmé par l'utilisateur avec le sujet Studi : les employés
  doivent pouvoir modifier et supprimer les menus, plats et horaires ; les
  administrateurs doivent disposer des fonctionnalités des employés. Actuellement,
  ces routes de menus sont réservées aux administrateurs et ne proposent que la
  liste et la modification des menus. La suppression des menus et la gestion des
  plats et horaires ne sont pas couvertes par ce module. Une correction
  fonctionnelle distincte devra traiter ces opérations et les droits des deux
  rôles. Aucune autorisation ni fonctionnalité n'est modifiée ici.
- Le défaut de droits des employés pour la modération des avis, confirmé par
  l'utilisateur après lecture du sujet officiel, est suivi séparément dans
  `AVIS_ARCHITECTURE.md` et reste inchangé.
- PGlite vérifie les transactions réelles dans une base isolée ; il ne remplace
  pas un test de contention avec plusieurs connexions PostgreSQL. L'ordre des
  verrous est également vérifié par des tests de requêtes.
- Le contrôle de cycles porte sur les `require` relatifs littéraux, hors
  `node_modules`, et ne résout pas les imports construits dynamiquement.
- Aucun accès à une base installée, à la production, aucun push, merge ou déploiement.

## Commandes de vérification depuis la racine

```powershell
npm.cmd test --prefix backend
npm.cmd audit --prefix backend
git diff --check
node backend/check-dependency-cycles.js
```

Résultats observés : **237 tests réussis** (227 de référence et 10 nouveaux),
aucun échec, aucun test ignoré ; **0 vulnérabilité** à l'audit npm ;
`git diff --check` sans erreur ; **84 fichiers JavaScript analysés, aucun cycle**.
Ces résultats correspondent au bilan avant commit du module des menus.
Le commit dédié autorisé porte le message
`refactor(admin-menus): implement layered menu administration architecture`.
