"use strict";

const { Router, json } = require("express");

function createAuthRouter(controller, { mutation, sessionMiddleware }) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.post("/api/auth/login", mutation, json({ limit: "2kb" }), sessionMiddleware, controller.login);
  router.get("/api/auth/me", sessionMiddleware, controller.me);
  router.post("/api/auth/logout", mutation, sessionMiddleware, controller.logout);
  return router;
}

module.exports = { createAuthRouter };
