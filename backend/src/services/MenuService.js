"use strict";

class MenuService {
  constructor(repository) {
    this.repository = repository;
  }

  async findAll() {
    const rows = await this.repository.findAll();
    return rows.map((row) => {
      const id = Number(row.id);
      if (!Number.isSafeInteger(id) || id < 1) throw new Error("Identifiant non pris en charge.");
      return { ...row, id };
    });
  }
}

module.exports = { MenuService };
