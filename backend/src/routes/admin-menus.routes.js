"use strict";

const { Router, json } = require("express");

// Declaration unique, utilisable sur l'application ou sur un routeur autonome.
function registerAdminMenuRoutes(router, controller, { mutation, sessionMiddleware }) {
  router.get("/api/admin/menus", sessionMiddleware, controller.list);
  router.post("/api/admin/menus/:id", mutation, json({ limit: "48kb" }), sessionMiddleware, controller.update);
  return router;
}

function createAdminMenusRouter(controller, middlewares) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  return registerAdminMenuRoutes(router, controller, middlewares);
}

module.exports = { createAdminMenusRouter, registerAdminMenuRoutes };
