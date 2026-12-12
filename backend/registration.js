"use strict";

const { RegistrationRepository, REGISTER_SQL } = require("./src/repositories/RegistrationRepository.js");
const { RegistrationService, validateRegistration } = require("./src/services/RegistrationService.js");
const { RegistrationController } = require("./src/controllers/RegistrationController.js");

// Interface historique pour les tests, l'administration et les scripts existants.
function registrationHandler({ database, mailer = null }) {
  return new RegistrationController(new RegistrationService({
    repository: new RegistrationRepository(database), mailer
  })).register;
}

module.exports = { REGISTER_SQL, validateRegistration, registrationHandler };
