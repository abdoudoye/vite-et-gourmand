"use strict";

class AdminMenuController {
  constructor({ service, protect, transaction }) {
    this.service = service;
    this.transaction = transaction;
    this.list = protect(this.list.bind(this));
    this.update = protect(this.update.bind(this));
  }

  async list(req, res) {
    res.json(await this.service.findAll(req.query));
  }

  async update(req, res) {
    res.json(await this.service.update(req.params.id, req.body, work => this.transaction(req, work)));
  }
}

module.exports = { AdminMenuController };
