"use strict";

const MENU_SQL = "SELECT * FROM vg.menus WHERE id=$1 AND archived_at IS NULL AND is_demo=true";
const CLIENT_SQL = "SELECT id::text,first_name,last_name,email,phone,role_code,is_active,deactivated_at FROM vg.users WHERE id=$1";
const ORDER_SELECT = `SELECT o.id::text,o.reference,o.status_code AS status,s.label AS "statusLabel",
  o.service_date::text AS "serviceDate",o.delivery_at AS "deliveryAt",o.delivery_street AS street,
  o.delivery_additional_line AS "additionalLine",o.delivery_postal_code AS "postalCode",o.delivery_city AS city,
  o.delivery_country_code AS "countryCode",i.menu_id::text AS "menuId",i.menu_title_snapshot AS "menuTitle",
  i.people_count AS people,i.gross_amount_cents AS "grossCents",i.discount_cents AS "discountCents",
  o.delivery_fee_cents AS "deliveryCents",t.total_cents::text AS "totalCents",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('status',h.status_code,'date',h.changed_at) ORDER BY h.changed_at,h.id)
    FROM vg.order_status_history h WHERE h.order_id=o.id),'[]'::jsonb) AS history
  FROM vg.orders o JOIN vg.order_items i ON i.order_id=o.id JOIN vg.order_totals t ON t.order_id=o.id
  JOIN vg.order_statuses s ON s.code=o.status_code WHERE o.user_id=$1`;

