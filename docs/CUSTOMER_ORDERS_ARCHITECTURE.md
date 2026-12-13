# Commandes côté client : architecture

## Référence et périmètre

Branche : `feature/architecture-poo` ; référence relancée : **261 tests réussis**.
Le commit `ec28575` enregistre le module employé validé :
`refactor(employee-orders): implement layered employee order management architecture`.
Les rapports employé ont été vérifiés avant ce commit.

Le présent travail extrait uniquement les commandes client. L'utilisateur l'a
validé et a autorisé son commit dédié, puis l'ouverture d'un audit global distinct.
Le frontend, le schéma, les dépendances, les fichiers de sessions et les modules
employé ne sont pas modifiés. Aucun mot de passe existant, compte PostgreSQL
installé, secret, `.env` ou paramètre de production n'est modifié.

## Cartographie effectuée avant modification

Ont été relus : `AGENTS.md`, `orders.js`, `order-rules.js`, `order-email.js`,
`employee-orders.js`, `EmployeeOrderService`, `app.js`, les tests client/employé,
les règles de prix, les contraintes SQL, les droits et la documentation existante
`COMMANDES.md`. Les règles et frontières ci-dessous ont été identifiées avant
l'extraction. Le PDF officiel est absent du dépôt : la comparaison Studi reprend
les exigences rappelées par l'utilisateur, sans inventer de règle manquante.

| Parcours | Règles existantes | Frontière transactionnelle |
| --- | --- | --- |
| Contexte | Client actif, menu non archivé de démonstration ; identité du compte et adresse active prioritaire ; en modification, propriété, statut et menu immuable. | Lectures sans transaction supplémentaire. |
| Devis | Validation serveur, minimum, prorata configuré, remise, livraison sourcée, délais et conditions ; stockage du calcul et des empreintes côté serveur pendant 15 minutes. | Lectures puis INSERT du devis ; aucune réservation de stock ni nouvelle transaction englobante. |
| Confirmation | UUID canoniques, reçu d'idempotence, propriété et validité du devis, recalcul et comparaison. | Transaction unique ; verrou consultatif client, puis éventuelle commande et menu verrouillés, écritures et relecture avant commit. |
| Modification | Seulement `en_attente`, propriétaire, même menu ; empreinte de commande ; tarifs/conditions historiques, nouvelle quantité et livraison ; réservation conservée. | Même transaction que la confirmation ; verrou de commande avant verrou de menu. |
| Liste/détail | Commandes filtrées par propriétaire, pagination de 50, historique chronologique, totaux SQL. | Lectures sans transaction supplémentaire. |
| Annulation | Propriétaire, motif valide ; `en_attente` seulement, replay `annulee` sans restitution ; une unité par commande. | Verrou consultatif client, commande `FOR UPDATE`, restitution et changement de statut atomiques. |
| Confirmation email | Destinataire du compte, contenu existant ; aucun envoi sur replay. | Envoi après commit, puis marquage indépendant dans l'outbox ; échec conservé en attente. |

## Fichiers et responsabilités

| Fichier | État | Classes, méthodes et fonctions |
| --- | --- | --- |
| `backend/src/controllers/CustomerOrderController.js` | Créé | Classe : `protect`, `checkout`, `quote`, `create`, `list`, `detail`, `cancel`. Contrôle de session, liaison des handlers, délégation métier et réponses HTTP. Conserve `req.customer`. |
| `backend/src/services/CustomerOrderService.js` | Créé | Classe : `authorize`, `menuFor`, `verifiedDistance`, `orderFor`, `editable`, `checkout`, `quote`, `create`, `findAll`, `detail`, `cancel`. Orchestration des règles, DTO, devis, transactions, idempotence et notifications. |
| `backend/src/repositories/CustomerOrderRepository.js` | Créé | Classe : `isAvailable`, `supportsTransactions`, `transaction`, `findClient`, `findMenu`, `findDistance`, `findOrder`, `findEditable`, `findItem`, `findAddress`, `saveQuote`, `lockCustomer`, `findReceipts`, `findQuote`, `reserveStock`, `updateOrder`, `updateItem`, `insert`, `insertOrder`, `insertItem`, `enqueueConfirmation`, `insertReceipt`, `markConfirmationSent`, `findAll`, `findForCancel`, `restoreStock`, `cancel`. SQL et connexion transactionnelle. |
| `backend/src/routes/customer-orders.routes.js` | Créé | Fonction `registerCustomerOrderRoutes` : chemins historiques et ordre des middlewares, enregistrés directement sur l'application pour conserver aussi `app.param`. |
| `backend/orders.js` | Modifié | Façade d'assemblage ; conserve `orderHandlers({database,config,mailer,now})` et les constantes SQL publiques. |
| `backend/app.js` | Modifié | Délègue les sept déclarations historiques au module de routes, dans le même ordre et sur la même application Express. |
| `backend/customer-order-architecture.test.js` | Créé | Onze tests ciblés avec doubles et HTTP local. |
| `backend/orders.test.js` | Modifié | Seize tests existants conservés, cinq nouveaux tests SQL/HTTP et injection de pannes dans la fixture. |
| `docs/CUSTOMER_ORDERS_ARCHITECTURE.md` | Créé | Présent rapport. |
| `docs/CUSTOMER_ORDERS_LIMITES_EXISTANTES.md` | Créé | Écarts et limites préexistants, séparés des changements d'architecture. |

