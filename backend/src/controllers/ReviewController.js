"use strict";
const { SESSION_DURATION } = require("../../auth-session");
const { OrderError, fail } = require("../../order-rules");
const { validId } = require("../validation/admin-input");
class ReviewController {
  constructor({ service, database, now = Date.now, protect, transaction }) {
    this.service = service; this.database = database; this.now = now; this.transaction = transaction;
    this.create = this.create.bind(this);
    if (protect) {
      this.list = protect(this.list.bind(this));
      this.moderate = protect(this.moderate.bind(this));
    }
  }
  async create(req,res) {
    try {
      if (!validId(req.session?.userId) || !Number.isFinite(req.session.loggedAt) || this.now()-req.session.loggedAt >= SESSION_DURATION) fail("Authentification requise.",401);
      if (!this.database) fail("Avis indisponibles.",503);
      await this.service.create(req.session.userId,req.params.id,req.body);
      res.status(201).json({message:"Avis enregistré, en attente de validation."});
    } catch(error) {res.status(error instanceof OrderError?error.status:503).json({error:error instanceof OrderError?error.message:"Avis indisponibles. Réessayez plus tard."});}
  }
  async list(req,res) { res.json(await this.service.findAll(req.query)); }
  async moderate(req,res) {
    res.json(await this.service.moderate(req.session.userId,req.params.id,req.body,work => this.transaction(req,work)));
  }
}
module.exports = { ReviewController };
