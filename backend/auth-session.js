"use strict";

// Façade historique : mêmes exports et mêmes classes de stockage.
const { readSessionConfig, createSession } = require("./src/sessions/session-config.js");
const { sameOriginMutation } = require("./src/middlewares/sameOriginMutation.js");
const { LocalSessionStore } = require("./src/sessions/LocalSessionStore.js");
const { PostgresSessionStore } = require("./src/sessions/PostgresSessionStore.js");
const { SESSION_DURATION } = require("./src/sessions/constants.js");

module.exports = { readSessionConfig, createSession, sameOriginMutation, LocalSessionStore, PostgresSessionStore, SESSION_DURATION };
