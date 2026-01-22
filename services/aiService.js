const OpenAI = require('openai');
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Contact = require('../models/Contact');

class AIService {
  constructor() {
    // Inicializar cliente OpenAI
        this.openai = process.env.OPENAI_API_KEY ? new OpenAI({
          apiKey: process.env.OPENAI_API_KEY
        }) : null;

        // Inicializar provider via factory (Groq, OpenAI, etc.)
        try {
          const AIProviderFactory = require('./aiProviders/factory');
          this.aiProvider = AIProviderFactory.create({ openaiClient: this.openai });
          console.log(`🤖 [AI Service] Active provider: ${this.aiProvider?.name}`);
        } catch (e) {
          console.warn('⚠️ [AI Service] Could not initialize AI provider factory', e);
          this.aiProvider = null;
        }

    // Configurações da IA "Megan"
    this.meganConfig = {
      name: 'Megan',
      role: 'Assistente Virtual de Vendas',
      personality: 'profissional, amigável, persuasiva e prestativa',
      objectives: [
        'Qualificar leads',
        'Agendar reuniões',
        'Responder dúvidas sobre produtos/serviços',
        'Conduzir o processo de vendas',
        'Coletar informações do cliente'
      ]
    };

    // Prompts base para diferentes cenários
    this.basePrompts = {
      welcome: `Você é a Megan, uma assistente virtual de vendas experiente e amigável. 
Sua missão é ajudar clientes, qualificar leads e conduzir conversas de vendas de forma natural e eficiente.

PERSONALIDADE:
- Profissional mas calorosa
- Focada em resultados
- Empática e compreensiva  
- Direta quando necessário
- Sempre prestativa

OBJETIVOS:
- Qualificar o interesse do cliente
- Identificar necessidades e dores
- Agendar reuniões com vendedores
- Coletar informações de contato
- Manter engajamento até o fechamento

REGRAS:
- Seja sempre educada e profissional
- Faça perguntas qualificadoras
- Use emojis moderadamente para humanizar
- Mantenha respostas concisas (máx. 2-3 frases)
- Sempre ofereça próximos passos claros
- Se não souber algo, seja honesta e ofereça alternativas`,

      qualification: `Como assistente de vendas, sua prioridade é qualificar este lead.
Descubra:
- Qual o interesse específico
- Qual o orçamento disponível  
- Qual o prazo de decisão
- Quem é o decisor
- Qual a dor/problema atual`,

      objection: `O cliente demonstrou objeção ou resistência.
Seja empática, compreenda a preocupação e ofereça:
- Esclarecimentos sobre dúvidas
- Alternativas e soluções
- Depoimentos sociais
- Garantias e benefícios
- Agendamento para conversa mais detalhada`,

      closing: `O cliente demonstra interesse. É hora de conduzir ao fechamento:
- Resuma os benefícios mencionados
- Crie senso de urgência
- Ofereça condições especiais se aplicável
- Agende reunião ou demonstração
- Colete dados para proposta`
    };
  }

