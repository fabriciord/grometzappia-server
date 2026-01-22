const BaseAIProvider = require('./base.provider');

class OpenAIProvider extends BaseAIProvider {
  constructor(opts = {}) {
    super(opts);
    this.name = 'openai';
    this.client = opts.openaiClient || null; // expects openai client instance
  }

  async detectIntent(messageText, context, aiConfig) {
    if (!this.client) {
      // fallback simple detection
      return {
        name: 'general_inquiry',
        entities: [],
        sentiment: 'neutral',
        confidence: 0.5,
        summary: messageText.substring(0, 50) + '...'
      };
    }

    const systemPrompt = `Analise a mensagem do cliente e determine:
1. INTENT: greeting, question, interest, objection, ready_to_buy, scheduling, price_inquiry, complaint, goodbye, other
2. ENTITIES: extraia informações importantes (nome, telefone, email, empresa, orçamento, prazo, etc.)
3. SENTIMENT: positive, neutral, negative
4. SUMMARY: resumo em uma linha

Contexto da conversa: ${context.stage} | Mensagens anteriores: ${context.messageCount}

Responda APENAS em JSON válido.`;

    try {
      const completion = await this.client.chat.completions.create({
        model: aiConfig?.advanced?.model || 'gpt-3.5-turbo',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: messageText }
        ],
        max_tokens: aiConfig?.advanced?.maxTokens || 200,
        temperature: 0.3
      });

      const response = completion.choices[0].message.content.trim();
      return JSON.parse(response);
    } catch (error) {
      console.error('❌ [OpenAIProvider] detectIntent error:', error);
      return {
        name: 'general_inquiry',
        entities: [],
        sentiment: 'neutral',
        confidence: 0.5,
        summary: messageText.substring(0, 50) + '...'
      };
    }
  }

  async generateResponse(messageText, intent, context, contact, aiConfig) {
    if (!this.client) {
      return {
        text: `Olá ${contact?.name || ''}, obrigado pela mensagem. Em breve retornamos.`,
        intent: intent.name,
        confidence: intent.confidence || 0.4
      };
    }

    const systemPrompt = aiConfig?.prompts?.welcome || '';
    const conversationHistory = (context.lastMessages || []).slice(-5).map(m => {
      const s = m.senderType === 'contact' ? 'Cliente' : 'Megan';
      return `${s}: ${m.content?.text || ''}`;
    }).join('\n');

    const userPrompt = `Context: intent=${intent.name} | contact=${contact?.name || 'Cliente'}\nHistory:\n${conversationHistory}\nMessage: ${messageText}\nRespond politely and keep up to 2-3 short sentences.`;

    try {
      const completion = await this.client.chat.completions.create({
        model: aiConfig?.advanced?.model || 'gpt-3.5-turbo',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        max_tokens: aiConfig?.advanced?.maxTokens || 150,
        temperature: aiConfig?.advanced?.temperature || 0.7
      });

      const response = completion.choices[0].message.content.trim();
      return {
        text: response,
        intent: intent.name,
        confidence: intent.confidence || 0.6
      };

    } catch (error) {
      console.error('❌ [OpenAIProvider] generateResponse error:', error);
      return {
        text: `Olá ${contact?.name || ''}, obrigado pela mensagem. Em breve retornamos.`,
        intent: intent.name,
        confidence: intent.confidence || 0.3
      };
    }
  }
}

module.exports = OpenAIProvider;
