"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createHmac } = require("node:crypto");
const session = require("express-session");
const { createApp } = require("./app");
const { orderHandlers, MENU_SQL, CLIENT_SQL, ORDER_SELECT } = require("./orders");
const { CustomerOrderRepository } = require("./src/repositories/CustomerOrderRepository");
const { CustomerOrderService } = require("./src/services/CustomerOrderService");
const { CustomerOrderController } = require("./src/controllers/CustomerOrderController");
const { validateOrder, priceOrder, hash, menuFingerprint } = require("./order-rules");
const { readSessionConfig, SESSION_DURATION } = require("./auth-session");

const now = Date.parse("2030-01-02T12:00:00Z");
const quoteId = "a1234567-1234-4123-a123-123456789abc", key = "b1234567-1234-4123-a123-123456789abc";
const input = { menuId: 1, people: 11, serviceDate: "2035-12-20", deliveryDate: "2035-12-20", deliveryTime: "10:00", street: "Voie fictive", additionalLine: "", postalCode: "33000", city: "Bordeaux", countryCode: "FR", conditionsAccepted: true };
const config = { pricing: "prorata", termsVersion: "TEST-FICTIF" };
const customer = { id: "7", first_name: "Client", last_name: "Fictif", email: "client@example.test", phone: "0600000000", role_code: "utilisateur", is_active: true, deactivated_at: null };
const menu = { id: 1, title: "Menu fictif", minimum_people: 6, base_price_cents: 18000, notice_hours: 72, stock_available: 2, order_conditions: "Conditions fictives", storage_conditions: "Au frais", is_demo: true };
const data = validateOrder(input), calculation = priceOrder(menu, data, config, null, now);
const row = { id: "9007199254740993", menuId: "1", totalCents: "29700", history: [{ status: "en_attente", date: "2030-01-02" }] };
const request = () => ({ session: { userId: "7", loggedAt: now }, params: { id: row.id }, query: { menu: "1" }, body: { ...input } });
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; }, end() { this.ended = true; } });

function fixture(overrides = {}, { failAt = null, mailFails = false } = {}) {
  const calls = [], events = [], mails = [], token = () => { throw new Error("Le service ne doit pas écrire du SQL"); };
  const defaults = {
    isAvailable: true, supportsTransactions: true, findClient: customer, findMenu: menu, findDistance: null,
    findOrder: row, findEditable: { status_code: "en_attente" },
    findItem: { menu_id: 1, minimum_people_snapshot: 6, base_price_cents_snapshot: 18000, order_conditions_snapshot: menu.order_conditions, storage_conditions_snapshot: menu.storage_conditions },
    findAddress: null, saveQuote: undefined, lockCustomer: undefined, findReceipts: [],
    findQuote: { payload: { data, calculation, editOrderId: null, fingerprint: menuFingerprint(menu) }, expires_at: new Date(now + 60000) },
    reserveStock: true, insertOrder: row.id, insertItem: undefined, updateOrder: undefined, updateItem: undefined,
    enqueueConfirmation: { id: "12" }, insertReceipt: undefined, markConfirmationSent: undefined, findAll: [row],
    findForCancel: { status_code: "en_attente" }, restoreStock: undefined, cancel: undefined
  };
  const values = { ...defaults, ...overrides }, repository = {};
  for (const [name, value] of Object.entries(values)) {
    repository[name] = (...args) => { calls.push({ name, args }); if (name === failAt) throw new Error("SQL SECRET"); return value; };
  }
  repository.transaction = async work => {
    events.push("begin");
    try { const result = await work(token); if (failAt === "commit") throw new Error("COMMIT SECRET"); events.push("commit"); return result; }
    catch (error) { events.push("rollback"); throw error; }
  };
  const mailer = { async sendOrderConfirmation(...args) { events.push("send"); mails.push(args); if (mailFails) throw new Error("SMTP SECRET"); } };
  const service = new CustomerOrderService({ repository, config, mailer, now: () => now, uuid: () => quoteId });
  const controller = new CustomerOrderController({ service, now: () => now });
  return { calls, events, mails, token, repository, service, controller };
}

