"use strict";

const { Router, json } = require("express");

function createEmployeeOrdersRouter(controller, { mutation, sessionMiddleware }) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.get("/api/employee/orders", sessionMiddleware, controller.list);
  router.get("/api/employee/orders/:id", sessionMiddleware, controller.detail);
  router.post("/api/employee/orders/:id/decision", mutation, json({ limit: "4kb" }), sessionMiddleware, controller.decision);
  return router;
}

module.exports = { createEmployeeOrdersRouter };
