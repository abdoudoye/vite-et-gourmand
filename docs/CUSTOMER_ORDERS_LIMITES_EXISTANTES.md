# Commandes client : écarts et limites préexistants

Ces constats concernent uniquement le module client examiné. Ils ne constituent
pas l'audit global, qui attend l'accord de l'utilisateur. Aucune anomalie ou
fonctionnalité manquante n'est corrigée dans ce refactoring. Le PDF officiel
Studi reste absent du dépôt ; les points ci-dessous comparent les exigences
rappelées par l'utilisateur et les comportements existants.

## Comparaison fonctionnelle Studi

| Exigence | Comportement conservé | Limite ou écart |
| --- | --- | --- |
| Hors Bordeaux : 5 € + 0,59 €/km | Calcul en centimes depuis une distance sourcée non expirée en base ; revalidation à la confirmation. | Formule présente. Pas de calcul automatique d'itinéraire ni d'interface d'alimentation des distances ; 422 si aucune distance valide. Convention de trajet et provenance réelle restent à établir par l'opérateur autorisé. |
| Remise de 10 % dès minimum + 5 personnes | Seuil exact, remise sur le menu, arrondi au centime ; livraison non remisée. | Règle présente. Le prorata des personnes supplémentaires est une décision de projet existante, documentée dans `COMMANDES.md`, distincte du texte du sujet. |
| Détail du prix avant confirmation | Devis serveur avec brut, remise, net du menu, livraison et total ; conservation du parcours frontend. | Présent et testé côté API ; aucune nouvelle recette visuelle complète du frontend n'est revendiquée. |
| Modification et annulation avant acceptation | Toutes deux limitées à `en_attente`, contrôlées côté serveur et sous verrou à confirmation/annulation. | Présent pour les parcours implémentés. Un menu devenu archivé ou non fictif n'est plus accessible au contexte/devis de modification via la requête historique du menu. |
| Menu immuable en modification | Contrôle du menu au contexte, au devis et à la confirmation ; protection SQL existante. | Présent ; aucune substitution de menu ajoutée. |
| Suivi chronologique | Historique des statuts trié par date puis identifiant ; triggers datent les changements. | Lecture présente. Le cycle employé après acceptation reste incomplet ; une modification d'adresse/quantité sans changement de statut n'ajoute pas un événement de statut. |
| Email de confirmation | Outbox atomique, SMTP après commit, pas de réémission au replay ; compte rendu de panne. | Transport optionnel ; sans configuration active, pas d'envoi effectif. Pas de traitement automatique de reprise identifié. L'annulation n'envoie pas d'email dans le parcours actuel. |
| Informations personnelles du client | Contexte depuis le compte, adresse préremplie, identité figée à la création, commandes/devis filtrés par propriétaire. | Pas de vérification postale réelle de l'adresse ; changer la livraison ne modifie pas le profil et l'identité historique n'est pas éditable via ce module. Politique de conservation des devis et données à préciser. |

## Limites techniques préexistantes conservées

- **Révocation pendant une transaction** : le compte est relu après le verrou
  consultatif mais sans verrou de ligne utilisateur explicite. Une désactivation
  postérieure à cette lecture n'est pas synchronisée avec la transaction en cours.
  Aucun verrou supplémentaire n'est ajouté sans étude distincte.
- **Statut de notification au replay** : `confirmationEmail` vaut `pending` même
  si le premier envoi avait réussi ; le replay ne consulte pas l'outbox et ne
  renvoie pas l'email. Ce champ ne doit pas servir de preuve de livraison SMTP.
- **Envoi et marquage non atomiques** : un email peut être accepté avant une
  panne du marquage SQL. Commande et reçu restent validés, événement en attente.
  Une future reprise devra tenir compte d'un éventuel doublon d'envoi.
- **Devis sans réservation** : plusieurs devis peuvent exister pour le dernier
  stock ; seule la confirmation réserve. Un devis peut donc être refusé ensuite.
  Ce comportement est intentionnel et conservé.
- **Entretien des devis** : aucun nettoyage automatique n'est introduit. Les
  reçus référencent les devis ; une politique de conservation doit respecter ces
  références et les données personnelles qu'ils contiennent.
- **Identifiants de menus numériques** : le DTO convertit `menuId` en Number et
  le formulaire exige un entier sûr. Les identifiants de commandes restent des
  chaînes, mais des identifiants de menus bigint dépassant la précision JS ne
  sont pas correctement couverts par le contrat historique.
- **Validations volontairement inchangées** : les champs de prix, identité ou
  statut inconnus sont ignorés, pas utilisés comme autorité. Le motif d'annulation
  interdit les caractères de contrôle et balises, mais n'a pas exactement les
  mêmes restrictions Unicode que les textes du formulaire et les motifs employé.
- **Réservations historiques** : l'annulation suppose que la commande avait
  réservé une unité. Les données seed/manuelles n'en apportent pas toujours la
  preuve ; aucune réparation de données ou de stock n'est effectuée.
- **Bordeaux et adresses déclaratives** : la gratuité repose sur pays, ville
  normalisée et code postal saisis. Cette validation ne prouve pas l'existence
  de la voie ni son appartenance géographique réelle à Bordeaux.
- **Périmètre catalogue** : le contexte/devis ne sélectionne que les menus de
  démonstration non archivés (`is_demo=true`). Ce filtre existant reste inchangé.
- **Concurrence** : les essais parallèles de PGlite ne sont pas des tests entre
  plusieurs connexions PostgreSQL. Aucun verrou, comportement du pool ou SMTP
  réel n'a été validé sur une base installée ou en production pendant cette étape.

Les limites du cycle employé et du retour de matériel restent suivies dans
`EMPLOYEE_ORDERS_LIMITES_EXISTANTES.md`. Aucun élargissement de fonctionnalité,
audit global, push, merge ou déploiement n'est réalisé ici.
