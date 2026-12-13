"use strict";

const LOGIN_SQL = `SELECT id::text, first_name, last_name, email, role_code, is_active, deactivated_at, password_hash
  FROM vg.users WHERE lower(email)=$1`;
const ME_SQL = `SELECT id::text, first_name, last_name, email, role_code, is_active, deactivated_at
  FROM vg.users WHERE id=$1`;

class AuthRepository {
  constructor(database) {
    this.database = database;
  }

  isAvailable() {
    return Boolean(this.database);
  }

  async findByEmail(email) {
    return (await this.database.query(LOGIN_SQL, [email])).rows[0];
  }

  async findById(id) {
    return (await this.database.query(ME_SQL, [id])).rows[0];
  }
}

module.exports = { AuthRepository, LOGIN_SQL, ME_SQL };