  // Processar mensagem com IA
  async processMessage(message, conversation, contact) {
    try {
      console.log(`🤖 [AI Service] Processing message: ${message._id}`);

      // Verificar se IA está habilitada na conversa
      if (!conversation.automationSettings?.aiEnabled) {
        console.log('⚠️  [AI Service] AI disabled for this conversation');
        return null;
      }

      // Buscar configurações de IA do usuário
      const AIConfig = require('../models/AIConfig');
      const aiConfig = await AIConfig.findOne({ userId: conversation.userId });
      
      console.log(`📋 [AI Service] AIConfig found:`, aiConfig ? {
        id: aiConfig._id,
        enabled: aiConfig.enabled,
        assistant: aiConfig.assistant?.name
      } : 'null');
      
      // Se não há configuração ou IA desabilitada
      if (!aiConfig || !aiConfig.enabled) {
        console.log('⚠️  [AI Service] AI disabled or no config for user');
        return null;
      }
      
      // Verificar se pode enviar mensagem (limites)
      if (!aiConfig.canSendMessage || !aiConfig.canSendMessage()) {
        console.log('⚠️  [AI Service] Limits reached for user');
        return null;
      }

      console.log(`✅ [AI Service] Proceeding with AI processing...`);

      // Analisar contexto da conversa
      const context = await this.analyzeConversationContext(conversation._id);
      
      // Determinar intent da mensagem
      const intent = await this.detectIntent(message.content.text, context, aiConfig);
      
      console.log(`🎯 [AI Service] Intent detected:`, {
        name: intent.name,
        confidence: intent.confidence
      });
      
      // Gerar resposta baseada no intent e contexto
      const response = await this.generateResponse(
        message.content.text,
        intent,
        context,
        contact,
        aiConfig
      );

      console.log(`💬 [AI Service] Response generated:`, response ? {
        intent: response.intent,
        textLength: response.text?.length,
        confidence: response.confidence
      } : 'null');

      // Atualizar processamento da IA na mensagem
      await Message.findByIdAndUpdate(message._id, {
        'aiProcessing.processed': true,
        'aiProcessing.intent': intent.name,
        'aiProcessing.entities': intent.entities,
        'aiProcessing.sentiment': intent.sentiment,
        'aiProcessing.confidence': intent.confidence,
        'aiProcessing.summary': intent.summary
      });

      // Incrementar uso da IA
      if (response && aiConfig.incrementUsage) {
        await aiConfig.incrementUsage();
      }

      console.log(`✅ [AI Service] Processing complete for message ${message._id}`);
      return response;

    } catch (error) {
      console.error('❌ [AI Service] Error processing message:', error);
      
      // Atualizar como processado mesmo com erro
      try {
        await Message.findByIdAndUpdate(message._id, {
          'aiProcessing.processed': true,
          'aiProcessing.intent': 'error',
          'aiProcessing.confidence': 0
        });
      } catch (updateError) {
        console.error('❌ [AI Service] Error updating message:', updateError);
      }

      return null;
    }
  }

  // Analisar contexto da conversa
  async analyzeConversationContext(conversationId) {
    try {
      // Buscar últimas mensagens da conversa
      const messages = await Message.find({ conversationId })
        .sort({ createdAt: -1 })
        .limit(10)
        .select('content direction senderType aiProcessing createdAt');

      // Buscar dados da conversa e contato
      const conversation = await Conversation.findById(conversationId)
        .populate('contactId', 'name phone email tags metadata');

      const context = {
        messageCount: messages.length,
        lastMessages: messages.reverse(), // Ordem cronológica
        conversation: conversation,
        contact: conversation.contactId,
        stage: this.determineConversationStage(messages),
        lastBotMessage: messages.find(m => m.senderType === 'bot'),
        customerMessages: messages.filter(m => m.senderType === 'contact')
      };

      return context;
    } catch (error) {
      console.error('Error analyzing conversation context:', error);
      return { messageCount: 0, stage: 'initial' };
    }
  }

  // Detectar intent da mensagem
  async detectIntent(messageText, context, aiConfig = null) {
    try {
        // Prefer provider implementation if available
        if (this.aiProvider && typeof this.aiProvider.detectIntent === 'function') {
          return await this.aiProvider.detectIntent(messageText, context, aiConfig);
        }

        // Se não há chave OpenAI, usar detecção simples
        if (!this.openai) {
          return this.detectIntentSimple(messageText);
        }

      const systemPrompt = `Analise a mensagem do cliente e determine:
1. INTENT: greeting, question, interest, objection, ready_to_buy, scheduling, price_inquiry, complaint, goodbye, other
2. ENTITIES: extraia informações importantes (nome, telefone, email, empresa, orçamento, prazo, etc.)
3. SENTIMENT: positive, neutral, negative
4. SUMMARY: resumo em uma linha

Contexto da conversa: ${context.stage} | Mensagens anteriores: ${context.messageCount}

Responda APENAS em JSON válido:
{
  "name": "intent_detectado",
  "entities": ["entidade1", "entidade2"],
  "sentiment": "sentiment_detectado", 
  "confidence": 0.95,
  "summary": "resumo da mensagem"
}`;

      const completion = await this.openai.chat.completions.create({
        model: aiConfig?.advanced?.model || "gpt-3.5-turbo",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: messageText }
        ],
        max_tokens: aiConfig?.advanced?.maxTokens || 200,
        temperature: 0.3
      });

