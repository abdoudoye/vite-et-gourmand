"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const argon2 = require("argon2");
const { PGlite } = require("@electric-sql/pglite");
const { RegistrationRepository, REGISTER_SQL } = require("./src/repositories/RegistrationRepository.js");
const { RegistrationService, RegistrationError, validateRegistration } = require("./src/services/RegistrationService.js");
const { RegistrationController } = require("./src/controllers/RegistrationController.js");
const { registrationHandler } = require("./registration.js");
const { createApp } = require("./app.js");

const valid = { firstName: "Client", lastName: "Fictif", email: "client.architecture@example.test",
  phone: "0600000000", street: "1 voie fictive", additionalLine: "", postalCode: "33000", city: "Bordeaux",
  countryCode: "FR", password: "ExempleFictif42!", passwordConfirmation: "ExempleFictif42!" };
const inertHash = "$argon2id$HASH_FICTIF_POUR_TEST";
function response() {
  return { statusCode: 200, headers: {},
    status(code) { this.statusCode = code; return this; },
    set(key, value) { this.headers[key] = value; return this; },
    json(body) { this.body = body; return this; }
  };
}
const request = (body = valid, ip = "127.0.0.1", isJson = true) => ({ body, ip, is: () => isJson });
function dependencies(overrides = {}) {
  return {
    repository: { isAvailable: () => true, create: async () => ({ id: "1", recipient: valid.email }), markWelcomeSent: async () => {} },
    passwordHasher: { hash: async () => inertHash }, ...overrides
  };
}

test("inscription : exports historiques et validateur unique conservés", () => {
  const legacy = require("./registration.js");
  assert.deepEqual(Object.keys(legacy).sort(), ["REGISTER_SQL", "registrationHandler", "validateRegistration"]);
  assert.equal(legacy.REGISTER_SQL, REGISTER_SQL);
  assert.equal(legacy.validateRegistration, validateRegistration);
  for (const password of ["Abcdefg1!x", "A".repeat(125) + "a1!"]) {
    assert.equal(validateRegistration({ ...valid, password, passwordConfirmation: password }).errors.password, undefined);
  }
  for (const password of ["Abcdef1!x", "A".repeat(126) + "a1!", "abcdefgh1!", "ABCDEFGH1!", "Abcdefghi!", "Abcdefghi1", "Abcdefg1!\n"]) {
    assert.ok(validateRegistration({ ...valid, password, passwordConfirmation: password }).errors.password);
  }
});