test("commandes client : interfaces historiques et requêtes constantes conservées", async () => {
  const f = fixture(), res = response(), detached = f.controller.checkout, req = request();
  await detached(req, res); assert.equal(req.customer, customer); assert.equal(res.body.customer.email, customer.email);
  assert.equal(res.body.address, null); assert.equal(res.body.menu.basePriceCents, 18000);
  assert.ok(!JSON.stringify(res.body).includes("password"));
  const calls = [], repo = new CustomerOrderRepository({ query: async (...args) => { calls.push(args); return { rows: [] }; } });
  await repo.findClient("7"); await repo.findMenu("1"); await repo.findOrder("7", row.id); await repo.findEditable("7", row.id, true);
  assert.deepEqual(calls, [[CLIENT_SQL, ["7"]], [MENU_SQL, ["1"]], [ORDER_SELECT + " AND o.id=$2", ["7", row.id]], ["SELECT id::text,status_code FROM vg.orders WHERE id=$1 AND user_id=$2 FOR UPDATE", [row.id, "7"]]]);
  const res2 = response(); await orderHandlers({ database: null, config, now: () => now }).checkout(request(), res2); assert.equal(res2.statusCode, 503);
});

test("commandes client : autorisation des six handlers et expiration exacte", async () => {
  for (const method of ["checkout", "quote", "create", "list", "detail", "cancel"]) {
    for (const user of [null, { ...customer, is_active: false }, { ...customer, deactivated_at: new Date() }, { ...customer, role_code: "employe" }, { ...customer, role_code: "administrateur" }]) {
      const f = fixture({ findClient: user }), res = response(); await f.controller[method](request(), res);
      assert.equal(res.statusCode, 401); assert.deepEqual(f.events, []);
    }
    for (const session of [null, { userId: "7", loggedAt: NaN }, { userId: "7", loggedAt: now - SESSION_DURATION }]) {
      const f = fixture(), res = response(); await f.controller[method]({ ...request(), session }, res);
      assert.equal(res.statusCode, 401); assert.equal(f.calls.length, 0);
    }
  }
});

test("commandes client : propriété, statut et menu immuable sur contexte, devis et détail", async () => {
  for (const [overrides, run, status] of [
    [{ findOrder: null }, f => f.service.detail("7", row.id), 404],
    [{ findEditable: null }, f => f.service.checkout(customer, { menu: "1", order: row.id }), 404],
    [{ findEditable: null }, f => f.service.quote(customer, row.id, input), 404],
    [{ findEditable: { status_code: "accepte" } }, f => f.service.quote(customer, row.id, input), 409],
    [{ findItem: { menu_id: 2 } }, f => f.service.checkout(customer, { menu: "1", order: row.id }), 409],
    [{ findItem: { menu_id: 2 } }, f => f.service.quote(customer, row.id, input), 409]
  ]) {
    const f = fixture(overrides); await assert.rejects(run(f), { status }); assert.deepEqual(f.events, []);
  }
  const f = fixture({ findMenu: { ...menu, stock_available: 0, base_price_cents: 99999 } });
  const context = await f.service.checkout(customer, { menu: "1", order: row.id });
  assert.equal(context.menu.stock, 1); assert.equal(context.menu.basePriceCents, 18000);
});

