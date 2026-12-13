"use strict";

class ReferenceService {
  constructor(repository) { this.repository = repository; }

  async findAll() {
    const themes = await this.repository.findThemes();
    const diets = await this.repository.findDiets();
    return { themes, diets };
  }
}

module.exports = { ReferenceService };
