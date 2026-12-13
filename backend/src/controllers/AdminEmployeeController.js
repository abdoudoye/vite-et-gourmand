"use strict";

class AdminEmployeeController {
  constructor({ service, protect, transaction }) {
    this.service = service;
    this.transaction = transaction;
    this.list = protect(this.list.bind(this));
    this.create = protect(this.create.bind(this));
    this.deactivate = protect(this.deactivate.bind(this));
  }

  async list(req, res) {
    res.json(await this.service.findAll(req.query));
  }

  async create(req, res) {
    const result = await this.service.create(req.session.userId, req.body, work => this.transaction(req, work));
    res.status(201).json(result);
  }

  async deactivate(req, res) {
    res.json(await this.service.deactivate(req.params.id, req.body, work => this.transaction(req, work)));
  }
}

module.exports = { AdminEmployeeController };
