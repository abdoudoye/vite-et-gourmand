"use strict";
const { fail } = require("../../order-rules");
const validId = (value) => typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
function object(body, allowed) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) fail("Champs du formulaire invalides.");
}
function text(value, max, multiline = false) {
  if (typeof value !== "string") fail("Texte requis.");
  const result = value.trim();
  if (!result || result.length > max || /[\p{Cc}\p{Cf}<>]/u.test(multiline ? result.replace(/[\r\n\t]/g,"") : result)) fail("Texte vide, trop long ou contenant des caractères interdits.");
  return result;
}
function integer(value, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) fail("Nombre entier hors limites.");
  return value;
}
function page(query) {
  const value = query.offset ?? "0";
  if (typeof value !== "string" || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) fail("Page invalide.");
  return Number(value);
}
module.exports = { validId, object, text, integer, page };
