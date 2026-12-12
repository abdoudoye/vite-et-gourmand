"use strict";

const { RegistrationError } = require("../services/RegistrationService.js");

class RegistrationController {
  constructor(service) {
    this.service = service;
    this.register = this.register.bind(this);
  }

  async register(req, res) {
    try {
      this.service.checkAttempt(req.ip);
      if (!req.is("application/json")) return res.status(415).json({ error: "Format JSON requis." });
      const result = await this.service.register(req.body);
      return res.status(201).json({ message: "Votre compte client a été créé.", welcomeEmail: result.welcomeEmail });
    } catch (error) {
      if (error instanceof RegistrationError) {
        if (error.status === 429) res.set("Retry-After", "900");
        const body = { error: error.message };
        if (error.errors) body.errors = error.errors;
        return res.status(error.status).json(body);
      }
      return res.status(503).json({ error: "Inscription indisponible. Réessayez plus tard." });
    }
  }
}

module.exports = { RegistrationController };
