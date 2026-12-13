"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const argon2 = require("argon2");
const { PGlite } = require("@electric-sql/pglite");
const { adminHandlers, validateEmployee } = require("./admin");
const { createApp } = require("./app");
const { readSessionConfig, SESSION_DURATION } = require("./auth-session");
const { AdminEmployeeService, validateEmployee: serviceValidator } = require("./src/services/AdminEmployeeService");
const { AdminEmployeeRepository } = require("./src/repositories/AdminEmployeeRepository");
const { AdminEmployeeController } = require("./src/controllers/AdminEmployeeController");

const now = 1800000000000;
const password = "ExempleFictif42!";
const input = { firstName: "Compte", lastName: "Fictif", email: "employe@example.test", phone: "0600000000", password, passwordConfirmation: password, isDemo: true };
const admin = { id: "7", role_code: "administrateur", is_active: true, deactivated_at: null };
const employee = { id: "9007199254740993", firstName: "Compte", lastName: "Fictif", email: input.email, phone: input.phone, isActive: true, isDemo: true, createdAt: "2026-01-01", deactivatedAt: null };
const request = () => ({ session: { userId: "7", loggedAt: now }, params: { id: employee.id }, query: {}, body: { ...input } });
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; } });

function fixture({ initialUser = admin, lockedUser = admin, target = { role_code: "employe", is_active: true }, duplicate = false, failAt = null, mailFails = false, disabledMail = false } = {}) {
  const calls = [], events = [], hashes = [], mails = [];
  const database = {
    async query(sql, values) {
      calls.push({ scope: "outside", sql, values });
      if (failAt === "outside" || (failAt === "mark" && sql.startsWith("UPDATE"))) throw new Error("SQL SECRET");
      if (sql.startsWith("SELECT") && sql.includes("WHERE id=$1")) return { rows: initialUser ? [initialUser] : [] };
      if (sql.startsWith("SELECT")) return { rows: [employee] };
      events.push("mark"); return { rows: [] };
    },
    async transaction(work) {
      let step = 0; events.push("begin");
      try {
        const result = await work({ query: async (sql, values) => {
          calls.push({ scope: "transaction", sql, values });
          if (step++ === failAt) throw new Error("SQL SECRET");
          if (sql.includes("SELECT id::text,role_code")) return { rows: lockedUser ? [lockedUser] : [] };
          if (sql.startsWith("SELECT role_code")) return { rows: target ? [target] : [] };
          if (sql.startsWith("INSERT INTO vg.users")) return { rows: duplicate ? [] : [employee] };
          if (sql.startsWith("INSERT INTO vg.email_outbox")) return { rows: [{ id: "12" }] };
          return { rows: [] };
        } });
        events.push("commit"); return result;
      } catch (error) { events.push("rollback"); throw error; }
    }
  };
  const mailer = disabledMail ? null : { async sendEmployeeCreated(...args) { events.push("send"); mails.push(args); if (mailFails) throw new Error("SMTP SECRET"); } };
  const passwordHasher = { async hash(...args) { hashes.push(args); return "$argon2id$hachage-fictif"; } };
  const repository = new AdminEmployeeRepository(database);
  const service = new AdminEmployeeService({ repository, mailer, passwordHasher });
  const transaction = work => database.transaction(tx => work((...args) => tx.query(...args)));
  return { database, events, calls, hashes, mails, mailer, repository, service, transaction, handlers: adminHandlers({ database, mailer, now: () => now }) };
}

test("employés : validateur historique, normalisation et interdiction des champs de rôle", () => {
  assert.equal(validateEmployee, serviceValidator);
  const data = validateEmployee({ ...input, email: " EMPLOYE@EXAMPLE.TEST ", firstName: " Compte " });
  assert.equal(data.email, input.email); assert.equal(data.firstName, "Compte");
  assert.ok(!("password" in data)); assert.ok(!("passwordConfirmation" in data));
  for (const body of [null, [], "x", ...[{ role: "administrateur" }, { role_code: "administrateur" }, { isActive: true }, { password: "faible" }, { password: "A1!" + "a".repeat(126) }, { passwordConfirmation: "autre" }, { email: "a@" }, { email: "a\n@example.test" }, { phone: "bonjour" }, { firstName: "<script>" }, { isDemo: "true" }].map(change => ({ ...input, ...change }))]) {
    assert.throws(() => validateEmployee(body));
  }
});

