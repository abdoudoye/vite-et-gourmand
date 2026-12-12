"use strict";

const { AuthRepository, LOGIN_SQL, ME_SQL } = require("./src/repositories/AuthRepository.js");
const { AuthService } = require("./src/services/AuthService.js");
const { AuthController } = require("./src/controllers/AuthController.js");

function authHandlers({ database, clearCookie, now = Date.now }) {
  const controller = new AuthController({ service: new AuthService({ repository: new AuthRepository(database), now }), clearCookie });
  return { login: controller.login, me: controller.me, logout: controller.logout };
}

module.exports = { LOGIN_SQL, ME_SQL, authHandlers };
