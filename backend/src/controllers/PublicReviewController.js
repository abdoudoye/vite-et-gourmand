"use strict";

class PublicReviewController {
  constructor(service) {
    this.service = service;
    this.list = this.list.bind(this);
  }

  async list(_req, res) {
    try {
      res.json(await this.service.findAll());
    } catch {
      res.status(503).json({error:"Avis indisponibles."});
    }
  }
}

module.exports = { PublicReviewController };
