"use strict";

const { Router, json } = require("express");

function createAdminEmployeesRouter(controller, { mutation, sessionMiddleware }) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.get("/api/admin/employees", sessionMiddleware, controller.list);
  router.post("/api/admin/employees", mutation, json({ limit: "4kb" }), sessionMiddleware, controller.create);
  router.post("/api/admin/employees/:id/deactivate", mutation, json({ limit: "1kb" }), sessionMiddleware, controller.deactivate);
  return router;
}

module.exports = { createAdminEmployeesRouter };
