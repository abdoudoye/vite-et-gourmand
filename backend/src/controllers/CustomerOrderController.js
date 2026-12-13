"use strict";

const { OrderError, fail } = require("../../order-rules.js");
const { SESSION_DURATION } = require("../../auth-session.js");

class CustomerOrderController {
  constructor({ service, now = Date.now }) {
    this.service = service;
    this.now = now;
    for (const method of ["checkout", "quote", "create", "list", "detail", "cancel"]) {
      this[method] = this.protect(this[method].bind(this));
    }
  }

  protect(work) {
    return async (req, res) => {
      try {
        if (!req.session?.userId || !Number.isFinite(req.session.loggedAt) || this.now() - req.session.loggedAt >= SESSION_DURATION) fail("Authentification requise.", 401);
        req.customer = await this.service.authorize(req.session.userId);
        await work(req, res);
      } catch (error) {
        res.status(error instanceof OrderError ? error.status : 503).json({ error: error instanceof OrderError ? error.message : "Commandes indisponibles. Réessayez plus tard." });
      }
    };
  }

  async checkout(req, res) { res.json(await this.service.checkout(req.customer, req.query)); }
  async quote(req, res) { res.json(await this.service.quote(req.customer, req.params.id, req.body)); }
  async create(req, res) {
    const result = await this.service.create(req.customer, req.body);
    res.status(result.replayed ? 200 : 201).json(result);
  }
  async list(req, res) { res.json(await this.service.findAll(req.customer.id, req.query)); }
  async detail(req, res) { res.json(await this.service.detail(req.customer.id, req.params.id)); }
  async cancel(req, res) {
    await this.service.cancel(req.customer.id, req.params.id, req.body);
    res.status(204).end();
  }
}

module.exports = { CustomerOrderController };
