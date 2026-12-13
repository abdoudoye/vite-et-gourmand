"use strict";

const { EmployeeOrderRepository, STAFF_SQL } = require("./src/repositories/EmployeeOrderRepository");
const { EmployeeOrderService, validateDecision, STATUSES } = require("./src/services/EmployeeOrderService");
const { EmployeeOrderController } = require("./src/controllers/EmployeeOrderController");

function employeeOrderHandlers({ database, now = Date.now }) {
  const controller = new EmployeeOrderController({ service: new EmployeeOrderService({ repository: new EmployeeOrderRepository(database), now }), now });
  return { list: controller.list, detail: controller.detail, decision: controller.decision };
}

module.exports = { employeeOrderHandlers, validateDecision, STATUSES, STAFF_SQL };