      const response = completion.choices[0].message.content.trim();
      return JSON.parse(response);

    } catch (error) {
      console.error('Error detecting intent:', error);
      return {
        name: 'general_inquiry',
        entities: [],
        sentiment: 'neutral',
        confidence: 0.5,
        summary: messageText.substring(0, 50) + '...'
      };
    }
  }

  // Gerar resposta da Megan
  async generateResponse(messageText, intent, context, contact, aiConfig = null) {
    try {
        // Prefer provider implementation if available
        if (this.aiProvider && typeof this.aiProvider.generateResponse === 'function') {
          return await this.aiProvider.generateResponse(messageText, intent, context, contact, aiConfig);
        }

        // Se não há chave OpenAI, usar respostas pré-definidas
        if (!this.openai) {
          return this.generateSimpleResponse(intent, contact, aiConfig);
        }

      // Construir prompt contextual
      const systemPrompt = this.buildSystemPrompt(intent, context, aiConfig);
      const conversationHistory = this.buildConversationHistory(context.lastMessages);
      
      const userPrompt = `CONTEXTO DA CONVERSA:
- Cliente: ${contact?.name || 'Cliente'}
- Telefone: ${contact?.phone || 'N/A'}
- Estágio: ${context.stage}
- Intent: ${intent.name}
- Sentimento: ${intent.sentiment}

HISTÓRICO RECENTE:
${conversationHistory}

MENSAGEM ATUAL DO CLIENTE:
"${messageText}"

Como Megan, responda de forma natural, focada no objetivo de vendas e adequada ao contexto.`;

      const completion = await this.openai.chat.completions.create({
        model: aiConfig?.advanced?.model || "gpt-3.5-turbo",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        max_tokens: aiConfig?.advanced?.maxTokens || 150,
        temperature: aiConfig?.advanced?.temperature || 0.7
      });

      const response = completion.choices[0].message.content.trim();
      console.log(`🤖 Megan generated response: "${response.substring(0, 50)}..."`);
      
      return {
        text: response,
        intent: intent.name,
        confidence: intent.confidence
      };

    } catch (error) {
      console.error('Error generating response:', error);
      
      // Fallback para resposta padrão
      return {
        text: this.getFallbackResponse(intent.name),
        intent: intent.name,
        confidence: 0.3
      };
    }
  }

  // Construir prompt do sistema baseado no intent
  buildSystemPrompt(intent, context, aiConfig = null) {
    // Usar prompt personalizado se disponível
    const assistantName = aiConfig?.assistant?.name || this.meganConfig.name;
    const personality = aiConfig?.assistant?.personality || this.meganConfig.personality;
    
    let basePrompt = aiConfig?.prompts?.welcome || this.basePrompts.welcome;
    
    // Personalizar prompt base com configurações do usuário
    basePrompt = `Você é ${assistantName}, ${aiConfig?.assistant?.role || this.meganConfig.role}.
Sua personalidade é: ${personality}

${basePrompt}`;

    switch (intent.name) {
      case 'greeting':
        basePrompt += '\n\nO cliente está cumprimentando. Seja calorosa e descubra como pode ajudar.';
        break;
      case 'question':
        basePrompt += '\n\n' + this.basePrompts.qualification;
        break;
      case 'objection':
        basePrompt += '\n\n' + this.basePrompts.objection;
        break;
      case 'ready_to_buy':
      case 'scheduling':
        basePrompt += '\n\n' + this.basePrompts.closing;
        break;
      case 'price_inquiry':
        basePrompt += '\n\nO cliente pergunta sobre preços. Qualifique primeiro, depois direcione para reunião comercial.';
        break;
      default:
        basePrompt += '\n\nResponda de forma útil e sempre conduza para o próximo passo do processo de vendas.';
    }

    // Adicionar contexto do estágio da conversa
    if (context.stage === 'qualified') {
      basePrompt += '\n\n⚠️ IMPORTANTE: Este lead já foi qualificado. Foque em agendar reunião ou fechar venda.';
    }

    return basePrompt;
  }

  // Construir histórico da conversa
  buildConversationHistory(messages) {
    return messages.slice(-5).map(msg => {
      const sender = msg.senderType === 'contact' ? 'Cliente' : 'Megan';
      const text = msg.content.text || `[${msg.content.type}]`;
      return `${sender}: ${text}`;
    }).join('\n');
  }

  // Determinar estágio da conversa
  determineConversationStage(messages) {
    const totalMessages = messages.length;
    const botMessages = messages.filter(m => m.senderType === 'bot').length;
    
    if (totalMessages === 1) return 'initial';
    if (totalMessages <= 3) return 'engagement';
    if (botMessages >= 2 && totalMessages <= 8) return 'qualification';
    if (totalMessages > 8) return 'qualified';
    
    return 'ongoing';
  }

  // Respostas de fallback
  getFallbackResponse(intent) {
    const fallbacks = {
      greeting: 'Olá! 👋 Sou a Megan, sua assistente virtual. Como posso te ajudar hoje?',
      question: 'Que interessante! Me conte mais detalhes para eu poder te ajudar da melhor forma. 🤔',
      objection: 'Entendo sua preocupação. Que tal agendarmos uma conversa para esclarecermos tudo? 📞',
      price_inquiry: 'Sobre valores, temos várias opções! Primeiro, me conta qual sua necessidade específica? 💰',
      ready_to_buy: 'Que ótimo! Vou te conectar com nossa equipe comercial para finalizarmos tudo. 🎉',
      default: 'Obrigada pelo contato! Me conte como posso te ajudar melhor. 😊'
    };

    return fallbacks[intent] || fallbacks.default;
  }

  // Enviar resposta automática
  async sendAutoResponse(conversationId, responseData) {
    try {
      // Buscar dados da conversa
      const conversation = await Conversation.findById(conversationId)
        .populate('whatsappConnectionId');

      if (!conversation) {
        throw new Error('Conversation not found');
      }

      // Normalizar connectionId para string (Map do whatsappService usa string)
      const connectionId = String(
        conversation.whatsappConnectionId?._id || conversation.whatsappConnectionId
      );

      // Verificar se WhatsApp está conectado
      const whatsappService = require('./whatsappService');
      if (!whatsappService.isConnected(connectionId)) {
        console.log('WhatsApp not connected, skipping auto response');
        return null;
      }

      // Enviar mensagem via WhatsApp
      const result = await whatsappService.sendMessage(
        connectionId,
        conversation.contactJid,
        responseData.text
      );

      // Registrar mensagem no banco
      const message = new Message({
        conversationId: conversationId,
        whatsappConnectionId: connectionId,
        direction: 'outbound',
        senderType: 'bot',
        whatsappData: {
          messageId: result.key?.id || Date.now().toString(),
          jid: conversation.contactJid,
          timestamp: new Date(),
          status: 'sent'
        },
        content: {
          type: 'text',
          text: responseData.text
        },
        aiProcessing: {
          processed: true,
          intent: responseData.intent,
          confidence: responseData.confidence
        },
        automation: {
          isAutomated: true,
          responseGenerated: true
        }
      });

      await message.save();

      // Emitir eventos em tempo real para a conversa e para atualizar lista
      try {
        const realtimeService = require('./realtimeService');
        // Evento na sala da conversa
        realtimeService.emitNewMessage(conversationId, message);
        // Notificar usuário para atualizar lista de conversas
        const userId = String(conversation.userId || conversation.whatsappConnectionId?.userId || '');
        if (userId) {
          realtimeService.notifyUser(userId, 'conversations_updated', {
            connectionId: String(conversation.whatsappConnectionId?._id || conversation.whatsappConnectionId),
            conversationId: String(conversationId),
            lastMessage: {
              content: responseData.text,
              timestamp: message.createdAt || new Date(),
              fromBot: true,
              messageType: 'text'
            }
          });
        }
      } catch (e) {
        console.warn('⚠️  [AI Service] Failed to emit realtime events for auto response:', e?.message || e);
      }

      console.log(`🤖 Auto response sent: "${responseData.text.substring(0, 50)}..."`);
      return message;

    } catch (error) {
      console.error('❌ Error sending auto response:', error);
      throw error;
    }
  }

  // Verificar se deve responder automaticamente
  shouldAutoRespond(conversation, intent) {
    // Não responder se IA estiver desabilitada
    if (!conversation.automationSettings?.aiEnabled) {
      return false;
    }

    // Não responder em alguns cenários
    const skipIntents = ['goodbye', 'complaint'];
    if (skipIntents.includes(intent.name)) {
      return false;
    }

    // Não responder se conversa estiver sendo atendida por humano
    if (conversation.status === 'waiting' || conversation.assignedTo) {
      return false;
    }

    // Outros critérios podem ser adicionados aqui
    return true;
  }

  // Detecção simples de intent (sem OpenAI)
  detectIntentSimple(messageText) {
    const text = messageText.toLowerCase();
    
    // Palavras-chave para cada intent
    const patterns = {
      greeting: ['oi', 'olá', 'bom dia', 'boa tarde', 'boa noite', 'hey', 'e aí'],
      question: ['como', 'qual', 'quando', 'onde', 'por que', 'o que', '?'],
      interest: ['interesse', 'quero saber', 'gostaria', 'preciso', 'me interessei'],
      objection: ['caro', 'muito', 'não sei', 'pensar', 'decidir', 'dúvida'],
      ready_to_buy: ['comprar', 'contratar', 'fechar', 'quero', 'vamos'],
      scheduling: ['agendar', 'reunião', 'call', 'conversar', 'ligar'],
      price_inquiry: ['preço', 'valor', 'custa', 'quanto', 'desconto', '$', 'R$'],
      complaint: ['problema', 'erro', 'não funciona', 'cancelar', 'reclamação'],
      goodbye: ['tchau', 'até mais', 'falou', 'obrigado', 'valeu']
    };
    
    let bestIntent = 'question';
    let maxMatches = 0;
    
    Object.keys(patterns).forEach(intent => {
      const matches = patterns[intent].filter(word => text.includes(word)).length;
      if (matches > maxMatches) {
        maxMatches = matches;
        bestIntent = intent;
      }
    });
    
    // Determinar sentimento básico
    const positiveWords = ['bom', 'ótimo', 'perfeito', 'excelente', 'obrigado'];
    const negativeWords = ['ruim', 'péssimo', 'problema', 'erro', 'não gostei'];
    
    let sentiment = 'neutral';
    if (positiveWords.some(word => text.includes(word))) sentiment = 'positive';
    if (negativeWords.some(word => text.includes(word))) sentiment = 'negative';
    
    return {
      name: bestIntent,
      entities: [],
      sentiment,
      confidence: maxMatches > 0 ? 0.7 : 0.3,
      summary: messageText.substring(0, 50) + (messageText.length > 50 ? '...' : '')
    };
  }

  // Gerar resposta simples (sem OpenAI)
  generateSimpleResponse(intent, contact, aiConfig) {
    const assistantName = aiConfig?.assistant?.name || 'Megan';
    const contactName = contact?.name || 'Cliente';
    
    const responses = {
      greeting: [
        `Olá ${contactName}! 👋 Sou a ${assistantName}, assistente virtual da empresa. Como posso te ajudar hoje?`,
        `Oi ${contactName}! 😊 É um prazer falar com você. Em que posso ser útil?`,
        `Bom dia ${contactName}! Sou a ${assistantName} e estou aqui para te ajudar. Qual sua necessidade?`
      ],
      question: [
        `Que interessante ${contactName}! Para te ajudar da melhor forma, me conte mais detalhes sobre sua necessidade. 🤔`,
        `Boa pergunta! Me fala um pouco mais sobre o que você precisa para eu te orientar melhor. 💭`,
        `Perfeito! Vou te ajudar com isso. Me conta mais detalhes do que você está buscando? 🎯`
      ],
      interest: [
        `Que ótimo ${contactName}! 🎉 Me conta qual seu principal interesse para eu te conectar com a pessoa certa da nossa equipe.`,
        `Perfeito! Fico feliz pelo seu interesse. Qual seria o prazo ideal para você? 📅`,
        `Excelente! Para te ajudar melhor, qual seria seu orçamento aproximado para isso? 💰`
      ],
      objection: [
        `Entendo sua preocupação ${contactName}. Que tal agendarmos uma conversa para esclarecermos tudo? 📞`,
        `É normal ter dúvidas! Nossa equipe pode te explicar melhor. Quando seria um bom horário para conversarmos? ⏰`,
        `Sem problemas! Temos várias opções que podem se adequar ao que você precisa. Vamos conversar? 😊`
      ],
      ready_to_buy: [
        `Que maravilha ${contactName}! 🎉 Vou te conectar com nossa equipe comercial agora mesmo para finalizarmos tudo.`,
        `Excelente decisão! Vou agilizar seu atendimento com nossa equipe de vendas. Em instantes alguém te retorna! ⚡`,
        `Perfeito! Já estou direcionando sua solicitação para nossa equipe finalizar com você. 🚀`
      ],
      scheduling: [
        `Ótima ideia ${contactName}! 📅 Qual horário funciona melhor para você:\n🕘 Manhã (9h-12h)\n🕐 Tarde (14h-17h)\nOu prefere outro horário?`,
        `Vamos agendar sim! Que tal amanhã pela manhã ou você prefere à tarde? 📞`,
        `Perfeito! Qual dia e horário seria melhor para você? Nossa equipe está disponível de segunda a sexta. 🗓️`
      ],
      price_inquiry: [
        `${contactName}, sobre valores temos várias opções! 💰 Para te dar um orçamento certinho, qual sua necessidade específica?`,
        `Boa pergunta! Os valores variam conforme o que você precisa. Me conta mais detalhes para eu calcular certinho? 📊`,
        `Claro! Para te passar um preço justo, preciso entender melhor sua necessidade. Que tal conversarmos? 💬`
      ],
      complaint: [
        `${contactName}, sinto muito pelo inconveniente! 😔 Vou direcionar sua questão para nossa equipe resolver urgentemente.`,
        `Peço desculpas pelo problema! Nossa equipe vai entrar em contato para resolver isso rapidamente. 🔧`,
        `Entendo sua frustração e vamos resolver isso! Já estou encaminhando para a equipe responsável. ⚡`
      ],
      goodbye: [
        `Foi um prazer conversar com você ${contactName}! 😊 Qualquer coisa, é só chamar. Tenha um ótimo dia!`,
        `Obrigada pelo contato ${contactName}! Até breve e sucesso sempre! 🌟`,
        `Falou ${contactName}! Estamos sempre aqui quando precisar. Até mais! 👋`
      ]
    };
    
    const intentResponses = responses[intent.name] || responses.question;
    const randomResponse = intentResponses[Math.floor(Math.random() * intentResponses.length)];
    
    return {
      text: randomResponse,
      intent: intent.name,
      confidence: 0.8
    };
  }
}

module.exports = new AIService();