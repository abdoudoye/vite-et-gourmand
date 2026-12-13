"use strict";

const { ReferenceRepository } = require("./src/repositories/ReferenceRepository.js");
const { ReferenceService } = require("./src/services/ReferenceService.js");
const { ReferenceController } = require("./src/controllers/ReferenceController.js");
const { ReviewRepository } = require("./src/repositories/ReviewRepository");
const { ReviewService } = require("./src/services/ReviewService");
const { ReviewController } = require("./src/controllers/ReviewController");
const { AdminMenuRepository } = require("./src/repositories/AdminMenuRepository");
const { AdminMenuService, validateMenu } = require("./src/services/AdminMenuService");
const { AdminMenuController } = require("./src/controllers/AdminMenuController");
const { AdminEmployeeRepository } = require("./src/repositories/AdminEmployeeRepository");
const { AdminEmployeeService, validateEmployee } = require("./src/services/AdminEmployeeService");
const { AdminEmployeeController } = require("./src/controllers/AdminEmployeeController");
const { AdminAccessRepository } = require("./src/repositories/AdminAccessRepository");
const { SESSION_DURATION } = require("./auth-session");
const { OrderError, fail } = require("./order-rules");
const { validId, object, text, page } = require("./src/validation/admin-input");

async function adminFor(repository, id, options) {
  const user = await repository.findById(id, options);
  if (!user || !user.is_active || user.deactivated_at !== null) fail("Authentification requise.",401);
  if (user.role_code !== "administrateur") fail("Accès réservé aux administrateurs actifs.",403);
  return user;
}

function adminHandlers({ database, mailer = null, now = Date.now }) {
  const adminAccess = new AdminAccessRepository(database);
  const route = work => async (req,res) => {
    try {
      if (!validId(req.session?.userId) || !Number.isFinite(req.session.loggedAt) || now()-req.session.loggedAt >= SESSION_DURATION) fail("Authentification requise.",401);
      if (!database) fail("Administration indisponible.",503);
      await adminFor(adminAccess,req.session.userId);
      await work(req,res);
    } catch (error) { res.status(error instanceof OrderError ? error.status : 503).json({error:error instanceof OrderError ? error.message : "Administration indisponible. Réessayez plus tard."}); }
  };
  const references = new ReferenceController(new ReferenceService(new ReferenceRepository(database)), route);
  const transaction = (req,work) => database.transaction(async tx => {
    const query = (...args)=>tx.query(...args);
    await adminFor(adminAccess,req.session.userId,{query,lock:true});
    return work(query);
  });
  const adminEmployees = new AdminEmployeeController({ service: new AdminEmployeeService({ repository: new AdminEmployeeRepository(database), mailer }), protect: route, transaction });
  const adminMenus = new AdminMenuController({ service: new AdminMenuService(new AdminMenuRepository(database)), protect: route, transaction });
  const reviewController = new ReviewController({ service: new ReviewService(new ReviewRepository(database)), database, now, protect: route, transaction });
  return {
    dashboard:route(async(_req,res)=>res.json({statistics:{available:false,reason:"MongoDB non configuré. Les statistiques par menu et le chiffre d’affaires par période restent à intégrer."}})),
    employees: adminEmployees.list,
    createEmployee: adminEmployees.create,
    deactivateEmployee: adminEmployees.deactivate,
    menus: adminMenus.list,
    references: references.list,
    updateMenu: adminMenus.update,
    reviews: reviewController.list,
    moderateReview: reviewController.moderate
  };
}
module.exports={adminHandlers,validateEmployee,validateMenu,validId,text,object,page};
