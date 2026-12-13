"use strict";

const session = require("express-session");
const { SESSION_DURATION } = require("./constants.js");
const { digest } = require("./session-digest.js");

// Sessions locales bornées ; pas de données personnelles ni de mot de passe dans le store.
class LocalSessionStore extends session.Store {
  constructor({ now = Date.now, maximum = 1000 } = {}) { super(); this.entries = new Map(); this.now = now; this.maximum = maximum; }
  get(sid, callback) {
    const key = digest(sid);
    const entry = this.entries.get(key);
    if (entry && entry.expires <= this.now()) this.entries.delete(key);
    callback(null, entry && entry.expires > this.now() ? JSON.parse(entry.data) : null);
  }
  set(sid, data, callback) {
    for (const [key, entry] of this.entries) if (entry.expires <= this.now()) this.entries.delete(key);
    const key = digest(sid);
    if (!this.entries.has(key) && this.entries.size >= this.maximum) return callback(new Error("Sessions indisponibles."));
    this.entries.set(key, { data: JSON.stringify(data), expires: Math.min(new Date(data.cookie.expires).getTime(), data.loggedAt + SESSION_DURATION) });
    callback(null);
  }
  destroy(sid, callback) { this.entries.delete(digest(sid)); callback(null); }
}

module.exports = { LocalSessionStore };
