"use strict";

const { randomUUID } = require("node:crypto");
const { fail, addressKey, validateOrder, priceOrder, menuFingerprint, hash } = require("../../order-rules.js");
const { validId } = require("../validation/admin-input");
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const dto = (row) => ({ ...row, menuId: Number(row.menuId), totalCents: Number(row.totalCents) });
const editingMenu = (menu, item) => item ? { ...menu, minimum_people: item.minimum_people_snapshot, base_price_cents: item.base_price_cents_snapshot,
  order_conditions: item.order_conditions_snapshot, storage_conditions: item.storage_conditions_snapshot, stock_available: 1 } : menu;

class CustomerOrderService {
  constructor({ repository, config, mailer = null, now = Date.now, uuid = randomUUID }) {
    this.repository = repository;
    this.config = config;
    this.mailer = mailer;
    this.now = now;
    this.uuid = uuid;
  }
  async authorize(id, query) {
    if (!this.repository.isAvailable()) fail("Commandes indisponibles.", 503);
    const user = await this.repository.findClient(id, query);
    if (!user || !user.is_active || user.role_code !== "utilisateur" || user.deactivated_at !== null) fail("Authentification requise.", 401);
    return user;
  }
  async menuFor(id, lock = false, query) {
    const menu = await this.repository.findMenu(id, lock, query);
    if (!menu) fail("Menu introuvable.", 404);
    return menu;
  }
  async verifiedDistance(data, query) {
    const row = await this.repository.findDistance(addressKey(data), query);
    return row ? { milliKm: Math.round(Number(row.distance_km) * 1000), source: row.source_reference, expiresAt: row.expires_at } : null;
  }
  async orderFor(userId, id, query) {
    const row = await this.repository.findOrder(userId, id, query);
    if (!row) fail("Commande introuvable.", 404);
    return dto(row);
  }
  async editable(userId, id, lock = false, query) {
    if (!validId(String(id))) fail("Commande introuvable.", 404);
    const order = await this.repository.findEditable(userId, id, lock, query);
    if (!order) fail("Commande introuvable.", 404);
    if (order.status_code !== "en_attente") fail("Cette commande ne peut plus \u00eatre modifi\u00e9e ou annul\u00e9e.", 409);
    return this.repository.findItem(id, query);
  }
  async checkout(customer, params) {
    if (typeof params.menu !== "string" || !/^[1-9]\d*$/.test(params.menu) || !Number.isSafeInteger(Number(params.menu))) fail("Menu invalide.");
    const menu = await this.menuFor(params.menu);
    const item = params.order ? await this.editable(customer.id, params.order) : null;
    if (item && Number(item.menu_id) !== Number(menu.id)) fail("Le menu d’une commande ne peut pas être changé.", 409);
    const selected = editingMenu(menu, item);
    const address = await this.repository.findAddress(customer.id);
    const user = customer;
    return { customer: { firstName: user.first_name, lastName: user.last_name, email: user.email, phone: user.phone }, address,
      menu: { id: Number(menu.id), title: menu.title, minimumPeople: selected.minimum_people, basePriceCents: selected.base_price_cents, stock: selected.stock_available,
        orderConditions: selected.order_conditions, storageConditions: selected.storage_conditions, noticeHours: menu.notice_hours },
      editing: item ? await this.orderFor(user.id, params.order) : null,
      pricing: this.config.pricing, termsVersion: this.config.termsVersion };
  }
  async quote(customer, id, body) {
    const data = validateOrder(body);
    const menu = await this.menuFor(data.menuId);
    const editOrderId = id || null;
    const item = editOrderId ? await this.editable(customer.id, editOrderId) : null;
    if (item && Number(item.menu_id) !== data.menuId) fail("Le menu d’une commande ne peut pas être changé.", 409);
    const selected = editingMenu(menu, item);
    const distance = await this.verifiedDistance(data);
    const calculation = priceOrder(selected, data, this.config, distance, this.now());
    const quoteId = this.uuid();
    const expiresAt = new Date(this.now() + 15 * 60000).toISOString();
    const payload = { data, calculation, editOrderId, editFingerprint: editOrderId ? hash(await this.orderFor(customer.id, editOrderId)) : null, fingerprint: menuFingerprint(selected) };
    await this.repository.saveQuote(quoteId, customer.id, payload, expiresAt);
    return { quoteId, expiresAt, ...calculation };
  }
  async create(user, body) {
    const { quoteId: rawQuoteId, idempotencyKey: rawKey } = body || {};
    if (typeof rawQuoteId !== "string" || typeof rawKey !== "string" || !UUID.test(rawQuoteId) || !UUID.test(rawKey)) fail("Confirmation invalide.");
    // PostgreSQL normalise les UUID ; comparer leurs formes canoniques aussi en JS.
    const quoteId = rawQuoteId.toLowerCase();
    const idempotencyKey = rawKey.toLowerCase();
    if (!this.repository.supportsTransactions()) fail("Transactions indisponibles.", 503);
    const result = await this.repository.transaction(async q => {
      // Toutes les confirmations d'un même client sont sérialisées entre processus.
      await this.repository.lockCustomer(q, user.id);
      const customer = await this.authorize(user.id, q);
      const existing = await this.repository.findReceipts(q, customer.id, idempotencyKey, quoteId);
      if (existing.length) {
        if (existing.some((row) => row.quote_id !== quoteId)) fail("Cette clé a déjà été utilisée pour une autre confirmation.", 409);
        if (existing.some((row) => row.idempotency_key !== idempotencyKey)) fail("Ce devis a déjà été confirmé avec une autre clé d’idempotence.", 409);
        return { order: await this.orderFor(customer.id, existing[0].order_id, q), replayed: true };
      }
      const quote = await this.repository.findQuote(q, quoteId, customer.id);
      if (!quote) fail("Devis introuvable.", 404);
      if (new Date(quote.expires_at).getTime() <= this.now()) fail("Le devis a expiré. Recalculez le prix.", 409);
      const { data, calculation, fingerprint, editOrderId, editFingerprint } = quote.payload;
      const item = editOrderId ? await this.editable(customer.id, editOrderId, true, q) : null;
      if (item && hash(await this.orderFor(customer.id, editOrderId, q)) !== editFingerprint) fail("La commande a changé. Rechargez-la avant de la modifier.", 409);
      if (item && Number(item.menu_id) !== data.menuId) fail("Le menu d’une commande ne peut pas être changé.", 409);
      const menu = await this.menuFor(data.menuId, true, q);
      const selected = editingMenu(menu, item);
      const fresh = priceOrder(selected, data, this.config, await this.verifiedDistance(data, q), this.now());
      if (menuFingerprint(selected) !== fingerprint || hash(fresh) !== hash(calculation)) fail("Le prix ou les conditions ont changé. Recalculez le devis.", 409);
      if (!item) {
        if (!await this.repository.reserveStock(q, data.menuId)) fail("Ce menu est \u00e9puis\u00e9.", 409);
      }
      const reference = "VG-" + this.uuid();
      let orderId;
      if (item) {
        await this.repository.updateOrder(q, data, fresh, customer.id, new Date(this.now()), editOrderId);
        await this.repository.updateItem(q, editOrderId, data, fresh);
        orderId = editOrderId;
      } else {
        orderId = await this.repository.insertOrder(q, reference, customer, data, fresh, new Date(this.now()), menu.is_demo);
        await this.repository.insertItem(q, orderId, data, fresh);
      }
      const notification = await this.repository.enqueueConfirmation(q, customer, orderId);
      await this.repository.insertReceipt(q, customer.id, idempotencyKey, quoteId, orderId);
      return { order: await this.orderFor(customer.id, orderId, q), replayed: false, notification: { id: notification.id, recipient: customer.email } };
    });
    const { notification, ...publicResult } = result;
    let confirmationEmail = "pending";
    // SMTP éventuel APRES COMMIT. En local EMAIL_MODE=disabled => mailer=null.
    if (notification && this.mailer?.sendOrderConfirmation) {
      try {
        await this.mailer.sendOrderConfirmation(notification.recipient, result.order);
        await this.repository.markConfirmationSent(notification.id);
        confirmationEmail = "sent";
      } catch { /* L'événement reste en attente ; aucune donnée personnelle journalisée. */ }
    }
    return { ...publicResult, confirmationEmail };
  }
  async findAll(userId, query) {
    const offset = query.offset === undefined ? "0" : query.offset;
    if (typeof offset !== "string" || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset))) fail("Page invalide.");
    return (await this.repository.findAll(userId, Number(offset))).map(dto);
  }
  async detail(userId, id) {
    if (!validId(id)) fail("Commande introuvable.", 404);
    return this.orderFor(userId, id);
  }
  async cancel(userId, id, body) {
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (!reason || reason.length > 500 || /[\p{Cc}<>]/u.test(reason)) fail("Indiquez un motif d’annulation (500 caractères maximum).");
    if (!validId(id)) fail("Commande introuvable.", 404);
    await this.repository.transaction(async q => {
      await this.repository.lockCustomer(q, userId);
      await this.authorize(userId, q);
      const order = await this.repository.findForCancel(q, userId, id);
      if (!order) fail("Commande introuvable.", 404);
      if (order.status_code === "annulee") return;
      const item = await this.editable(userId, id, false, q);
      // Toujours la même réservation par commande, quel que soit le nombre de portions.
      await this.repository.restoreStock(q, item.menu_id);
      await this.repository.cancel(q, userId, id, reason, new Date(this.now()));
    });
  }
}

module.exports = { CustomerOrderService };
