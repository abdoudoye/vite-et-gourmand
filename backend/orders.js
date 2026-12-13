"use strict";

const { CustomerOrderRepository, MENU_SQL, CLIENT_SQL, ORDER_SELECT } = require("./src/repositories/CustomerOrderRepository");
const { CustomerOrderService } = require("./src/services/CustomerOrderService");
const { CustomerOrderController } = require("./src/controllers/CustomerOrderController");

function orderHandlers({ database, config, mailer = null, now = Date.now }) {
  const controller = new CustomerOrderController({ service: new CustomerOrderService({ repository: new CustomerOrderRepository(database), config, mailer, now }), now });
  return { checkout: controller.checkout, quote: controller.quote, create: controller.create, list: controller.list, detail: controller.detail, cancel: controller.cancel };
}

module.exports = { orderHandlers, MENU_SQL, CLIENT_SQL, ORDER_SELECT };
