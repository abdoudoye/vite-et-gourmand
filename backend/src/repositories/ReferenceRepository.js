"use strict";

class ReferenceRepository {
  constructor(database) { this.database = database; }

  async findThemes() {
    return (await this.database.query("SELECT id::text,name FROM vg.themes ORDER BY name")).rows;
  }

  async findDiets() {
    return (await this.database.query("SELECT id::text,name FROM vg.diets ORDER BY name")).rows;
  }
}

module.exports = { ReferenceRepository };
