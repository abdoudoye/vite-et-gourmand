"use strict";

const { Router } = require("express");

function createReferencesRouter(controller, sessionMiddleware) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.get("/api/admin/references", sessionMiddleware, controller.list);
  return router;
}

module.exports = { createReferencesRouter };
