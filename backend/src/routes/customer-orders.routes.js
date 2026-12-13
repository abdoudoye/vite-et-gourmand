"use strict";

const { json } = require("express");

// Enregistrement direct : conserve aussi les callbacks app.param historiques.
function registerCustomerOrderRoutes(router, controller, { mutation, sessionMiddleware }) {
  router.get("/api/orders/checkout", sessionMiddleware, controller.checkout);
  router.post("/api/orders/quote", mutation, json({ limit: "8kb" }), sessionMiddleware, controller.quote);
  router.post("/api/orders/:id/quote", mutation, json({ limit: "8kb" }), sessionMiddleware, controller.quote);
  router.post("/api/orders/:id/cancel", mutation, json({ limit: "2kb" }), sessionMiddleware, controller.cancel);
  router.post("/api/orders", mutation, json({ limit: "2kb" }), sessionMiddleware, controller.create);
  router.get("/api/orders", sessionMiddleware, controller.list);
  router.get("/api/orders/:id", sessionMiddleware, controller.detail);
  return router;
}

module.exports = { registerCustomerOrderRoutes };
