const OpenAIProvider = require('./openai.provider');
const GroqProvider = require('./groq.provider');

class AIProviderFactory {
  static create(opts = {}) {
    const providerName = (process.env.AI_PROVIDER || opts.provider || 'openai').toLowerCase();

    console.log(`🤖 [AI Factory] Initializing provider: ${providerName}`);

    switch (providerName) {
      case 'groq':
        return new GroqProvider(opts);
      case 'openai':
      default:
        return new OpenAIProvider(opts);
    }
  }
}

module.exports = AIProviderFactory;
