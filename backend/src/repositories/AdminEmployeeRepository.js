"use strict";

const STAFF_COLUMNS = 'id::text,first_name AS "firstName",last_name AS "lastName",email,phone,is_active AS "isActive",is_demo AS "isDemo",created_at AS "createdAt",deactivated_at AS "deactivatedAt"';

class AdminEmployeeRepository {
  constructor(database) { this.database = database; }

  async findAll(offset) {
    return (await this.database.query(`SELECT ${STAFF_COLUMNS} FROM vg.users WHERE role_code='employe' ORDER BY id DESC LIMIT 50 OFFSET $1`, [offset])).rows;
  }

  async insert(query, data, passwordHash, createdBy) {
    return (await query(`INSERT INTO vg.users(role_code,first_name,last_name,email,phone,password_hash,is_active,is_demo,created_by_user_id)
            VALUES('employe',$1,$2,$3,$4,$5,true,$6,$7) ON CONFLICT (lower(email)) DO NOTHING RETURNING ${STAFF_COLUMNS}`,
      [data.firstName,data.lastName,data.email,data.phone,passwordHash,data.isDemo,createdBy])).rows[0];
  }

  async enqueueCreated(query, user) {
    return (await query("INSERT INTO vg.email_outbox(user_id,kind,recipient) VALUES($1,'nouvel_employe',$2) RETURNING id", [user.id,user.email])).rows[0];
  }

  async markNotificationSent(id) {
    await this.database.query("UPDATE vg.email_outbox SET status='envoye',sent_at=now(),attempts=attempts+1 WHERE id=$1", [id]);
  }

  async findForUpdate(query, id) {
    return (await query("SELECT role_code,is_active FROM vg.users WHERE id=$1 FOR UPDATE", [id])).rows[0];
  }

  async deactivate(query, id) {
    await query("UPDATE vg.users SET is_active=false,deactivated_at=now() WHERE id=$1 AND role_code='employe'", [id]);
  }
}

module.exports = { AdminEmployeeRepository };
