class BaseAIProvider {
  constructor(opts = {}) {
    this.name = 'base';
    this.opts = opts;
  }

  async detectIntent(messageText, context, aiConfig) {
    throw new Error('detectIntent not implemented');
  }

  async generateResponse(messageText, intent, context, contact, aiConfig) {
    throw new Error('generateResponse not implemented');
  }
}

module.exports = BaseAIProvider;
