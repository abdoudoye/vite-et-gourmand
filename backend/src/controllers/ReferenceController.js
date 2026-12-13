"use strict";

class ReferenceController {
  constructor(service, protect) {
    this.service = service;
    // Le decorateur historique conserve autorisations et erreurs administratives.
    this.list = protect(this.list.bind(this));
  }

  async list(_req, res) {
    res.json(await this.service.findAll());
  }
}

module.exports = { ReferenceController };
