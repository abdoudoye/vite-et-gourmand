"use strict";

const { Router, json } = require("express");

// Declaration unique, utilisable sur l'application ou sur un routeur autonome.
function registerEmployeeOrderRoutes(router, controller, { mutation, sessionMiddleware }) {
  router.get("/api/employee/orders", sessionMiddleware, controller.list);
  router.get("/api/employee/orders/:id", sessionMiddleware, controller.detail);
  router.post("/api/employee/orders/:id/decision", mutation, json({ limit: "4kb" }), sessionMiddleware, controller.decision);
  return router;
}

function createEmployeeOrdersRouter(controller, middlewares) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  return registerEmployeeOrderRoutes(router, controller, middlewares);
}

module.exports = { createEmployeeOrdersRouter, registerEmployeeOrderRoutes };