test("commandes client : devis serveur, prix manipulés ignorés et absence de réservation", async () => {
  const f = fixture();
  const quoted = await f.service.quote(customer, undefined, { ...input, totalCents: 1, basePriceCents: 1, discountPercent: 100, distanceKm: 0, customerId: "99" });
  assert.equal(quoted.totalCents, 29700); assert.equal(quoted.quoteId, quoteId);
  assert.equal(quoted.expiresAt, new Date(now + 15 * 60000).toISOString());
  const saved = f.calls.find(c => c.name === "saveQuote");
  assert.equal(saved.args[1], customer.id); assert.deepEqual(saved.args[2].data, data); assert.deepEqual(saved.args[2].calculation, calculation);
  assert.ok(!f.calls.some(c => c.name === "reserveStock")); assert.deepEqual(f.events, []);
  for (const change of [{ people: "11" }, { people: 10001 }, { conditionsAccepted: false }, { street: "<script>" }, { deliveryDate: "2035-02-30" }, { deliveryTime: "25:00" }]) await assert.rejects(f.service.quote(customer, undefined, { ...input, ...change }), { status: 400 });
  await assert.rejects(f.service.quote(customer, undefined, { ...input, city: "Ville fictive", distanceKm: 0 }), { status: 422 });
});

test("tarification partagée : seuil, arrondis, distance nulle sourcée et plafond monétaire", () => {
  assert.equal(priceOrder(menu, { ...data, people: 10 }, config, null, now).discountPercent, 0);
  assert.equal(priceOrder(menu, data, config, null, now).discountPercent, 10);
  const outside = { ...data, city: "Ville fictive", people: 6 };
  const distance = { milliKm: 0, source: "SOURCE FICTIVE DE TEST", expiresAt: new Date(now + 60000) };
  assert.equal(priceOrder(menu, outside, config, distance, now).deliveryCents, 500);
  assert.equal(priceOrder(menu, outside, config, { ...distance, milliKm: 500 }, now).deliveryCents, 530);
  assert.equal(priceOrder({ ...menu, base_price_cents: 2147483647 }, { ...data, people: 6 }, config, null, now).totalCents, 2147483647);
  assert.throws(() => priceOrder({ ...menu, base_price_cents: 2147483647 }, outside, config, distance, now), /limite/);
  assert.throws(() => priceOrder(menu, { ...data, people: 5 }, config, null, now), /au moins/);
  assert.throws(() => priceOrder(menu, data, { ...config, pricing: "disabled" }, null, now), /validation/);
});

test("commandes client : création, ordre des verrous, UUID canoniques et notification après commit", async () => {
  const f = fixture();
  const result = await f.service.create(customer, { quoteId: quoteId.toUpperCase(), idempotencyKey: key.toUpperCase(), totalCents: 1 });
  assert.equal(result.replayed, false); assert.equal(result.order.totalCents, 29700); assert.equal(result.confirmationEmail, "sent");
  assert.deepEqual(f.events, ["begin", "commit", "send"]);
  assert.deepEqual(f.calls.map(c => c.name), ["supportsTransactions", "lockCustomer", "isAvailable", "findClient", "findReceipts", "findQuote", "findMenu", "findDistance", "reserveStock", "insertOrder", "insertItem", "enqueueConfirmation", "insertReceipt", "findOrder", "markConfirmationSent"]);
  assert.deepEqual(f.calls.find(c => c.name === "findReceipts").args, [f.token, "7", key, quoteId]);
  assert.deepEqual(f.calls.find(c => c.name === "findMenu").args, [1, true, f.token]);
  assert.deepEqual(f.calls.find(c => c.name === "insertOrder").args[4], calculation);
  assert.deepEqual(f.mails, [[customer.email, result.order]]); assert.ok(!("notification" in result));
});

