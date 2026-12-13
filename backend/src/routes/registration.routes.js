"use strict";

const { Router, json } = require("express");

function createRegistrationRouter(controller) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.post("/api/auth/register", json({ limit: "16kb" }), controller.register);
  return router;
}

module.exports = { createRegistrationRouter };
