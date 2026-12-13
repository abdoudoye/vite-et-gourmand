"use strict";

// Une seule instruction : PostgreSQL annule aussi le compte si l'adresse ou l'email échoue.
// ON CONFLICT protège également deux inscriptions simultanées avec le même email.
const REGISTER_SQL = `WITH new_user AS (
  INSERT INTO vg.users (role_code, first_name, last_name, email, phone, password_hash, is_active)
  VALUES ('utilisateur', $1, $2, $3, $4, $5, true)
  ON CONFLICT (lower(email)) DO NOTHING RETURNING id, email
), new_address AS (
  INSERT INTO vg.addresses (user_id, street, additional_line, postal_code, city, country_code, is_default)
  SELECT id, $6, $7, $8, $9, $10, true FROM new_user
), welcome AS (
  INSERT INTO vg.email_outbox (user_id, kind, recipient)
  SELECT id, 'bienvenue', email FROM new_user RETURNING id, recipient
) SELECT id, recipient FROM welcome`;

class RegistrationRepository {
  constructor(database) {
    this.database = database;
  }

  isAvailable() {
    return Boolean(this.database);
  }

  async create(data, passwordHash) {
    const { rows } = await this.database.query(REGISTER_SQL, [data.firstName, data.lastName, data.email,
      data.phone, passwordHash, data.street, data.additionalLine || null, data.postalCode, data.city, data.countryCode]);
    return rows[0];
  }

  async markWelcomeSent(id) {
    await this.database.query("UPDATE vg.email_outbox SET status='envoye', sent_at=now(), attempts=attempts+1 WHERE id=$1", [id]);
  }
}

module.exports = { RegistrationRepository, REGISTER_SQL };
