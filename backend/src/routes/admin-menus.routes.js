"use strict";

const { Router, json } = require("express");

function createAdminMenusRouter(controller, { mutation, sessionMiddleware }) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.get("/api/admin/menus", sessionMiddleware, controller.list);
  router.post("/api/admin/menus/:id", mutation, json({ limit: "48kb" }), sessionMiddleware, controller.update);
  return router;
}

module.exports = { createAdminMenusRouter };
