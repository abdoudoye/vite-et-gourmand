"use strict";

const { fail, hash } = require("../../order-rules");
const { validId, object, text, integer, page } = require("../validation/admin-input");

function validateMenu(body) {
  object(body, ["title","description","themeId","dietId","minimumPeople","basePriceCents","stock","orderConditions","storageConditions","noticeHours","version"]);
  if (!validId(body.themeId) || !validId(body.dietId) || typeof body.version !== "string" || !/^[a-f0-9]{64}$/.test(body.version)) fail("Références ou version invalides. Rechargez le menu.");
  return { title:text(body.title,150),description:text(body.description,5000,true),themeId:body.themeId,dietId:body.dietId,
    minimumPeople:integer(body.minimumPeople,1,10000),basePriceCents:integer(body.basePriceCents,0,100000000),stock:integer(body.stock,0,1000000),
    orderConditions:text(body.orderConditions,5000,true),storageConditions:text(body.storageConditions,5000,true),noticeHours:integer(body.noticeHours,0,8760),version:body.version };
}

const versioned = menu => ({ ...menu, version: hash(menu) });

class AdminMenuService {
  constructor(repository) { this.repository = repository; }

  async findAll(query) {
    return (await this.repository.findAll(page(query))).map(versioned);
  }

  async update(id, body, transaction) {
    if (!validId(id)) fail("Menu introuvable.", 404);
    const data = validateMenu(body);
    // La transaction injectee reverifie d'abord les droits sous verrou partage.
    return transaction(async query => {
      const current = await this.repository.findForUpdate(query, id);
      if (!current) fail("Menu introuvable.", 404);
      if (hash(current) !== data.version) fail("Le menu ou son stock a chang\u00e9. Rechargez-le avant de modifier.", 409);
      if (!await this.repository.themeExists(query, data.themeId) || !await this.repository.dietExists(query, data.dietId)) fail("Th\u00e8me ou r\u00e9gime inexistant.");
      return versioned(await this.repository.update(query, id, data));
    });
  }
}

module.exports = { AdminMenuService, validateMenu };