class CustomerOrderRepository {
  constructor(database) {
    this.database = database;
    this.query = (...args) => database.query(...args);
  }
  isAvailable() { return Boolean(this.database); }
  supportsTransactions() { return typeof this.database.transaction === "function"; }
  transaction(work) { return this.database.transaction(tx => work((sql, values) => tx.query(sql, values))); }
  async findClient(id, query = this.query) { return (await query(CLIENT_SQL, [id])).rows[0]; }
  async findMenu(id, lock = false, query = this.query) { return (await query(MENU_SQL + (lock ? " FOR UPDATE" : ""), [id])).rows[0]; }
  async findDistance(key, query = this.query) {
    return (await query(`SELECT distance_km::text,source_reference,expires_at FROM vg.delivery_distances
    WHERE address_key=$1 AND expires_at>now()`, [key])).rows[0];
  }
  async findOrder(userId, id, query = this.query) { return (await query(ORDER_SELECT + " AND o.id=$2", [userId,id])).rows[0]; }
  async findEditable(userId, id, lock = false, query = this.query) {
    return (await query("SELECT id::text,status_code FROM vg.orders WHERE id=$1 AND user_id=$2" + (lock ? " FOR UPDATE" : ""), [id,userId])).rows[0];
  }
  async findItem(id, query = this.query) { return (await query("SELECT * FROM vg.order_items WHERE order_id=$1", [id])).rows[0]; }
  async findAddress(userId) {
    return (await this.query(`SELECT street,additional_line AS "additionalLine",postal_code AS "postalCode",city,country_code AS "countryCode"
        FROM vg.addresses WHERE user_id=$1 AND archived_at IS NULL ORDER BY is_default DESC,id LIMIT 1`, [userId])).rows[0] || null;
  }
  async saveQuote(id, userId, payload, expiresAt) {
    await this.query("INSERT INTO vg.order_quotes(id,user_id,payload,expires_at) VALUES($1,$2,$3::jsonb,$4)", [id,userId,JSON.stringify(payload),expiresAt]);
  }
  async lockCustomer(query, id) { await query("SELECT pg_advisory_xact_lock(7911,hashtext($1))", [id]); }
  async findReceipts(query, userId, key, quoteId) {
    return (await query(`SELECT quote_id::text,idempotency_key::text,order_id::text FROM vg.order_receipts
          WHERE user_id=$1 AND (idempotency_key=$2 OR quote_id=$3)`, [userId,key,quoteId])).rows;
  }
  async findQuote(query, quoteId, userId) { return (await query("SELECT payload,expires_at FROM vg.order_quotes WHERE id=$1 AND user_id=$2", [quoteId,userId])).rows[0]; }
  async reserveStock(query, menuId) {
    return (await query("UPDATE vg.menus SET stock_available=stock_available-1 WHERE id=$1 AND stock_available>0 RETURNING id", [menuId])).rows.length > 0;
  }
  async updateOrder(query, data, fresh, customerId, at, id) {
    await query(`UPDATE vg.orders SET delivery_street=$1,delivery_additional_line=$2,delivery_postal_code=$3,delivery_city=$4,delivery_country_code=$5,
            service_date=$6,delivery_at=$7,delivery_in_bordeaux=$8,distance_km=$9,distance_source=$10,delivery_fee_cents=$11,
            changed_by_user_id=$12,change_reason='Modification par le client',terms_version=$13,terms_accepted_at=$14 WHERE id=$15 AND user_id=$12`,
      [data.street,data.additionalLine || null,data.postalCode,data.city,data.countryCode,data.serviceDate,data.deliveryAt,fresh.inBordeaux,
        fresh.distanceKm,fresh.distanceSource,fresh.deliveryCents,customerId,fresh.termsVersion,at,id]);
  }
  async updateItem(query, id, data, fresh) {
    await query(`UPDATE vg.order_items SET people_count=$1,gross_amount_cents=$2,pricing_policy=$3,discount_percent=$4,discount_cents=$5 WHERE order_id=$6`,
      [data.people,fresh.grossCents,fresh.pricingPolicy,fresh.discountPercent,fresh.discountCents,id]);
  }
  async insert(query, table, columns, values) {
    return query(`INSERT INTO vg.${table} (${columns.join(",")}) VALUES (${values.map((_, index) => "$" + (index + 1)).join(",")}) RETURNING id::text`, values);
  }
  async insertOrder(query, reference, customer, data, fresh, at, isDemo) {
    const created = await this.insert(query, "orders", ["reference","user_id","customer_first_name","customer_last_name","customer_email","customer_phone",
          "delivery_street","delivery_additional_line","delivery_postal_code","delivery_city","delivery_country_code","service_date","delivery_at",
          "delivery_in_bordeaux","distance_km","distance_source","delivery_fee_cents","status_code","changed_by_user_id","change_reason","terms_version","terms_accepted_at","is_demo"],
        [reference,customer.id,customer.first_name,customer.last_name,customer.email,customer.phone,data.street,data.additionalLine || null,data.postalCode,data.city,data.countryCode,
          data.serviceDate,data.deliveryAt,fresh.inBordeaux,fresh.distanceKm,fresh.distanceSource,fresh.deliveryCents,"en_attente",customer.id,"Création par le client",fresh.termsVersion,at,isDemo]);
    return created.rows[0].id;
  }
  async insertItem(query, orderId, data, fresh) {
    await this.insert(query, "order_items", ["order_id","menu_id","people_count","gross_amount_cents","pricing_policy","discount_percent","discount_cents"],
          [orderId,data.menuId,data.people,fresh.grossCents,fresh.pricingPolicy,fresh.discountPercent,fresh.discountCents]);
  }
  async enqueueConfirmation(query, customer, orderId) {
    return (await query("INSERT INTO vg.email_outbox(user_id,order_id,kind,recipient) VALUES($1,$2,'confirmation_commande',$3) RETURNING id::text", [customer.id,orderId,customer.email])).rows[0];
  }
  async insertReceipt(query, userId, key, quoteId, orderId) {
    await query("INSERT INTO vg.order_receipts(user_id,idempotency_key,quote_id,order_id) VALUES($1,$2,$3,$4)", [userId,key,quoteId,orderId]);
  }
  async markConfirmationSent(id) { await this.query("UPDATE vg.email_outbox SET status='envoye',sent_at=now(),attempts=attempts+1 WHERE id=$1", [id]); }
  async findAll(userId, offset) {
    return (await this.query(ORDER_SELECT + " ORDER BY o.created_at DESC,o.id DESC LIMIT 50 OFFSET $2", [userId,offset])).rows;
  }
  async findForCancel(query, userId, id) { return (await query("SELECT status_code FROM vg.orders WHERE id=$1 AND user_id=$2 FOR UPDATE", [id,userId])).rows[0]; }
  async restoreStock(query, menuId) { await query("UPDATE vg.menus SET stock_available=stock_available+1 WHERE id=$1", [menuId]); }
  async cancel(query, userId, id, reason, at) {
    await query(`UPDATE vg.orders SET status_code='annulee',cancelled_at=$1,cancellation_reason=$2,
          changed_by_user_id=$3,change_reason='Annulation par le client' WHERE id=$4 AND user_id=$3`, [at,reason,userId,id]);
  }
}

module.exports = { CustomerOrderRepository, MENU_SQL, CLIENT_SQL, ORDER_SELECT };
