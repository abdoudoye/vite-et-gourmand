"use strict";

const { Router } = require("express");

function createPublicReviewsRouter(controller) {
  const router = Router();
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  router.get("/api/reviews", controller.list);
  return router;
}

module.exports = { createPublicReviewsRouter };
