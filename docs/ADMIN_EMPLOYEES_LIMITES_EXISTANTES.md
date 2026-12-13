# Comptes employés : constats préexistants conservés

Ces observations proviennent du parcours existant avant son extraction.
Elles sont séparées des changements d'architecture et ne sont pas corrigées ici.

- **Notification envoyée, marquage SQL en échec** : le compte reste créé, la
  réponse indique `pending` et l'événement reste en attente, même si le serveur
  SMTP a accepté l'email. Un futur mécanisme de reprise devra tenir compte du
  risque d'envoi répété ; l'envoi externe et le marquage ne sont pas atomiques.
- **Reprise des notifications** : aucun traitement automatique de reprise de
  l'outbox n'a été identifié dans le backend examiné. Une notification en attente
  n'est donc pas présentée comme une garantie de réessai effectif. Même avec les
  emails désactivés, l'événement est créé et conservé en attente.
- **Compteur local de concurrence** : la limite de deux créations est propre à
  une instance des handlers (désormais du service), en mémoire. Elle n'est pas
  partagée entre plusieurs processus et ne constitue pas un quota par période.
- **Révocation et sessions** : la désactivation ne purge pas immédiatement toutes
  les sessions stockées du compte. Les droits sont refusés à la relecture du
  compte par les endpoints protégés et `/api/auth/me` peut détruire la session
  courante. Aucun nettoyage global supplémentaire n'est ajouté.
- **Transmission initiale des accès** : l'email invite l'employé à contacter
  l'administrateur par un canal distinct et ne contient aucun mot de passe.
  Aucun nouveau parcours d'activation ou de définition du mot de passe n'est
  introduit par ce refactoring.

Les écarts fonctionnels confirmés avec le sujet Studi concernant les droits des
employés sur les menus, plats, horaires et avis, ainsi que l'accès des
administrateurs aux fonctionnalités des employés, restent suivis dans
`ADMIN_MENUS_ARCHITECTURE.md` et `AVIS_ARCHITECTURE.md`. Les autorisations actuelles
restent inchangées jusqu'à une correction fonctionnelle distincte.