test("employés : liste paginée sans secrets et controller détaché avec service injecté", async () => {
  const f = fixture(), res = response();
  await f.handlers.employees({ ...request(), query: { offset: "50" } }, res);
  assert.deepEqual(res.body, [employee]); assert.deepEqual(f.calls[1].values, [50]);
  assert.match(f.calls[1].sql, /WHERE role_code='employe' ORDER BY id DESC LIMIT 50 OFFSET \$1$/);
  assert.ok(!f.calls[1].sql.includes("password")); assert.deepEqual(f.events, []);
  for (const offset of ["-1", "1.5", "NaN", []]) await assert.rejects(f.service.findAll({ offset }));
  const controller = new AdminEmployeeController({ service: { findAll: async () => [] }, protect: fn => fn });
  const detached = controller.list, empty = response();
  await detached({ query: {} }, empty); assert.deepEqual(empty.body, []);
});

test("employés : session, rôles et comptes inactifs protègent les trois handlers", async () => {
  for (const method of ["employees", "createEmployee", "deactivateEmployee"]) {
    for (const [initialUser, expected] of [[null, 401], [{ ...admin, is_active: false }, 401], [{ ...admin, deactivated_at: new Date() }, 401], [{ ...admin, role_code: "employe" }, 403], [{ ...admin, role_code: "utilisateur" }, 403]]) {
      const f = fixture({ initialUser }), res = response();
      await f.handlers[method](request(), res); assert.equal(res.statusCode, expected);
      assert.equal(f.calls.length, 1); assert.deepEqual(f.events, []);
    }
    for (const session of [null, { userId: "0", loggedAt: now }, { userId: "7", loggedAt: now - SESSION_DURATION }]) {
      const f = fixture(), res = response(); await f.handlers[method]({ ...request(), session }, res);
      assert.equal(res.statusCode, 401); assert.equal(f.calls.length, 0);
    }
    const res = response(); await adminHandlers({ database: null, now: () => now })[method](request(), res); assert.equal(res.statusCode, 503);
  }
});

test("employés : création, paramètres Argon2id, rôle SQL imposé et notification après commit", async () => {
  const f = fixture();
  const result = await f.service.create("7", input, f.transaction);
  assert.deepEqual(f.hashes, [[password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 }]]);
  assert.deepEqual(result, { employee, notification: "sent" });
  assert.deepEqual(f.events, ["begin", "commit", "send", "mark"]); assert.deepEqual(f.mails, [[employee.email]]);
  assert.match(f.calls[0].sql, /VALUES\('employe',/); assert.match(f.calls[0].sql, /ON CONFLICT \(lower\(email\)\) DO NOTHING/);
  assert.deepEqual(f.calls[0].values, [input.firstName, input.lastName, input.email, input.phone, "$argon2id$hachage-fictif", true, "7"]);
  assert.deepEqual(f.calls[1].values, [employee.id, employee.email]); assert.deepEqual(f.calls[2].values, ["12"]);
  assert.ok(!JSON.stringify(result).includes(password)); assert.ok(!JSON.stringify(result).includes("$argon2id$"));
});

test("employés : validation avant hachage, doublon 409 et absence de notification après rollback", async () => {
  const invalid = fixture(); await assert.rejects(invalid.service.create("7", { ...input, role: "administrateur" }, invalid.transaction), { status: 400 });
  assert.deepEqual(invalid.hashes, []); assert.deepEqual(invalid.events, []);
  const f = fixture({ duplicate: true }); await assert.rejects(f.service.create("7", input, f.transaction), { status: 409 });
  assert.equal(f.calls.length, 1); assert.deepEqual(f.events, ["begin", "rollback"]); assert.deepEqual(f.mails, []);
  assert.equal(f.service.hashing, 0);
});

