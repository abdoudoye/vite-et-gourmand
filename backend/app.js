"use strict";

const express = require("express");
const path = require("node:path");
const { MenuRepository } = require("./src/repositories/MenuRepository.js");
const { MenuService } = require("./src/services/MenuService.js");
const { MenuController } = require("./src/controllers/MenuController.js");
const { createMenusRouter } = require("./src/routes/menus.routes.js");
const { createReferencesRouter } = require("./src/routes/references.routes.js");
const { createPublicReviewsRouter } = require("./src/routes/public-reviews.routes.js");
const { RegistrationRepository } = require("./src/repositories/RegistrationRepository.js");
const { RegistrationService } = require("./src/services/RegistrationService.js");
const { RegistrationController } = require("./src/controllers/RegistrationController.js");
const { createRegistrationRouter } = require("./src/routes/registration.routes.js");
const { readSessionConfig, createSession, sameOriginMutation } = require("./auth-session.js");
const { AuthRepository } = require("./src/repositories/AuthRepository.js");
const { AuthService } = require("./src/services/AuthService.js");
const { AuthController } = require("./src/controllers/AuthController.js");
const { createAuthRouter } = require("./src/routes/auth.routes.js");
const { orderHandlers } = require("./orders.js");
const { readOrderConfig } = require("./order-rules.js");
const { employeeOrderHandlers } = require("./employee-orders.js");
const { adminHandlers } = require("./admin.js");
const { reviewHandlers } = require("./reviews.js");

// Chemin absolu basé sur ce fichier, indépendant du dossier de lancement de Node.
const frontendDirectory = path.resolve(__dirname, "..", "frontend");

function createApp({ database = null, mailer = null, sessionConfig = readSessionConfig(), sessionStore, orderConfig = readOrderConfig(), now } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", sessionConfig.trustProxy || false);
  app.use("/api", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  const registration = new RegistrationController(new RegistrationService({
    repository: new RegistrationRepository(database), mailer
  }));
  app.use(createRegistrationRouter(registration));
  const sessions = createSession({ config: sessionConfig, database, store: sessionStore });
  const auth = new AuthController({
    service: new AuthService({ repository: new AuthRepository(database), now }), clearCookie: sessions.clear
  });
  const mutation = sameOriginMutation(sessionConfig);
  app.use(createAuthRouter(auth, { mutation, sessionMiddleware: sessions.middleware }));
  const orders = orderHandlers({ database, config: orderConfig, mailer, now });
  app.get("/api/orders/checkout", sessions.middleware, orders.checkout);
  app.post("/api/orders/quote", mutation, express.json({ limit: "8kb" }), sessions.middleware, orders.quote);
  app.post("/api/orders/:id/quote", mutation, express.json({ limit: "8kb" }), sessions.middleware, orders.quote);
  app.post("/api/orders/:id/cancel", mutation, express.json({ limit: "2kb" }), sessions.middleware, orders.cancel);
  app.post("/api/orders", mutation, express.json({ limit: "2kb" }), sessions.middleware, orders.create);
  app.get("/api/orders", sessions.middleware, orders.list);
  app.get("/api/orders/:id", sessions.middleware, orders.detail);
  const employee = employeeOrderHandlers({ database, now });
  app.get("/api/employee/orders", sessions.middleware, employee.list);
  app.get("/api/employee/orders/:id", sessions.middleware, employee.detail);
  app.post("/api/employee/orders/:id/decision", mutation, express.json({ limit:"4kb" }), sessions.middleware, employee.decision);
  const admin = adminHandlers({ database, mailer, now });
  app.get("/api/admin/dashboard", sessions.middleware, admin.dashboard);
  app.get("/api/admin/employees", sessions.middleware, admin.employees);
  app.post("/api/admin/employees", mutation, express.json({limit:"4kb"}), sessions.middleware, admin.createEmployee);
  app.post("/api/admin/employees/:id/deactivate", mutation, express.json({limit:"1kb"}), sessions.middleware, admin.deactivateEmployee);
  app.get("/api/admin/menus", sessions.middleware, admin.menus);
  app.use(createReferencesRouter({ list: admin.references }, sessions.middleware));
  app.post("/api/admin/menus/:id", mutation, express.json({limit:"48kb"}), sessions.middleware, admin.updateMenu);
  app.get("/api/admin/reviews", sessions.middleware, admin.reviews);
  app.post("/api/admin/reviews/:id/moderate", mutation, express.json({limit:"1kb"}), sessions.middleware, admin.moderateReview);
  const reviews = reviewHandlers({ database, now });
  app.post("/api/orders/:id/review", mutation, express.json({limit:"16kb"}), sessions.middleware, reviews.create);
  app.use(createPublicReviewsRouter({ list: reviews.publicList }));
  app.get("/api/health/db", async (_req, res) => {
    try {
      if (!database) throw new Error("Configuration absente");
      await database.query("SELECT 1 AS ok");
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  const menuRepository = new MenuRepository(database);
  const menuService = new MenuService(menuRepository);
  const menuController = new MenuController(menuService);
  app.use(createMenusRouter(menuController));
  app.use("/api", (_req, res) => res.status(404).json({ error: "Ressource introuvable." }));
  // Apres toutes les routes API, avant les fichiers statiques.
  app.use((error, _req, res, next) => {
    if (error.type === "entity.too.large") return res.status(413).json({ error: "Formulaire trop volumineux." });
    if (error.type === "entity.parse.failed") return res.status(400).json({ error: "JSON invalide." });
    // Ne jamais journaliser d'erreur de session brute ou exposer de pile/SQL.
    res.status(503).json({ error: "Service indisponible. Réessayez plus tard." });
  });
  app.use(express.static(frontendDirectory));
  app.get("/", (_req, res) => res.send("Bienvenue sur Vite & Gourmand !"));
  return app;
}

module.exports = { createApp };
