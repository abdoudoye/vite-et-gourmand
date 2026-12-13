"use strict";
const { fail } = require("../../order-rules");
const { validId, object, text, page } = require("../validation/admin-input");
class ReviewService {
  constructor(repository) { this.repository = repository; }
  async create(userId,id,body) {
        if (!validId(id)) fail("Commande introuvable.",404);
        object(body,["rating","comment"]);
        if (!Number.isInteger(body.rating) || body.rating<1 || body.rating>5) fail("La note doit être un entier de 1 à 5.");
        const comment=text(body.comment,2000,true);
        await this.repository.transaction(async tx=>{
          const user=await this.repository.findClient(tx,userId);
          if (!user?.is_active || user.deactivated_at!==null) fail("Authentification requise.",401);
          if (user.role_code!=="utilisateur") fail("Avis réservés aux clients.",403);
          const order=await this.repository.findOwnedOrder(tx,id,userId);
          if (!order) fail("Commande introuvable.",404);
          if (order.status_code!=="terminee") fail("Un avis est possible uniquement après une commande terminée.",409);
          const inserted=await this.repository.insert(tx,id,body.rating,comment,order.is_demo);
          if (!inserted) fail("Un avis existe déjà pour cette commande.",409);
        });
  }
  async moderate(userId,id,body,transaction) {
      if (!validId(id)) fail("Avis introuvable.",404);
      object(body,["status"]);
      if (!["valide","refuse"].includes(body.status)) fail("Décision de modération invalide.");
      return transaction(async query=>{
        const tx = { query };
        const review=await this.repository.findForUpdate(tx,id);
        if (!review) fail("Avis introuvable.",404);
        const order=await this.repository.findOrder(tx,review.order_id);
        if (order?.status_code!=="terminee") fail("Seuls les avis liés à une commande terminée peuvent être modérés.",409);
        if (review.moderation_status===body.status) return {replayed:true};
        if (review.moderation_status!=="en_attente") fail("Cet avis a déjà été modéré.",409);
        await this.repository.moderate(tx,body.status,userId,id);
        return {replayed:false};
      });
  }
  async findAll(query) {
    const status=query.status??"en_attente";
    if (!["en_attente","valide","refuse"].includes(status)) fail("Statut d’avis invalide.");
    return this.repository.findAll(status,page(query));
  }
}
module.exports = { ReviewService };
