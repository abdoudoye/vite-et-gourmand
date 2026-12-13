# Commandes employé : écarts et limites préexistants

Ces constats sont séparés du refactoring. Ils ne sont pas corrigés et ne doivent
pas être présentés comme des fonctionnalités terminées. Les exigences Studi
ci-dessous reprennent les instructions de l'utilisateur et AGENTS.md ; le PDF
officiel reste absent du dépôt.

## Comparaison fonctionnelle

| Point demandé | Comportement existant conservé | Écart ou limite |
| --- | --- | --- |
| Contact avant modification ou annulation | Le refus exige motif, mode et date de contact, conservés dans `order_contacts` avec l'action `annulation`. Aucun appel ou email de contact n'est effectué par l'application. | La trace reste déclarative. Pas de modification générale ni d'annulation employé exposée ; la règle complète n'est donc pas implémentée pour ces parcours absents. L'acceptation ne requiert pas de contact. |
| Filtre par statut et client | `status` et `clientId` combinables, pagination par `offset`, validation serveur et requêtes paramétrées. | Fonctionnalité présente ; le filtre client utilise son identifiant, pas une recherche par nom. |
| Accepté, préparation, livraison, livré, attente de matériel, terminée | Les codes existent et sont consultables/filtrables. Seules les décisions `en_attente → accepte` ou `en_attente → refusee` sont exposées. | Les transitions après acceptation ne sont pas disponibles. Le statut filtrable ne prouve pas qu'une transition est implémentée. |
| Notifications de retour du matériel | Aucun envoi ni événement d'outbox dans le module de décision employé. Le type SQL `retour_materiel` existe. | Notification de restitution non implémentée dans ce parcours. Les confirmations client existantes restent séparées et inchangées. |
| Délai de 10 jours ouvrés | Le schéma comporte une échéance `material_return_due_at`. | Pas de calcul du délai ouvré ni de parcours de retour du matériel dans ce module. Ne pas assimiler 10 jours ouvrés à 10 jours calendaires. |
| Frais de 600 euros | Le schéma fixe `material_penalty_cents` à 60 000 centimes. | Cette valeur en base ne constitue pas un mécanisme de notification, d'application ou de paiement des frais ; aucun tel parcours n'est ajouté. |
| Administrateur disposant des fonctionnalités employé | Les trois routes de commandes employé autorisent `employe` et `administrateur`, avec compte actif. | Accès présent sur ce périmètre, sans préjuger des autres modules. Les écarts sur avis, menus, plats et horaires restent documentés dans leurs rapports. |

## Faiblesses techniques et limites conservées

- **Révocation pendant une transaction** : les droits sont relus avant le verrou
  de commande, mais le SELECT du compte ne prend pas de verrou explicite. Une
  désactivation ou rétrogradation après cette lecture n'est pas sérialisée avec
  la décision déjà en cours. Aucun `FOR SHARE` utilisateur n'a été ajouté
  silencieusement ; une évolution devra analyser les verrous des autres parcours.
- **Refus et annulation distincts** : le refus utilise `refusee`, une trace de
  contact avec action `annulation` et ne remplit pas `cancelled_at`. L'annulation
  client utilise `annulee`. Ces conventions du schéma restent distinctes.
- **Réservation historique supposée** : le refus restitue une unité pour une
  commande en attente possédant une ligne. Il ne prouve pas indépendamment qu'un
  ancien import ou une donnée manuelle avait réellement réservé cette unité.
  Les tests créent leurs commandes via le parcours client pour garantir cette
  précondition ; aucune réparation de données n'est effectuée.
- **UPDATE conditionnel** : la décision vérifie le statut sous `FOR UPDATE`, puis
  utilise un UPDATE conditionné à `en_attente`. Le résultat de cet UPDATE n'est
  pas contrôlé par son nombre de lignes, comme auparavant. Les protections
  existantes reposent sur le verrou et la vérification de l'état.
- **Notifications absentes du module employé** : l'absence d'envoi signifie qu'il
  n'existe pas de comportement SMTP employé à préserver. Les confirmations client
  conservent le compte rendu d'échec existant ; les tests vérifient que les
  décisions ne consomment ni ne renvoient ces événements en attente.
- **Concurrence testée en mémoire** : `Promise.all` sur PGlite n'est pas un test de
  contention entre plusieurs connexions PostgreSQL. Cette limite est explicite
  dans le rapport d'architecture. Aucun accès à une base installée n'est nécessaire
  pour les tests exécutés et aucun accès à la production n'a été réalisé.