CommonJS et classes JavaScript sont conservés. Le service reçoit le repository,
la configuration métier, le mailer optionnel, l'horloge et un générateur UUID
(`randomUUID` par défaut). Le controller reçoit le service et l'horloge ; le
repository reçoit la base. Aucune couche n'importe la façade `orders.js`.

Les fonctions pures `validateOrder`, `priceOrder`, `menuFingerprint`, `hash` et
`addressKey` restent dans **`order-rules.js` inchangé**. Un service supplémentaire
de tarification n'apporterait ici qu'une couche de délégation : aucune formule
n'est dupliquée ni déplacée. **`order-email.js` et le template du mailer restent
également inchangés**. Le validateur commun d'identifiants est réutilisé à l'identique.

## Confirmation : ordre exact des opérations

Le contrôle de session et la première lecture du compte précèdent la validation
de confirmation. Seuls `quoteId` et `idempotencyKey` sont utilisés ; ils sont
validés puis normalisés en minuscules. Aucun montant du navigateur n'est utilisé.

Dans la transaction existante, sur une même connexion :

1. `pg_advisory_xact_lock(7911,hashtext(clientId))` sérialise les confirmations et
   annulations du même client utilisant cette convention.
2. Relecture du compte actif avec rôle `utilisateur`.
3. Recherche des reçus par client et par clé **ou** devis, avant expiration et stock.
   Même paire : relecture de la commande, replay sans écriture ; clé réutilisée
   pour un autre devis ou devis avec une autre clé : 409, mêmes messages.
4. Lecture du devis par UUID **et propriétaire** ; 404 si absent, 409 si expiré.
5. Si modification : commande du propriétaire `FOR UPDATE`, vérification
   `en_attente`, lecture de la ligne et comparaison de l'empreinte du détail.
   Toute tentative de changer le menu donne 409.
6. Menu non archivé de démonstration `FOR UPDATE`. Pour une modification,
   minimum, prix de base et conditions proviennent de la ligne historique ;
   le stock virtuel vaut 1 puisque la réservation est déjà acquise.
7. Relecture de la distance valide, recalcul du prix et comparaison des
   empreintes du menu et du calcul. Toute divergence impose un nouveau devis.
8. Nouvelle commande uniquement : décrément conditionnel à `stock_available>0`,
   contrôlé par `RETURNING`. Aucune ligne retournée : 409.
9. Création de la commande avec identité issue du compte, statut `en_attente`,
   date d'acceptation des conditions, référence et indicateur de démonstration,
   puis ligne ; ou mise à jour des données de livraison et montants de la ligne
   existante. Les snapshots et l'identité historique ne sont pas réécrits.
10. Insertion de la confirmation dans l'outbox et du reçu d'idempotence.
11. Relecture du détail et du total SQL avant COMMIT. Tout échec annule
    réservation, commande, ligne, historique, outbox et reçu.

La génération de référence est conservée au même emplacement, y compris dans
la branche de modification. Les contraintes SQL et triggers existants restent
la dernière protection de cohérence. L'historique est écrit par les triggers,
jamais directement par ce module. Le wrapper `database.js` conserve
READ COMMITTED, COMMIT, ROLLBACK et libération de la connexion.

## Annulation et compatibilité employé

Le motif est validé avant l'identifiant, comme auparavant. Dans la transaction :
verrou consultatif client, relecture du client, commande du propriétaire
`FOR UPDATE`, replay sans effet si déjà `annulee`, sinon contrôle `en_attente`,
lecture de la réservation, restitution d'une unité et UPDATE d'annulation avec
auteur, date et motif. Réponse 204 après commit. Une erreur après restitution
annule aussi celle-ci.

Les décisions employé verrouillent la même ligne de commande. Pour une commande
existante, l'ordre commande puis menu/stock est conservé. Si annulation et refus
employé se croisent, seul le premier changement peut restituer le stock. Une
acceptation bloque les modifications et annulations suivantes. Aucun verrou
utilisateur n'est ajouté après le verrou de commande ; aucune règle employé
n'est dupliquée ou modifiée.

## Prix, dates et données personnelles

- Calcul en centimes et BigInt avec arrondi existant ; minimum obligatoire.
  Le prorata des personnes supplémentaires est une décision de projet déjà
  documentée dans `COMMANDES.md`, pas une nouvelle règle Studi.
