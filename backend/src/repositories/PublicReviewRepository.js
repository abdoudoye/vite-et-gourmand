"use strict";

const PUBLIC_REVIEWS_SQL = `SELECT r.id::text,r.rating,r.comment,r.is_demo AS "isDemo",r.created_at AS "createdAt"
          FROM vg.reviews r JOIN vg.orders o ON o.id=r.order_id WHERE r.moderation_status='valide' AND o.status_code='terminee'
          ORDER BY r.created_at DESC,r.id DESC LIMIT 20`;

class PublicReviewRepository {
  constructor(database) { this.database = database; }

  async findAll() {
    return (await this.database.query(PUBLIC_REVIEWS_SQL)).rows;
  }
}

module.exports = { PublicReviewRepository, PUBLIC_REVIEWS_SQL };
