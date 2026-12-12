"use strict";

class PublicReviewService {
  constructor(repository) { this.repository = repository; }

  async findAll() {
    return this.repository.findAll();
  }
}

module.exports = { PublicReviewService };