test("repository : création atomique en une requête paramétrée, rôle fixé et aucun mot de passe brut", async () => {
  const calls = [];
  const notification = { id: "1", recipient: valid.email };
  const repository = new RegistrationRepository({ query: async (...args) => { calls.push(args); return { rows: [notification] }; } });
  const { data } = validateRegistration({ ...valid, lastName: "Robert'); DROP TABLE vg.users; --", role_code: "administrateur" });
  assert.equal(await repository.create(data, inertHash), notification);
  assert.deepEqual(calls, [[REGISTER_SQL, [data.firstName, data.lastName, data.email, data.phone, inertHash,
    data.street, null, data.postalCode, data.city, data.countryCode]]]);
  assert.match(REGISTER_SQL, /VALUES \('utilisateur', \$1/);
  assert.ok(!REGISTER_SQL.includes(data.lastName));
  assert.ok(!calls[0][1].includes(valid.password));
  await repository.markWelcomeSent("1");
  assert.deepEqual(calls[1], ["UPDATE vg.email_outbox SET status='envoye', sent_at=now(), attempts=attempts+1 WHERE id=$1", ["1"]]);
});

test("service : validation avant hachage/SQL et base absente avant hachage", async () => {
  const forbidden = async () => assert.fail("Aucun hachage ni SQL attendu");
  const service = new RegistrationService(dependencies({
    passwordHasher: { hash: forbidden }, repository: { isAvailable: () => true, create: forbidden }
  }));
  await assert.rejects(service.register({ ...valid, password: "faible" }), error => error instanceof RegistrationError && error.status === 400 && Boolean(error.errors.password));
  const absent = new RegistrationService(dependencies({ repository: new RegistrationRepository(null), passwordHasher: { hash: forbidden } }));
  await assert.rejects(absent.register(valid), error => error.status === 503);
});

test("service : paramètres Argon2id exacts, normalisation et absence de données sensibles dans le résultat", async () => {
  let created;
  const service = new RegistrationService(dependencies({
    passwordHasher: { async hash(password, options) {
      assert.equal(password, valid.password);
      assert.deepEqual(options, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
      return inertHash;
    } },
    repository: { isAvailable: () => true, async create(data, hash) { created = data; assert.equal(hash, inertHash); return { id: "1", recipient: data.email }; } }
  }));
  assert.deepEqual(await service.register({ ...valid, email: " CLIENT.ARCHITECTURE@EXAMPLE.TEST ", countryCode: "fr", role_code: "administrateur" }), { welcomeEmail: "disabled" });
  assert.equal(created.email, valid.email);
  assert.equal(created.countryCode, "FR");
  for (const key of ["password", "passwordConfirmation", "role_code"]) assert.equal(created[key], undefined);
});

test("service : doublon 409 sans notification et erreur SQL masquée par le contrôleur", async () => {
  for (const [create, expected] of [[async () => undefined, 409], [async () => { throw new Error("SELECT SENTINEL_SECRET"); }, 503]]) {
    const service = new RegistrationService(dependencies({
      repository: { isAvailable: () => true, create }, mailer: { sendWelcome: async () => assert.fail("Aucun email attendu") }
    }));
    const res = response();
    await new RegistrationController(service).register(request(), res);
    assert.equal(res.statusCode, expected);
    assert.deepEqual(res.body, { error: res.statusCode === 409 ? "Inscription impossible avec ces informations." : "Inscription indisponible. Réessayez plus tard." });
  }
});

test("service : notification après création, pannes SMTP ou marquage conservent le succès et pending", async () => {
  for (const failure of [null, "smtp", "mark"]) {
    const steps = [];
    const service = new RegistrationService(dependencies({
      repository: { isAvailable: () => true,
        async create() { steps.push("create"); return { id: "7", recipient: valid.email }; },
        async markWelcomeSent(id) { assert.equal(id, "7"); steps.push("mark"); if (failure === "mark") throw new Error("SQL secret"); }
      },
      mailer: { async sendWelcome(recipient) { assert.equal(recipient, valid.email); steps.push("smtp"); if (failure === "smtp") throw new Error("SMTP secret"); } }
    }));
    assert.deepEqual(await service.register(valid), { welcomeEmail: failure ? "pending" : "sent" });
    assert.deepEqual(steps, failure === "smtp" ? ["create", "smtp"] : ["create", "smtp", "mark"]);
  }
});

test("limitation : dix tentatives, expiration exacte à quinze minutes et capacité de 10000 IP", () => {
  let clock = 0;
  const service = new RegistrationService(dependencies({ now: () => clock }));
  for (let i = 0; i < 10; i++) service.checkAttempt("ip-fictive");
  assert.throws(() => service.checkAttempt("ip-fictive"), error => error.status === 429);
  clock = 15 * 60 * 1000 - 1;
  assert.throws(() => service.checkAttempt("ip-fictive"), error => error.status === 429);
  clock++;
  service.checkAttempt("ip-fictive");
  for (let i = 1; i < 10000; i++) service.checkAttempt(`ip-fictive-${i}`);
  assert.throws(() => service.checkAttempt("ip-nouvelle"), error => error.status === 429);
  service.checkAttempt("ip-fictive-1");
});

test("limitation : deux demandes actives, troisième refusée et capacité libérée après panne de hachage", async () => {
  const pending = [];
  let hashes = 0;
  const service = new RegistrationService(dependencies({ passwordHasher: { hash() {
    hashes++;
    return hashes <= 2 ? new Promise((resolve, reject) => pending.push({ resolve, reject })) : Promise.resolve(inertHash);
  } } }));
  const controller = new RegistrationController(service);
  const first = response(), second = response(), third = response();
  const a = controller.register(request(valid, "ip-1"), first);
  const b = controller.register(request(valid, "ip-2"), second);
  await controller.register(request(valid, "ip-3"), third);
  assert.equal(third.statusCode, 429);
  assert.equal(third.headers["Retry-After"], "900");
  assert.equal(hashes, 2);
  pending[0].reject(new Error("Argon2 secret"));
  await a;
  assert.equal(first.statusCode, 503);
  const next = response();
  await controller.register(request(valid, "ip-3"), next);
  assert.equal(next.statusCode, 201);
  pending[1].resolve(inertHash);
  await b;
  assert.equal(second.statusCode, 201);
});

test("contrôleur : format refusé comptabilisé, priorité 429 et handler détaché", async () => {
  const controller = new RegistrationController(new RegistrationService(dependencies()));
  const register = controller.register;
  for (let i = 0; i < 10; i++) {
    const res = response();
    await register(request(valid, "ip", false), res);
    assert.equal(res.statusCode, 415);
  }
  const res = response();
  await register(request({}, "ip", false), res);
  assert.equal(res.statusCode, 429);
});

test("limitation : capacité libérée après chaque erreur SQL", async () => {
  const service = new RegistrationService(dependencies({ repository: {
    isAvailable: () => true, create: async () => { throw new Error("SQL secret"); }
  } }));
  const controller = new RegistrationController(service);
  for (let i = 0; i < 3; i++) {
    const res = response();
    await controller.register(request(valid, `ip-${i}`), res);
    assert.equal(res.statusCode, 503);
  }
});

test("limitation : les notifications en cours occupent aussi les deux places", async () => {
  const pending = [];
  let notifications = 0;
  const service = new RegistrationService(dependencies({ mailer: { sendWelcome() {
    notifications++;
    return notifications <= 2 ? new Promise((resolve, reject) => pending.push({ resolve, reject })) : Promise.resolve();
  } } }));
  const controller = new RegistrationController(service);
  const first = response(), second = response();
  const a = controller.register(request(valid, "ip-1"), first);
  const b = controller.register(request(valid, "ip-2"), second);
  // Les faux hachages et créations se terminent avant le prochain tour de boucle.
  await new Promise(setImmediate);
  assert.equal(pending.length, 2);
  const blocked = response();
  await controller.register(request(valid, "ip-3"), blocked);
  assert.equal(blocked.statusCode, 429);
  pending[0].reject(new Error("SMTP secret"));
  await a;
  assert.equal(first.statusCode, 201);
  assert.equal(first.body.welcomeEmail, "pending");
  const next = response();
  await controller.register(request(valid, "ip-3"), next);
  assert.equal(next.statusCode, 201);
  pending[1].resolve();
  await b;
});

test("adaptateur historique : mêmes réponses que la nouvelle chaîne pour validation, panne et conflit", async () => {
  for (const [database, body] of [[null, {}], [null, valid], [{ query: async () => ({ rows: [] }) }, valid]]) {
    const legacy = registrationHandler({ database });
    const direct = new RegistrationController(new RegistrationService({ repository: new RegistrationRepository(database) })).register;
    const a = response(), b = response();
    await legacy(request(body), a);
    await direct(request(body), b);
    assert.equal(a.statusCode, b.statusCode);
    assert.deepEqual(a.body, b.body);
  }
});

test("HTTP inscription : variantes d'URL, méthodes et parseur JSON conservent le contrat", async () => {
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const suffix of ["", "/", "//", "/other", "?ignored=1"]) {
      for (const method of ["POST", "GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
        const res = await fetch(base + "/api/auth/register" + suffix, { method,
          ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: "{}" } : {}) });
        assert.equal(res.status, method === "POST" && ["", "/", "?ignored=1"].includes(suffix) ? 400 : 404, `${method} ${suffix}`);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal(res.headers.get("x-powered-by"), null);
      }
    }
    for (const [body, expected] of [["{", 400], [JSON.stringify({ text: "x".repeat(17000) }), 413]]) {
      const res = await fetch(base + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      assert.equal(res.status, expected);
    }
    // Les erreurs de parsing sont traitées avant le compteur, comme auparavant.
    for (let i = 0; i < 10; i++) {
      const res = await fetch(base + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
      assert.equal(res.status, 400);
    }
    const res = await fetch(base + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(res.status, 400);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test("SQL en mémoire : panne outbox annule aussi le compte et l'adresse, sans SMTP", async () => {
  const db = new PGlite();
  try {
    await db.exec("CREATE ROLE vg_owner; CREATE ROLE vg_app LOGIN; ALTER DATABASE postgres OWNER TO vg_owner;");
    for (const file of ["001_schema.sql", "002_demo_data.sql", "003_app_privileges.sql"]) {
      await db.exec(fs.readFileSync(path.join(__dirname, "../database", file), "utf8"));
    }
    await db.exec(`CREATE FUNCTION vg.fail_test_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SENTINEL_SECRET'; END; $$;
      CREATE TRIGGER fail_test_outbox BEFORE INSERT ON vg.email_outbox FOR EACH ROW EXECUTE FUNCTION vg.fail_test_outbox();
      SET ROLE vg_app;`);
    const before = (await db.query("SELECT count(*)::int AS n FROM vg.addresses")).rows[0].n;
    const controller = new RegistrationController(new RegistrationService(dependencies({ repository: new RegistrationRepository(db),
      mailer: { sendWelcome: async () => assert.fail("Aucun SMTP attendu") } })));
    const res = response();
    await controller.register(request(), res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: "Inscription indisponible. Réessayez plus tard." });
    assert.equal((await db.query("SELECT id FROM vg.users WHERE email=$1", [valid.email])).rows.length, 0);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM vg.addresses")).rows[0].n, before);
    assert.equal((await db.query("SELECT id FROM vg.email_outbox WHERE recipient=$1", [valid.email])).rows.length, 0);
  } finally { await db.close(); }
});
