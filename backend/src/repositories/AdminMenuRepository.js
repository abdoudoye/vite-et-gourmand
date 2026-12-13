"use strict";

const MENU_COLUMNS = 'id::text,title,description,theme_id::text AS "themeId",diet_id::text AS "dietId",minimum_people AS "minimumPeople",base_price_cents AS "basePriceCents",stock_available AS stock,order_conditions AS "orderConditions",storage_conditions AS "storageConditions",notice_hours AS "noticeHours",is_demo AS "isDemo",archived_at AS "archivedAt"';

class AdminMenuRepository {
  constructor(database) { this.database = database; }

  async findAll(offset) {
    return (await this.database.query(`SELECT ${MENU_COLUMNS} FROM vg.menus ORDER BY id LIMIT 50 OFFSET $1`, [offset])).rows;
  }

  async findForUpdate(query, id) {
    return (await query(`SELECT ${MENU_COLUMNS} FROM vg.menus WHERE id=$1 FOR UPDATE`, [id])).rows[0];
  }

  async themeExists(query, id) {
    return (await query("SELECT id FROM vg.themes WHERE id=$1", [id])).rows.length > 0;
  }

  async dietExists(query, id) {
    return (await query("SELECT id FROM vg.diets WHERE id=$1", [id])).rows.length > 0;
  }

  async update(query, id, data) {
    return (await query(`UPDATE vg.menus SET title=$1,description=$2,theme_id=$3,diet_id=$4,minimum_people=$5,base_price_cents=$6,
          stock_available=$7,order_conditions=$8,storage_conditions=$9,notice_hours=$10 WHERE id=$11 RETURNING ${MENU_COLUMNS}`,
      [data.title,data.description,data.themeId,data.dietId,data.minimumPeople,data.basePriceCents,data.stock,data.orderConditions,data.storageConditions,data.noticeHours,id])).rows[0];
  }
}

module.exports = { AdminMenuRepository };
