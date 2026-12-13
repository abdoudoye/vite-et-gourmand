"use strict";
const { Router, json } = require("express");
function createReviewsRouter({ create, list, moderate }, { mutation, sessionMiddleware }) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.get("/api/admin/reviews", sessionMiddleware, list);
  router.post("/api/admin/reviews/:id/moderate", mutation, json({limit:"1kb"}), sessionMiddleware, moderate);
  router.post("/api/orders/:id/review", mutation, json({limit:"16kb"}), sessionMiddleware, create);
  return router;
}
module.exports = { createReviewsRouter };
