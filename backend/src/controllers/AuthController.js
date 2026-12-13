"use strict";

const { AuthError } = require("../services/AuthService.js");
const { perform } = require("../sessions/session-actions.js");

class AuthController {
  constructor({ service, clearCookie, sessionAction = perform }) {
    this.service = service;
    this.clearCookie = clearCookie;
    this.sessionAction = sessionAction;
    this.login = this.login.bind(this);
    this.me = this.me.bind(this);
    this.logout = this.logout.bind(this);
  }

  unavailable(res) {
    return res.status(503).json({ error: "Authentification indisponible. Réessayez plus tard." });
  }

  async login(req, res) {
    if (!req.is("application/json")) return res.status(415).json({ error: "Format JSON requis." });
    try {
      await this.service.login(req.body, req.ip, async (user, time) => {
        await this.establishSession(req, res, user, time);
      });
    } catch (error) {
      if (error instanceof AuthError) {
        if (error.status === 429) res.set("Retry-After", "900");
        return res.status(error.status).json({ error: error.message });
      }
      return this.unavailable(res);
    }
  }

  async establishSession(req, res, user, time) {
    let creatingSession = false;
    try {
      await this.sessionAction(req.session, "regenerate");
      creatingSession = true;
      req.session.userId = user.id;
      req.session.loggedAt = time;
      await this.sessionAction(req.session, "save");
      res.json({ user });
    } catch (error) {
      if (creatingSession) {
        try { await this.sessionAction(req.session, "destroy"); } catch { /* Aucun détail du store exposé. */ }
        req.session = null;
        this.clearCookie(res);
      }
      throw error;
    }
  }

  async me(req, res) {
    if (!req.session.userId) return res.status(401).json({ error: "Authentification requise." });
    try {
      const user = await this.service.currentUser(req.session.userId, req.session.loggedAt);
      if (!user) {
        await this.sessionAction(req.session, "destroy");
        this.clearCookie(res);
        return res.status(401).json({ error: "Authentification requise." });
      }
      res.json({ user });
    } catch { return this.unavailable(res); }
  }

  async logout(req, res) {
    try {
      await this.sessionAction(req.session, "destroy");
      this.clearCookie(res);
      res.status(204).end();
    } catch { return this.unavailable(res); }
  }
}

module.exports = { AuthController };
