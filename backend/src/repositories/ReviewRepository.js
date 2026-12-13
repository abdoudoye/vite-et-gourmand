"use strict";
class ReviewRepository {
  constructor(database) { this.database = database; }
  transaction(work) { return this.database.transaction(work); }
  async findClient(tx, id) { return (await tx.query("SELECT role_code,is_active,deactivated_at FROM vg.users WHERE id=$1 FOR SHARE", [id])).rows[0]; }
  async findOwnedOrder(tx, id, userId) { return (await tx.query("SELECT status_code,is_demo FROM vg.orders WHERE id=$1 AND user_id=$2 FOR SHARE", [id,userId])).rows[0]; }
  async insert(tx, id, rating, comment, isDemo) { return (await tx.query("INSERT INTO vg.reviews(order_id,rating,comment,is_demo) VALUES($1,$2,$3,$4) ON CONFLICT(order_id) DO NOTHING RETURNING id", [id,rating,comment,isDemo])).rows.length > 0; }
  async findForUpdate(tx, id) { return (await tx.query("SELECT order_id,moderation_status FROM vg.reviews WHERE id=$1 FOR UPDATE", [id])).rows[0]; }
  async findOrder(tx, id) { return (await tx.query("SELECT status_code FROM vg.orders WHERE id=$1 FOR SHARE", [id])).rows[0]; }
  async moderate(tx, status, userId, id) { await tx.query("UPDATE vg.reviews SET moderation_status=$1,moderated_by_user_id=$2,moderated_at=now() WHERE id=$3", [status,userId,id]); }
  async findAll(status, offset) { return (await this.database.query(`SELECT r.id::text,o.reference,o.status_code AS "orderStatus",r.rating,r.comment,r.moderation_status AS status,
        r.is_demo AS "isDemo",r.created_at AS "createdAt",r.moderated_at AS "moderatedAt",r.moderated_by_user_id::text AS "moderatorId"
        FROM vg.reviews r JOIN vg.orders o ON o.id=r.order_id WHERE r.moderation_status=$1 ORDER BY r.created_at,r.id LIMIT 50 OFFSET $2`, [status,offset])).rows; }
}
module.exports = { ReviewRepository };
