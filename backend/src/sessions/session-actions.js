"use strict";

const perform = (session, action) => new Promise((resolve, reject) => session[action]((error) => error ? reject(error) : resolve()));

module.exports = { perform };
