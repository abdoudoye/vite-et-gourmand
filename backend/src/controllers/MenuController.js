"use strict";

class MenuController {
  constructor(service) {
    this.service = service;
    this.list = this.list.bind(this);
  }

  async list(_req, res) {
    try {
      res.json(await this.service.findAll());
    } catch {
      res.status(503).json({ error: "Catalogue indisponible. Réessayez plus tard." });
    }
  }
}

module.exports = { MenuController };
