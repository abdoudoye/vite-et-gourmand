"use strict";

const { OrderError, fail } = require("../../order-rules.js");
const { SESSION_DURATION } = require("../../auth-session.js");

class EmployeeOrderController {
  constructor({ service, now = Date.now }) {
    this.service = service;
    this.now = now;
    this.list = this.protect(this.list.bind(this));
    this.detail = this.protect(this.detail.bind(this));
    this.decision = this.protect(this.decision.bind(this));
  }

  protect(work) {
    return async (req, res) => {
      try {
        if (!req.session?.userId || !Number.isFinite(req.session.loggedAt) || this.now()-req.session.loggedAt >= SESSION_DURATION) fail("Authentification requise.", 401);
        req.staff = await this.service.authorize(req.session.userId);
        await work(req, res);
      } catch (error) {
        res.status(error instanceof OrderError ? error.status : 503).json({ error: error instanceof OrderError ? error.message : "Commandes indisponibles. R\u00e9essayez plus tard." });
      }
    };
  }

  async list(req, res) { res.json(await this.service.findAll(req.query)); }
  async detail(req, res) { res.json(await this.service.detail(req.staff.id, req.params.id)); }
  async decision(req, res) { res.json(await this.service.decision(req.staff.id, req.params.id, req.body)); }
}

module.exports = { EmployeeOrderController };
