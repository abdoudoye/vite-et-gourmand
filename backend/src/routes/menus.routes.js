"use strict";

const { Router } = require("express");

function createMenusRouter(controller) {
  const router = Router();
  // L'ancienne route laissait OPTIONS atteindre le 404 API, sans réponse automatique.
  router.use((req, _res, next) => next(req.method === "OPTIONS" ? "router" : undefined));
  // Chemin complet pour conserver exactement la correspondance de la route initiale.
  router.get("/api/menus", controller.list);
  return router;
}

module.exports = { createMenusRouter };