test("employés : notification désactivée, panne SMTP et panne du marquage conservent le compte", async () => {
  for (const [options, expected, events] of [[{ disabledMail: true }, "disabled", ["begin", "commit"]], [{ mailFails: true }, "pending", ["begin", "commit", "send"]], [{ failAt: "mark" }, "pending", ["begin", "commit", "send"]]]) {
    const f = fixture(options), result = await f.service.create("7", input, f.transaction);
    assert.equal(result.notification, expected); assert.equal(result.employee, employee);
    assert.deepEqual(f.events, events); assert.equal(f.service.hashing, 0);
  }
});

test("employés : limite de deux créations et libération du compteur avant SMTP", async () => {
  const f = fixture(); let releaseHash, entered = 0;
  const gate = new Promise(resolve => { releaseHash = resolve; });
  f.service.passwordHasher = { async hash() { entered++; await gate; return "$argon2id$fictif"; } };
  const first = f.service.create("7", input, f.transaction), second = f.service.create("7", input, f.transaction);
  assert.equal(entered, 2);
  await assert.rejects(f.service.create("7", input, f.transaction), { status: 429 });
  releaseHash(); await Promise.all([first, second]); assert.equal(f.service.hashing, 0);
  let releaseMail, notified;
  const mailGate = new Promise(resolve => { releaseMail = resolve; });
  const sending = new Promise(resolve => { notified = resolve; });
  f.service.mailer = { async sendEmployeeCreated() { notified(); await mailGate; } };
  const third = f.service.create("7", input, f.transaction); await sending;
  assert.equal(f.service.hashing, 0); releaseMail(); await third;
});

test("employés : pannes de hachage ou de transaction libèrent le compteur et empêchent SMTP", async () => {
  const f = fixture(); let failHash = true;
  f.service.passwordHasher = { async hash() { if (failHash) throw new Error("HASH SECRET"); return "$argon2id$fictif"; } };
  await assert.rejects(f.service.create("7", input, f.transaction), /HASH SECRET/);
  assert.equal(f.service.hashing, 0); assert.deepEqual(f.events, []);
  failHash = false;
  await assert.rejects(f.service.create("7", input, async () => { throw new Error("COMMIT SECRET"); }), /COMMIT SECRET/);
  assert.equal(f.service.hashing, 0); assert.deepEqual(f.mails, []);
  assert.equal((await f.service.create("7", input, f.transaction)).notification, "sent");
});

test("employés : désactivation, idempotence et protection des autres rôles", async () => {
  for (const [target, expected, replayed] of [[null, 404], [{ role_code: "administrateur", is_active: true }, 404], [{ role_code: "utilisateur", is_active: true }, 404], [{ role_code: "employe", is_active: false }, 200, true], [{ role_code: "employe", is_active: true }, 200, false]]) {
    const f = fixture({ target }), res = response(); await f.handlers.deactivateEmployee({ ...request(), body: {} }, res);
    assert.equal(res.statusCode, expected); assert.match(f.calls[1].sql, /FOR SHARE$/); assert.match(f.calls[2].sql, /FOR UPDATE$/);
    assert.deepEqual(f.events, ["begin", expected === 200 ? "commit" : "rollback"]);
    if (expected === 200) assert.deepEqual(res.body, { replayed });
    assert.equal(f.calls.length, replayed === false ? 4 : 3);
    if (replayed === false) { assert.deepEqual(f.calls[3].values, [employee.id]); assert.match(f.calls[3].sql, /AND role_code='employe'$/); assert.ok(!f.calls[3].sql.includes("password")); }
  }
  for (const [params, body, expected] of [[{ id: "0" }, {}, 404], [{ id: employee.id }, { role: "administrateur" }, 400]]) {
    const f = fixture(), res = response(); await f.handlers.deactivateEmployee({ ...request(), params, body }, res);
    assert.equal(res.statusCode, expected); assert.deepEqual(f.events, []);
  }
});

test("employés : révocation des droits entre contrôle initial et transaction", async () => {
  for (const method of ["createEmployee", "deactivateEmployee"]) {
    for (const [lockedUser, expected] of [[null, 401], [{ ...admin, is_active: false }, 401], [{ ...admin, role_code: "employe" }, 403]]) {
      const f = fixture({ lockedUser }), res = response();
      await f.handlers[method]({ ...request(), body: method === "createEmployee" ? input : {} }, res);
      assert.equal(res.statusCode, expected); assert.equal(f.calls.length, 2);
      assert.match(f.calls[1].sql, /FOR SHARE$/); assert.deepEqual(f.events, ["begin", "rollback"]); assert.deepEqual(f.mails, []);
    }
  }
});

