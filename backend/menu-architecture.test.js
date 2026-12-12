"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { MenuRepository, MENUS_SQL } = require("./src/repositories/MenuRepository.js");
const { MenuService } = require("./src/services/MenuService.js");
const { MenuController } = require("./src/controllers/MenuController.js");
const { getMenus } = require("./menus-repository.js");

test("repository : utilise la base injectée et le paramètre de démonstration", async () => {
  const rows = [{ id: "1" }];
  let calls = 0;
  const repository = new MenuRepository({ async query(sql, values) {
    calls++;
    assert.equal(sql, MENUS_SQL);
    assert.deepEqual(values, [true]);
    return { rows };
  } });
  assert.equal(await repository.findAll(), rows);
  assert.equal(calls, 1);
});

test("service : convertit les identifiants sans modifier les lignes ni leurs champs", async () => {
  const row = Object.freeze({ id: "1", title: "Menu fictif", stock: 0 });
  const service = new MenuService({ findAll: async () => [row] });
  assert.deepEqual(await service.findAll(), [{ ...row, id: 1 }]);
  assert.equal(row.id, "1");
  assert.deepEqual(await new MenuService({ findAll: async () => [] }).findAll(), []);
});

test("service : refuse les identifiants hors du contrat existant", async () => {
  for (const id of ["0", "-1", "1.5", "9007199254740992", "9007199254740993", "abc", undefined, null, NaN, Infinity]) {
    const service = new MenuService({ findAll: async () => [{ id }] });
    await assert.rejects(service.findAll(), /Identifiant non pris en charge/);
  }
});

test("service : accepte les deux bornes des identifiants sûrs, sous forme texte ou numérique", async () => {
  for (const id of [1, "1", Number.MAX_SAFE_INTEGER, String(Number.MAX_SAFE_INTEGER)]) {
    const service = new MenuService({ findAll: async () => [{ id }] });
    assert.deepEqual(await service.findAll(), [{ id: Number(id) }]);
  }
});

test("adaptateur historique : mêmes exports, résultats et paramètres que les classes", async () => {
  assert.deepEqual(Object.keys(require("./menus-repository.js")).sort(), ["MENUS_SQL", "getMenus"]);
  assert.equal(require("./menus-repository.js").MENUS_SQL, MENUS_SQL);
  for (const rows of [[], [{ id: "1", title: "Menu fictif" }, { id: String(Number.MAX_SAFE_INTEGER) }]]) {
    const calls = [];
    const database = { async query(...args) { calls.push(args); return { rows }; } };
    const expected = await new MenuService(new MenuRepository(database)).findAll();
    assert.deepEqual(await getMenus(database), expected);
    assert.deepEqual(calls, [[MENUS_SQL, [true]], [MENUS_SQL, [true]]]);
  }
});

test("adaptateur historique : mêmes rejets pour erreur SQL et identifiant invalide", async () => {
  const error = new Error("Erreur interne SQL");
  const database = { query: async () => { throw error; } };
  for (const read of [db => getMenus(db), db => new MenuService(new MenuRepository(db)).findAll()]) {
    await assert.rejects(read(database), caught => caught === error);
    await assert.rejects(read({ query: async () => ({ rows: [{ id: "0" }] }) }), /Identifiant non pris en charge/);
    await assert.rejects(read(null), TypeError);
  }
});

test("repository et service : propagent les pannes vers la couche HTTP", async () => {
  const error = new Error("Erreur interne SQL");
  const repository = new MenuRepository({ query: async () => { throw error; } });
  await assert.rejects(repository.findAll(), (caught) => caught === error);
  await assert.rejects(new MenuService(repository).findAll(), (caught) => caught === error);
});

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("controller : handler détaché utilisable par Express et réponse inchangée", async () => {
  const menus = [{ id: 1 }];
  const controller = new MenuController({ findAll: async () => menus });
  const handler = controller.list;
  const res = response();
  await handler({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, menus);
});

test("controller : panne et base absente produisent uniquement une erreur publique 503", async () => {
  for (const service of [
    { findAll: async () => { throw new Error("SELECT secret FROM private_table"); } },
    new MenuService(new MenuRepository(null))
  ]) {
    const res = response();
    await new MenuController(service).list({}, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: "Catalogue indisponible. Réessayez plus tard." });
  }
});
