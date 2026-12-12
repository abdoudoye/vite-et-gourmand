"use strict";

const argon2 = require("argon2");

function validateRegistration(body) {
  const errors = {};
  const data = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
  const text = (key, max, optional = false) => {
    const value = typeof body[key] === "string" ? body[key].trim() : "";
    if ((!value && !optional) || value.length > max || /[\p{Cc}\p{Cf}<>]/u.test(value)) {
      errors[key] = "Renseignez une valeur valide (sans balise ni caractère de contrôle).";
    }
    data[key] = value;
  };
  for (const key of ["firstName", "lastName", "city"]) text(key, 100);
  text("street", 200);
  text("additionalLine", 200, true);
  text("postalCode", 20);
  text("countryCode", 2);
  text("email", 254);
  data.email = data.email.toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(data.email)) {
    errors.email = "Renseignez une adresse email valide.";
  }
  text("phone", 30);
  if (!/^\+?[\d ().-]+$/.test(data.phone) || !/^\d{7,15}$/.test(data.phone.replace(/\D/g, ""))) {
    errors.phone = "Renseignez un téléphone contenant 7 à 15 chiffres.";
  }
  data.countryCode = data.countryCode.toUpperCase();
  if (!/^[A-Z]{2}$/.test(data.countryCode)) errors.countryCode = "Utilisez un code pays de deux lettres, par exemple FR.";
  if (!/^[\p{L}\p{N} -]{2,20}$/u.test(data.postalCode)) errors.postalCode = "Renseignez un code postal valide.";
  const password = body.password;
  if (typeof password !== "string" || password.length < 10 || password.length > 128 ||
      !/\p{Lu}/u.test(password) || !/\p{Ll}/u.test(password) || !/\d/.test(password) ||
      !/[^\p{L}\p{N}\s]/u.test(password) || /[\p{Cc}\p{Cf}]/u.test(password)) {
    errors.password = "Utilisez 10 à 128 caractères, avec majuscule, minuscule, chiffre et caractère spécial.";
  }
  if (typeof body.passwordConfirmation !== "string" || body.passwordConfirmation !== password) {
    errors.passwordConfirmation = "Les mots de passe doivent être identiques.";
  }
  return { data, errors };
}

class RegistrationError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

class RegistrationService {
  constructor({ repository, mailer = null, passwordHasher = argon2, now = Date.now }) {
    this.repository = repository;
    this.mailer = mailer;
    this.passwordHasher = passwordHasher;
    this.now = now;
    this.attempts = new Map();
    this.active = 0;
  }

  checkAttempt(ip) {
    const now = this.now();
    for (const [key, entry] of this.attempts) if (entry.until <= now) this.attempts.delete(key);
    const entry = this.attempts.get(ip) || { count: 0, until: now + 15 * 60 * 1000 };
    if (entry.count >= 10 || this.active >= 2 || (!this.attempts.has(ip) && this.attempts.size >= 10000)) {
      throw new RegistrationError(429, "Trop de demandes. Réessayez plus tard.");
    }
    entry.count++;
    this.attempts.set(ip, entry);
  }

  async register(body) {
    const { data, errors } = validateRegistration(body);
    if (Object.keys(errors).length) throw new RegistrationError(400, "Vérifiez les champs du formulaire.", errors);
    if (!this.repository.isAvailable()) throw new RegistrationError(503, "Inscription indisponible. Réessayez plus tard.");
    this.active++;
    try {
      const passwordHash = await this.passwordHasher.hash(body.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
      const notification = await this.repository.create(data, passwordHash);
      if (!notification) throw new RegistrationError(409, "Inscription impossible avec ces informations.");
      let welcomeEmail = "disabled";
      if (this.mailer) {
        welcomeEmail = "pending";
        try {
          await this.mailer.sendWelcome(notification.recipient);
          await this.repository.markWelcomeSent(notification.id);
          welcomeEmail = "sent";
        } catch {
          // Le compte reste créé et l'événement en attente, sans journaliser de secret.
        }
      }
      return { welcomeEmail };
    } finally {
      this.active--;
    }
  }
}

module.exports = { RegistrationService, RegistrationError, validateRegistration };
