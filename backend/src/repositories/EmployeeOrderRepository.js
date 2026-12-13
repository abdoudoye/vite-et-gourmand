"use strict";

const STAFF_SQL = "SELECT id::text,role_code,is_active,deactivated_at FROM vg.users WHERE id=$1";
const SUMMARY_SQL = `SELECT o.id::text,o.reference,o.user_id::text AS "clientId",o.service_date::text AS "serviceDate",
  o.delivery_at AS "deliveryAt",o.status_code AS status,s.label AS "statusLabel",o.is_demo AS "isDemo",
  i.menu_title_snapshot AS "menuTitle",i.people_count AS people,t.total_cents::text AS "totalCents"
  FROM vg.orders o JOIN vg.order_items i ON i.order_id=o.id JOIN vg.order_totals t ON t.order_id=o.id
  JOIN vg.order_statuses s ON s.code=o.status_code`;

class EmployeeOrderRepository {
  constructor(database) {
    this.database = database;
    this.query = (...args) => database.query(...args);
  }
  isAvailable() { return Boolean(this.database); }
  transaction(work) {
    return this.database.transaction(tx => work((...args) => tx.query(...args)));
  }
  async findStaff(id, query = this.query) {
    return (await query(STAFF_SQL, [id])).rows[0];
  }
  async findAll(status, clientId, offset) {
    return (await this.query(SUMMARY_SQL + ` WHERE ($1::text IS NULL OR o.status_code=$1)
        AND ($2::bigint IS NULL OR o.user_id=$2) ORDER BY o.created_at DESC,o.id DESC LIMIT 50 OFFSET $3`, [status,clientId,offset])).rows;
  }
  async lockForShare(query, id) {
    return (await query("SELECT id FROM vg.orders WHERE id=$1 FOR SHARE", [id])).rows.length > 0;
  }
  async findForUpdate(query, id) {
    return (await query("SELECT status_code FROM vg.orders WHERE id=$1 FOR UPDATE", [id])).rows[0];
  }
  async findSummary(query, id) {
    return (await query(SUMMARY_SQL + " WHERE o.id=$1", [id])).rows[0];
  }
  async findDetails(query, id) {
    return (await query(`SELECT customer_first_name AS "firstName",customer_last_name AS "lastName",
    customer_email AS email,customer_phone AS phone,delivery_street AS street,delivery_additional_line AS "additionalLine",
    delivery_postal_code AS "postalCode",delivery_city AS city,delivery_country_code AS "countryCode",accepted_at AS "acceptedAt",
    change_reason AS "changeReason",terms_version AS "termsVersion",material_loaned AS "materialLoaned"
    FROM vg.orders WHERE id=$1`, [id])).rows[0];
  }
  async findAmounts(query, id) {
    return (await query(`SELECT gross_amount_cents AS "grossCents",discount_cents AS "discountCents",net_amount_cents AS "menuCents",
    order_conditions_snapshot AS "orderConditions",storage_conditions_snapshot AS "storageConditions"
    FROM vg.order_items WHERE order_id=$1`,[id])).rows[0];
  }
  async findHistory(query, id) {
    return (await query(`SELECT h.status_code AS status,s.label AS "statusLabel",h.changed_at AS date,
    h.changed_by_user_id::text AS "actorId",h.reason FROM vg.order_status_history h
    JOIN vg.order_statuses s ON s.code=h.status_code WHERE h.order_id=$1 ORDER BY h.changed_at,h.id`,[id])).rows;
  }
  async findContacts(query, id) {
    return (await query(`SELECT contact_method AS method,contacted_at AS date,reason,action,employee_id::text AS "employeeId"
    FROM vg.order_contacts WHERE order_id=$1 ORDER BY contacted_at,id`,[id])).rows;
  }
  async findMenuItem(query, id) {
    return (await query("SELECT menu_id FROM vg.order_items WHERE order_id=$1", [id])).rows[0];
  }
  async recordContact(query, id, actorId, decision) {
    await query(`INSERT INTO vg.order_contacts(order_id,employee_id,contact_method,contacted_at,reason,action)
            VALUES($1,$2,$3,$4,$5,'annulation')`, [id,actorId,decision.contact.method,decision.contact.at,decision.reason]);
  }
  async restoreStock(query, menuId) {
    await query("UPDATE vg.menus SET stock_available=stock_available+1 WHERE id=$1", [menuId]);
  }
  async updateStatus(query, id, actorId, decision, at) {
    await query(`UPDATE vg.orders SET status_code=$1,changed_by_user_id=$2,change_reason=$3,
          accepted_at=CASE WHEN $1='accepte' THEN $4::timestamptz ELSE accepted_at END
          WHERE id=$5 AND status_code='en_attente'`, [decision.status,actorId,decision.reason,at,id]);
  }
}

module.exports = { EmployeeOrderRepository, STAFF_SQL };
