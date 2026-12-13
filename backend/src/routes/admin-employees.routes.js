"use strict";

const { Router, json } = require("express");

// Declaration unique, utilisable sur l'application ou sur un routeur autonome.
function registerAdminEmployeeRoutes(router, controller, { mutation, sessionMiddleware }) {
  router.get("/api/admin/employees", sessionMiddleware, controller.list);
  router.post("/api/admin/employees", mutation, json({ limit: "4kb" }), sessionMiddleware, controller.create);
  router.post("/api/admin/employees/:id/deactivate", mutation, json({ limit: "1kb" }), sessionMiddleware, controller.deactivate);
  return router;
}

function createAdminEmployeesRouter(controller, middlewares) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  return registerAdminEmployeeRoutes(router, controller, middlewares);
}

module.exports = { createAdminEmployeesRouter, registerAdminEmployeeRoutes };