test("employés : erreurs SQL masquées à chaque étape et rollback", async () => {
  for (const method of ["createEmployee", "deactivateEmployee"]) {
    for (const failAt of ["outside", 0, 1, 2]) {
      const f = fixture({ failAt }), res = response();
      await f.handlers[method]({ ...request(), body: method === "createEmployee" ? input : {} }, res);
      assert.equal(res.statusCode, 503); assert.deepEqual(res.body, { error: "Administration indisponible. Réessayez plus tard." });
      assert.deepEqual(f.events, failAt === "outside" ? [] : ["begin", "rollback"]); assert.deepEqual(f.mails, []);
    }
  }
  const f = fixture({ failAt: "outside" }), res = response(); await f.handlers.employees(request(), res); assert.equal(res.statusCode, 503);
});

test("SQL et HTTP isolés : Argon2id réel, doublon concurrent, rollbacks et sessions désactivées", async () => {
  const db = new PGlite(); let server, failAfter = null; const sent = [];
  try {
    await db.exec("CREATE ROLE vg_owner; CREATE ROLE vg_app LOGIN; ALTER DATABASE postgres OWNER TO vg_owner;");
    for (const file of ["001_schema.sql", "002_demo_data.sql", "003_app_privileges.sql", "004_registration_privileges.sql", "007_login_privileges.sql", "009_order_checkout.sql", "010_employee_privileges.sql", "011_admin_privileges.sql"]) await db.exec(fs.readFileSync(path.join(__dirname, "../database", file), "utf8"));
    const adminHash = await argon2.hash(password);
    const adminId = (await db.query("INSERT INTO vg.users(role_code,first_name,last_name,email,phone,password_hash,is_active,is_demo) VALUES('administrateur','Test','Fictif','admin-employees@example.test','0600000000',$1,true,true) RETURNING id::text", [adminHash])).rows[0].id;
    await db.exec("SET ROLE vg_app");
    const database = { query: (...args) => db.query(...args), transaction: work => db.transaction(tx => work({ query: async (sql, values) => {
      const result = await tx.query(sql, values);
      if (failAfter && sql.startsWith(failAfter)) throw new Error("Panne après écriture fictive");
      return result;
    } })) };
    const inspect = async (sql, values = []) => { await db.exec("RESET ROLE"); try { return await db.query(sql, values); } finally { await db.exec("SET ROLE vg_app"); } };
    server = createApp({ database, mailer: { async sendEmployeeCreated(...args) { sent.push(args); } }, sessionConfig: readSessionConfig({ SESSION_SECRET: "secret-fictif-employees-tests-123456789" }) }).listen(0, "127.0.0.1");
    await once(server, "listening"); const base = `http://127.0.0.1:${server.address().port}`;
    const call = (url, method = "GET", body, cookie = "", extra = {}) => fetch(base + url, { method, headers: { "Content-Type": "application/json", "X-Requested-With": "ViteGourmand", ...(cookie ? { Cookie: cookie } : {}), ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const login = async email => { const res = await call("/api/auth/login", "POST", { email, password }); assert.equal(res.status, 200); return res.headers.get("set-cookie").split(";")[0]; };
    const adminCookie = await login("admin-employees@example.test");
    const pair = await Promise.all([call("/api/admin/employees", "POST", input, adminCookie), call("/api/admin/employees", "POST", { ...input, email: input.email.toUpperCase() }, adminCookie)]);
    assert.deepEqual(pair.map(r => r.status).sort(), [201, 409]);
    const result = await pair.find(r => r.status === 201).json();
    assert.equal(result.notification, "sent"); assert.ok(!JSON.stringify(result).includes(password));
    const saved = (await inspect("SELECT * FROM vg.users WHERE id=$1", [result.employee.id])).rows[0];
    assert.equal(saved.role_code, "employe"); assert.equal(String(saved.created_by_user_id), adminId);
    assert.match(saved.password_hash, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/); assert.ok(await argon2.verify(saved.password_hash, password));
    assert.deepEqual(sent, [[input.email]]);
    assert.equal((await inspect("SELECT count(*)::int AS n FROM vg.email_outbox WHERE user_id=$1", [saved.id])).rows[0].n, 1);
    for (const prefix of ["INSERT INTO vg.users", "INSERT INTO vg.email_outbox"]) {
      failAfter = prefix; const email = prefix.includes("outbox") ? "outbox-rollback@example.test" : "user-rollback@example.test";
      assert.equal((await call("/api/admin/employees", "POST", { ...input, email }, adminCookie)).status, 503);
      assert.equal((await inspect("SELECT count(*)::int AS n FROM vg.users WHERE email=$1", [email])).rows[0].n, 0);
    }
    failAfter = null; assert.equal(sent.length, 1);
    const employeeCookie = await login(input.email);
    assert.equal((await call("/api/employee/orders", "GET", undefined, employeeCookie)).status, 200);
    failAfter = "UPDATE vg.users";
    assert.equal((await call(`/api/admin/employees/${saved.id}/deactivate`, "POST", {}, adminCookie)).status, 503);
    assert.equal((await call("/api/employee/orders", "GET", undefined, employeeCookie)).status, 200);
    failAfter = null;
    const deactivated = await call(`/api/admin/employees/${saved.id}/deactivate`, "POST", {}, adminCookie);
    assert.deepEqual(await deactivated.json(), { replayed: false });
    const after = (await inspect("SELECT password_hash,deactivated_at FROM vg.users WHERE id=$1", [saved.id])).rows[0];
    assert.equal(after.password_hash, saved.password_hash); assert.ok(after.deactivated_at);
    assert.equal((await inspect("SELECT password_hash FROM vg.users WHERE id=$1", [adminId])).rows[0].password_hash, adminHash);
    const replay = await call(`/api/admin/employees/${saved.id}/deactivate`, "POST", {}, adminCookie); assert.deepEqual(await replay.json(), { replayed: true });
    assert.deepEqual((await inspect("SELECT deactivated_at FROM vg.users WHERE id=$1", [saved.id])).rows[0].deactivated_at, after.deactivated_at);
    assert.equal((await call("/api/employee/orders", "GET", undefined, employeeCookie)).status, 401);
    const me = await call("/api/auth/me", "GET", undefined, employeeCookie); assert.equal(me.status, 401); assert.match(me.headers.get("set-cookie"), /Expires=Thu, 01 Jan 1970/);
    assert.equal((await call("/api/auth/login", "POST", { email: input.email, password })).status, 401);
    for (const url of ["/api/admin/employees", `/api/admin/employees/${saved.id}/deactivate`]) {
      for (const extra of [{ "X-Requested-With": "" }, { Origin: "https://autre.example.test" }, { "Sec-Fetch-Site": "cross-site" }]) assert.equal((await call(url, "POST", url.endsWith("deactivate") ? {} : input, adminCookie, extra)).status, 403);
    }
    for (const [url, method, expected] of [["/api/admin/employees", "HEAD", 200], ["/api/admin/employees/", "GET", 200], ["/api/admin/employees//", "GET", 404], ["/api/admin/employees", "OPTIONS", 404], ["/api/admin/employees", "DELETE", 404], [`/api/admin/employees/${saved.id}/deactivate`, "GET", 404]]) {
      const res = await call(url, method, undefined, adminCookie); assert.equal(res.status, expected); assert.equal(res.headers.get("cache-control"), "no-store");
    }
    for (const [url, limit] of [["/api/admin/employees", 5000], [`/api/admin/employees/${saved.id}/deactivate`, 2000]]) {
      assert.equal((await call(url, "POST", { text: "a".repeat(limit) }, adminCookie)).status, 413);
      const malformed = await fetch(base + url, { method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json", "X-Requested-With": "ViteGourmand" }, body: "{" }); assert.equal(malformed.status, 400);
    }
  } finally { if (server) await new Promise(resolve => server.close(resolve)); await db.close(); }
});
