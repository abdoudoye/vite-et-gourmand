"use strict";

class AdminAccessRepository {
  constructor(database) {
    this.query = (...args) => database.query(...args);
  }

  async findById(id, { query = this.query, lock = false } = {}) {
    return (await query(`SELECT id::text,role_code,is_active,deactivated_at FROM vg.users WHERE id=$1${lock ? " FOR SHARE" : ""}`, [id])).rows[0];
  }
}

module.exports = { AdminAccessRepository };
