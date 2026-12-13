"use strict";

const argon2 = require("argon2");
const { fail } = require("../../order-rules");
const { validateRegistration } = require("./RegistrationService");
const { validId, object, page } = require("../validation/admin-input");

function validateEmployee(body) {
  object(body, ["firstName","lastName","email","phone","password","passwordConfirmation","isDemo"]);
  const { data, errors } = validateRegistration(body);
  if (["firstName","lastName","email","phone","password","passwordConfirmation"].some(key => errors[key]) || typeof body.isDemo !== "boolean") fail("Vérifiez l’identité, le téléphone, l’email et les deux mots de passe (10 à 128 caractères, majuscule, minuscule, chiffre, caractère spécial).");
  return { ...data, isDemo: body.isDemo };
}

class AdminEmployeeService {
  constructor({ repository, mailer = null, passwordHasher = argon2 }) {
    this.repository = repository;
    this.mailer = mailer;
    this.passwordHasher = passwordHasher;
    this.hashing = 0;
  }

  async findAll(query) {
    return this.repository.findAll(page(query));
  }

  async create(userId, body, transaction) {
    const data = validateEmployee(body);
    if (this.hashing >= 2) fail("Trop de cr\u00e9ations simultan\u00e9es. R\u00e9essayez.", 429);
    this.hashing++;
    let result;
    try {
      const passwordHash = await this.passwordHasher.hash(body.password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
      result = await transaction(async query => {
        const user = await this.repository.insert(query, data, passwordHash, userId);
        if (!user) fail("Un compte utilise d\u00e9j\u00e0 cet email.", 409);
        const notification = await this.repository.enqueueCreated(query, user);
        return { user, notification };
      });
    } finally { this.hashing--; }
    // Le compteur est libere apres la transaction, avant l'envoi externe.
    const notification = await this.notifyCreated(result);
    return { employee: result.user, notification };
  }

  async notifyCreated(result) {
    let notification = this.mailer?.sendEmployeeCreated ? "pending" : "disabled";
    if (this.mailer?.sendEmployeeCreated) {
      try {
        await this.mailer.sendEmployeeCreated(result.user.email);
        await this.repository.markNotificationSent(result.notification.id);
        notification = "sent";
      } catch { /* Compte conserve ; notification en attente, aucun secret journalise. */ }
    }
    return notification;
  }

  async deactivate(id, body, transaction) {
    if (!validId(id)) fail("Employ\u00e9 introuvable.", 404);
    object(body, []);
    return transaction(async query => {
      const user = await this.repository.findForUpdate(query, id);
      if (!user || user.role_code !== "employe") fail("Employ\u00e9 introuvable.", 404);
      if (!user.is_active) return { replayed: true };
      await this.repository.deactivate(query, id);
      return { replayed: false };
    });
  }
}

module.exports = { AdminEmployeeService, validateEmployee };