test("commandes client : reçus d'idempotence, replay sans stock ni email, erreurs avant écriture", async () => {
  const receipt = { quote_id: quoteId, idempotency_key: key, order_id: row.id };
  const f = fixture({ findReceipts: [receipt] }), result = await f.service.create(customer, { quoteId, idempotencyKey: key });
  assert.equal(result.replayed, true); assert.equal(result.confirmationEmail, "pending"); assert.deepEqual(f.mails, []);
  assert.ok(!f.calls.some(c => ["findQuote", "reserveStock", "insertOrder", "insertReceipt"].includes(c.name)));
  for (const [overrides, status] of [
    [{ findReceipts: [{ ...receipt, quote_id: key }] }, 409], [{ findReceipts: [{ ...receipt, idempotency_key: quoteId }] }, 409],
    [{ findQuote: null }, 404], [{ findQuote: { expires_at: new Date(now) } }, 409], [{ reserveStock: false }, 409],
    [{ findClient: { ...customer, is_active: false } }, 401], [{ findMenu: { ...menu, base_price_cents: 18001 } }, 409]
  ]) {
    const g = fixture(overrides); await assert.rejects(g.service.create(customer, { quoteId, idempotencyKey: key }), { status }); assert.deepEqual(g.events, ["begin", "rollback"]); assert.deepEqual(g.mails, []);
  }
  for (const body of [null, {}, { quoteId: "invalid", idempotencyKey: key }]) await assert.rejects(f.service.create(customer, body), { status: 400 });
  await assert.rejects(fixture({ supportsTransactions: false }).service.create(customer, { quoteId, idempotencyKey: key }), { status: 503 });
});

test("commandes client : modification verrouillée, empreinte périmée et réservation inchangée", async () => {
  const payload = { data, calculation, editOrderId: row.id, editFingerprint: hash({ ...row, menuId: 1, totalCents: 29700 }), fingerprint: menuFingerprint(menu) };
  const f = fixture({ findQuote: { payload, expires_at: new Date(now + 60000) } });
  await f.service.create(customer, { quoteId, idempotencyKey: key });
  assert.deepEqual(f.calls.find(c => c.name === "findEditable").args, [customer.id, row.id, true, f.token]);
  assert.ok(f.calls.findIndex(c => c.name === "findEditable") < f.calls.findIndex(c => c.name === "findMenu"));
  assert.ok(!f.calls.some(c => ["reserveStock", "insertOrder", "insertItem"].includes(c.name)));
  assert.ok(f.calls.some(c => c.name === "updateOrder")); assert.ok(f.calls.some(c => c.name === "updateItem"));
  const g = fixture({ findQuote: { payload: { ...payload, editFingerprint: "perimee" }, expires_at: new Date(now + 60000) } });
  await assert.rejects(g.service.create(customer, { quoteId, idempotencyKey: key }), { status: 409 }); assert.ok(!g.calls.some(c => c.name === "updateOrder"));
});

test("commandes client : annulation propriétaire, replay sans restitution et validations historiques", async () => {
  const f = fixture(), res = response(); await f.controller.cancel({ ...request(), body: { reason: " Motif fictif " } }, res);
  assert.equal(res.statusCode, 204); assert.equal(res.ended, true);
  assert.deepEqual(f.calls.find(c => c.name === "findForCancel").args, [f.token, customer.id, row.id]);
  assert.deepEqual(f.calls.find(c => c.name === "cancel").args, [f.token, customer.id, row.id, "Motif fictif", new Date(now)]);
  const replay = fixture({ findForCancel: { status_code: "annulee" } }); await replay.service.cancel("7", row.id, { reason: "Motif" }); assert.ok(!replay.calls.some(c => c.name === "restoreStock"));
  const absent = fixture({ findForCancel: null }); await assert.rejects(absent.service.cancel("7", row.id, { reason: "Motif" }), { status: 404 });
  const accepted = fixture({ findEditable: { status_code: "accepte" } }); await assert.rejects(accepted.service.cancel("7", row.id, { reason: "Motif" }), { status: 409 });
  for (const reason of ["", "x".repeat(501), "<script>", "x\u0000y"]) await assert.rejects(f.service.cancel("7", row.id, { reason }), { status: 400 });
  for (const offset of [null, "-1", "1.5", "9007199254740992"]) await assert.rejects(f.service.findAll("7", { offset }), { status: 400 });
});

