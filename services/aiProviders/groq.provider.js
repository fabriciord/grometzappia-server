const BaseAIProvider = require('./base.provider');

/**
 * Groq provider adapter usando groq-sdk (API compatível com OpenAI Chat)
 * Env necessários: GROQ_API_KEY e opcional GROQ_MODEL
 */
class GroqProvider extends BaseAIProvider {
  constructor(opts = {}) {
    super(opts);
    this.name = 'groq';
    this.key = process.env.GROQ_API_KEY || opts.apiKey;
    this.model = process.env.GROQ_MODEL || opts.model || 'llama-3.3-70b-versatile';

    if (!this.key) {
      console.warn('⚠️ [GroqProvider] GROQ_API_KEY not found in env. Groq provider will be unavailable.');
    }

    // lazy require do SDK oficial
    try {
      const Groq = require('groq-sdk');
      this.client = new Groq({ apiKey: this.key });
    } catch (err) {
      this.client = null;
    }
  }

  async detectIntent(messageText, context, aiConfig) {
    // Simple fallback if client missing
    if (!this.client) {
      return {
        name: 'general_inquiry',
        entities: [],
        sentiment: 'neutral',
        confidence: 0.5,
        summary: messageText.substring(0, 50) + '...'
      };
    }

    // Prompt estilo JSON usando chat.completions (compatível com OpenAI)
    const systemPrompt = `Analise a mensagem do cliente e determine:
1. INTENT: greeting, question, interest, objection, ready_to_buy, scheduling, price_inquiry, complaint, goodbye, other
2. ENTITIES: extraia informações importantes (nome, telefone, email, empresa, orçamento, prazo, etc.)
3. SENTIMENT: positive, neutral, negative
4. SUMMARY: resumo em uma linha

Contexto da conversa: ${context.stage} | Mensagens anteriores: ${context.messageCount}

Responda APENAS em JSON válido.`;

    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: messageText }
        ],
        max_tokens: aiConfig?.advanced?.maxTokens || 200,
        temperature: 0.3
      });

      let content = completion.choices?.[0]?.message?.content?.trim?.() || '';
      // Remove markdown code fences if present (```json or ```)
      content = content.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
      const parsed = JSON.parse(content);
      // Normalize keys to lowercase (Groq might return uppercase keys)
      let entities = parsed.entities || parsed.ENTITIES || [];
      // Ensure entities is always an array (Groq sometimes returns object)
      if (!Array.isArray(entities)) {
        entities = Object.keys(entities).length > 0 ? Object.values(entities) : [];
      }
      return {
        name: parsed.name || parsed.INTENT || parsed.intent || 'general_inquiry',
        entities: entities,
        sentiment: parsed.sentiment || parsed.SENTIMENT || 'neutral',
        confidence: parsed.confidence || parsed.CONFIDENCE || 0.7,
        summary: parsed.summary || parsed.SUMMARY || content.substring(0, 50)
      };

    } catch (error) {
      console.error('❌ [GroqProvider] detectIntent error:', error);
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

    const system = aiConfig?.prompts?.welcome || this.opts?.systemPrompt || '';
    const conversationHistory = (context.lastMessages || []).slice(-5).map(m => {
      const s = m.senderType === 'contact' ? 'Cliente' : 'Megan';
      return `${s}: ${m.content?.text || ''}`;
    }).join('\n');
    const userPrompt = `Contexto da conversa:\n- Intent: ${intent.name}\n- Contato: ${contact?.name || 'Cliente'}\n- Estágio: ${context?.stage}\n\nHistórico recente:\n${conversationHistory}\n\nMensagem atual:\n"${messageText}"\n\nResponda como assistente comercial, breve (2-3 frases), amigável e objetiva.`;

    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: userPrompt }
        ],
        max_tokens: aiConfig?.advanced?.maxTokens || 150,
        temperature: aiConfig?.advanced?.temperature || 0.7
      });

      const text = completion.choices?.[0]?.message?.content?.trim?.() || '';
      return {
        text: text || `Olá ${contact?.name || ''}, obrigado pelo contato!`,
        intent: intent.name,
        confidence: intent.confidence || 0.5
      };

    } catch (error) {
      console.error('❌ [GroqProvider] generateResponse error:', error);
      return {
        text: `Olá ${contact?.name || ''}, obrigado pela mensagem. Em breve retornamos.`,
        intent: intent.name,
        confidence: intent.confidence || 0.3
      };
    }
  }
}

module.exports = GroqProvider;
