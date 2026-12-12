"use strict";

const { MenuRepository, MENUS_SQL } = require("./src/repositories/MenuRepository.js");
const { MenuService } = require("./src/services/MenuService.js");

// Adaptateur conservé pour les scripts et tests existants, sans dupliquer la logique.
async function getMenus(database) {
  return new MenuService(new MenuRepository(database)).findAll();
}

module.exports = { getMenus, MENUS_SQL };