test("commandes client : pannes transactionnelles, notifications conservées et masquage HTTP", async () => {
  for (const failAt of ["lockCustomer", "findClient", "findReceipts", "findQuote", "findMenu", "findDistance", "reserveStock", "insertOrder", "insertItem", "enqueueConfirmation", "insertReceipt", "findOrder", "commit"]) {
    const f = fixture({}, { failAt }); await assert.rejects(f.service.create(customer, { quoteId, idempotencyKey: key }), /SECRET/);
    assert.deepEqual(f.events, ["begin", "rollback"]); assert.deepEqual(f.mails, []);
  }
  for (const failAt of ["restoreStock", "cancel", "commit"]) {
    const f = fixture({}, { failAt }); await assert.rejects(f.service.cancel("7", row.id, { reason: "Motif" }), /SECRET/); assert.deepEqual(f.events, ["begin", "rollback"]);
  }
  for (const options of [{ mailFails: true }, { failAt: "markConfirmationSent" }]) {
    const f = fixture({}, options), result = await f.service.create(customer, { quoteId, idempotencyKey: key });
    assert.equal(result.confirmationEmail, "pending"); assert.deepEqual(f.events, ["begin", "commit", "send"]);
  }
  const f = fixture({}, { failAt: "findClient" }), res = response(); await f.controller.list(request(), res);
  assert.equal(res.statusCode, 503); assert.deepEqual(res.body, { error: "Commandes indisponibles. Réessayez plus tard." });
});

test("HTTP commandes client : ordre de routage, variantes, CSRF avant parsing et limites JSON", async () => {
  const secret = "secret-fictif-customer-orders-architecture-123456";
  class TestStore extends session.Store { get(_sid, cb) { cb(null, { cookie: { expires: new Date(now + SESSION_DURATION), maxAge: SESSION_DURATION }, userId: "7", loggedAt: now }); } }
  let queries = 0;
  const database = { async query(sql) { queries++; if (sql === CLIENT_SQL) return { rows: [customer] }; if (sql === MENU_SQL) return { rows: [menu] }; return { rows: [] }; } };
  const server = createApp({ database, now: () => now, orderConfig: config, sessionConfig: readSessionConfig({ SESSION_SECRET: secret }), sessionStore: new TestStore() }).listen(0, "127.0.0.1");
  await once(server, "listening"); const base = `http://127.0.0.1:${server.address().port}`;
  const signature = createHmac("sha256", secret).update("session-fictive").digest("base64").replace(/=+$/, "");
  const headers = { Cookie: `vg.sid=${encodeURIComponent(`s:session-fictive.${signature}`)}`, "Content-Type": "application/json", "X-Requested-With": "ViteGourmand" };
  try {
    for (const [url, method, expected] of [["/api/orders", "GET", 200], ["/api/orders/", "HEAD", 200], ["/api/orders/checkout?menu=1", "GET", 200], ["/api/orders/extra", "GET", 404], ["/api/orders//", "GET", 404], ["/api/orders", "OPTIONS", 404], ["/api/orders", "DELETE", 404], ["/api/orders/1/cancel", "GET", 404]]) {
      const res = await fetch(base + url, { method, headers }); assert.equal(res.status, expected, `${method} ${url}`); assert.equal(res.headers.get("cache-control"), "no-store");
    }
    for (const [url, max] of [["/api/orders/quote", 9000], ["/api/orders/1/quote", 9000], ["/api/orders", 3000], ["/api/orders/1/cancel", 3000]]) {
      for (const extra of [{ "X-Requested-With": "" }, { Origin: "https://autre.example.test" }, { "Sec-Fetch-Site": "cross-site" }]) {
        const before = queries, res = await fetch(base + url, { method: "POST", headers: { ...headers, ...extra }, body: "{" }); assert.equal(res.status, 403); assert.equal(queries, before);
      }
      for (const [body, expected] of [["{", 400], [JSON.stringify({ text: "a".repeat(max) }), 413]]) {
        const before = queries, res = await fetch(base + url, { method: "POST", headers, body }); assert.equal(res.status, expected); assert.equal(queries, before);
      }
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});