- Remise de 10 % sur le menu dès `personnes >= minimum + 5`. Livraison exclue
  de la remise ; hors Bordeaux, `500 + arrondi(milliKm × 59 / 1000)` centimes.
- Bordeaux : pays FR, ville normalisée et code postal appartenant à la liste
  existante. Sinon, distance serveur avec source et expiration requises : 422
  si absente. Aucun kilomètre du navigateur ni distance inventée.
- Dates et horaires Europe/Paris : mêmes dates impossibles, changements d'heure,
  livraison future, préavis et livraison avant ou le jour de la prestation.
- Même validation des adresses, quantités et consentement explicite aux conditions.
  Préavis ou version contractuelle absente : mêmes erreurs bloquantes.
- Identité et téléphone viennent du compte ; adresse active préremplie. La
  livraison n'écrase pas l'adresse du compte. Les lectures de commandes et devis
  sont toujours filtrées par propriétaire.

## HTTP et notifications

Les six handlers historiques restent disponibles : `checkout`, `quote`, `create`,
`list`, `detail`, `cancel`. Les exports `MENU_SQL`, `CLIENT_SQL`, `ORDER_SELECT`
conservent leurs valeurs.

- Contexte, devis, liste et détail : 200 ; confirmation neuve ou modification :
  201 ; replay de confirmation : 200 ; annulation et replay d'annulation : 204.
- Client actif requis, session valide ; les comptes employés/administrateurs
  restent refusés sur les commandes client. Mêmes 401, 404, 409, 422 et 503,
  mêmes messages ; erreurs SQL masquées sans journalisation des données.
- CSRF avant parsing JSON, puis session : devis limités à 8 ko, confirmation
  et annulation à 2 ko. Même ordre des chemins, HEAD implicite et OPTIONS vers
  les autres routes puis le 404 historique ; cache API `no-store`.
- Après COMMIT, SMTP éventuel puis marquage `envoye`. Un échec SMTP ou de
  marquage conserve commande et reçu, réponse `confirmationEmail:pending`.
  Succès : `sent`. Sans mailer, le résultat reste `pending`, comme auparavant.
- Le replay n'envoie pas de nouvel email et ne crée pas d'outbox. Son champ
  `confirmationEmail` reste `pending` même si le premier email avait été envoyé.
- L'annulation n'ajoute pas d'email. Aucun nouveau type de notification.

## Tests et niveau de preuve

Les onze nouveaux tests d'architecture vérifient les interfaces historiques,
requêtes/propriétés, autorisations, expiration de session, menu immuable,
snapshots historiques, devis serveur et manipulations ignorées, valeurs limites
de prix, ordre des verrous, UUID canoniques, idempotence, replay sans effets,
modification sans réservation supplémentaire, annulation et restitution,
erreurs transactionnelles et notifications, routage/CSRF/limites JSON.

Les cinq nouveaux tests SQL/HTTP utilisent le schéma complet et le profil SQL
restreint dans PGlite : rollback réel après chaque écriture et lecture finale
de création ; rollback de modification ; rollback d'annulation ; email accepté
mais marquage indisponible ; manipulations des prix, identité et statut ignorées.
Les snapshots comparent commandes, lignes, historique, outbox, reçus et stock.
Les séquences peuvent avancer malgré un rollback, comportement SQL normal.

Les tests existants restent la référence pour les calculs, les distances,
devis expirés, changements de prix, propriété, dernier stock, doubles confirmations,
clés concurrentes, modifications concurrentes, annulations répétées, emails et
compatibilité des décisions employé.

**Concurrence simulée uniquement** : les appels `Promise.all` dans PGlite ne
prouvent pas la contention entre plusieurs connexions PostgreSQL. PGlite sérialise
ses transactions internes. Rollbacks, triggers et contraintes SQL y sont réels ;
les doubles vérifient l'ordre des appels. **Aucun test multi-connexion PostgreSQL
n'est exécuté**. Aucun envoi SMTP réel ni accès à la production.
Le contrôle des cycles porte sur les `require` relatifs littéraux, pas les imports
construits dynamiquement.

## Vérification depuis la racine

```powershell
npm.cmd test --prefix backend
npm.cmd audit --prefix backend
git diff --check
node backend/check-dependency-cycles.js
```

Résultats observés : **277 tests réussis** (261 de référence et 16 nouveaux),
aucun échec, aucun test ignoré ; **0 vulnérabilité** à l'audit npm ;
`git diff --check` sans erreur ; **99 fichiers JavaScript analysés, aucun cycle**.
Le test existant des callbacks `app.param` passe sans modification grâce à
l'enregistrement direct des routes sur l'application.
Ces résultats correspondent au bilan avant commit du module client.
Le commit dédié autorisé porte le message
`refactor(customer-orders): implement layered customer order management architecture`.
L'audit global est autorisé pour l'étape suivante. Aucun push, merge, déploiement
ou accès à la production n'a été effectué.
