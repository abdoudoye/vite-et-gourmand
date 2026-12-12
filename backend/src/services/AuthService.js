"use strict";

const argon2 = require("argon2");
const { randomBytes } = require("node:crypto");
const { SESSION_DURATION } = require("../sessions/constants.js");

let dummyHash;
function getDummyHash() {
  // Même vérification coûteuse pour un email absent ; aucun compte factice créé.
  if (!dummyHash) dummyHash = argon2.hash(randomBytes(32), { type: argon2.argon2id,
    memoryCost: 65536, timeCost: 3, parallelism: 1 }).catch((error) => { dummyHash = null; throw error; });
  return dummyHash;
}
const eligible = (user) => user && ["utilisateur", "employe", "administrateur"].includes(user.role_code) && user.is_active === true && user.deactivated_at === null;
const publicUser = (user) => ({ id: String(user.id), firstName: user.first_name, lastName: user.last_name, email: user.email, role: user.role_code });

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

class AuthService {
  constructor({ repository, now = Date.now, passwordVerifier = argon2, dummyHashProvider = getDummyHash }) {
    this.repository = repository;
    this.now = now;
    this.passwordVerifier = passwordVerifier;
    this.dummyHashProvider = dummyHashProvider;
    this.attempts = new Map();
    this.active = 0;
  }

  async login(body, ip, establishSession) {
    const time = this.now();
    for (const [key, entry] of this.attempts) if (entry.until <= time) this.attempts.delete(key);
    const entry = this.attempts.get(ip) || { count: 0, until: time + 15 * 60 * 1000 };
    if (entry.count >= 10 || this.active >= 2 || (!this.attempts.has(ip) && this.attempts.size >= 10000)) {
      throw new AuthError(429, "Trop de demandes. Réessayez plus tard.");
    }
    entry.count++;
    this.attempts.set(ip, entry);
    const { email, password } = body || {};
    if (typeof email !== "string" || email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== "string" || !password.length || password.length > 128) {
      throw new AuthError(401, "Email ou mot de passe incorrect.");
    }
    if (!this.repository.isAvailable()) throw new AuthError(503, "Authentification indisponible. Réessayez plus tard.");
    this.active++;
    try {
      const fallback = await this.dummyHashProvider();
      const user = await this.repository.findByEmail(email.trim().toLowerCase());
      const hash = typeof user?.password_hash === "string" && user.password_hash.startsWith("$argon2id$") ? user.password_hash : fallback;
      let valid = false;
      try { valid = await this.passwordVerifier.verify(hash, password); }
      catch { await this.passwordVerifier.verify(fallback, password); }
      if (!valid || hash === fallback || !eligible(user)) throw new AuthError(401, "Email ou mot de passe incorrect.");
      // Le compteur reste occupé jusqu'à la sauvegarde et au nettoyage éventuel.
      await establishSession(publicUser(user), time);
    } finally {
      this.active--;
    }
  }

  async currentUser(id, loggedAt) {
    if (!this.repository.isAvailable()) throw new AuthError(503, "Authentification indisponible. Réessayez plus tard.");
    const user = await this.repository.findById(id);
    if (!eligible(user) || !Number.isFinite(loggedAt) || this.now() - loggedAt >= SESSION_DURATION) return null;
    return publicUser(user);
  }
}

module.exports = { AuthService, AuthError };
