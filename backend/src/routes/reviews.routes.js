"use strict";

const { Router, json } = require("express");

// Declaration unique, utilisable sur l'application ou sur un routeur autonome.
function registerReviewRoutes(router, { create, list, moderate }, { mutation, sessionMiddleware }) {
  router.get("/api/admin/reviews", sessionMiddleware, list);
  router.post("/api/admin/reviews/:id/moderate", mutation, json({limit:"1kb"}), sessionMiddleware, moderate);
  router.post("/api/orders/:id/review", mutation, json({limit:"16kb"}), sessionMiddleware, create);
  return router;
}

function createReviewsRouter(controller, middlewares) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  return registerReviewRoutes(router, controller, middlewares);
}

module.exports = { createReviewsRouter, registerReviewRoutes };
