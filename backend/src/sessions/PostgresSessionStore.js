"use strict";

const session = require("express-session");
const { SESSION_DURATION } = require("./constants.js");
const { digest } = require("./session-digest.js");

class PostgresSessionStore extends session.Store {
  constructor(database) { super(); this.database = database; }
  get(sid, callback) {
    this.database.query("SELECT session_data FROM vg.web_sessions WHERE sid_digest=$1 AND expires_at>now()", [digest(sid)])
      .then(({ rows }) => callback(null, rows[0]?.session_data || null), () => callback(new Error("Sessions indisponibles.")));
  }
  set(sid, data, callback) {
    const expires = new Date(Math.min(new Date(data.cookie.expires).getTime(), data.loggedAt + SESSION_DURATION));
    this.database.query(`INSERT INTO vg.web_sessions (sid_digest, session_data, expires_at) VALUES ($1,$2::jsonb,$3)
      ON CONFLICT (sid_digest) DO UPDATE SET session_data=EXCLUDED.session_data, expires_at=EXCLUDED.expires_at`,
    [digest(sid), JSON.stringify(data), expires])
      .then(() => callback(null), () => callback(new Error("Sessions indisponibles.")));
  }
  destroy(sid, callback) {
    this.database.query("DELETE FROM vg.web_sessions WHERE sid_digest=$1", [digest(sid)])
      .then(() => callback(null), () => callback(new Error("Sessions indisponibles.")));
  }
}

module.exports = { PostgresSessionStore };
