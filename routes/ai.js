const express = require('express');
const { body, validationResult } = require('express-validator');
const AIConfig = require('../models/AIConfig');
const aiService = require('../services/aiService');
const router = express.Router();

// @route   GET /api/ai/config
// @desc    Get AI configuration for user
// @access  Private
router.get('/config', async (req, res) => {
  try {
    // Upsert atômico para evitar duplicidade (E11000)
    const config = await AIConfig.findOneAndUpdate(
      { userId: req.user._id },
      { $setOnInsert: { userId: req.user._id } },
      { new: true, upsert: true }
    );

    // Remover informações sensíveis
    const safeConfig = config.toObject();
    if (safeConfig.integrations?.openaiApiKey) {
      safeConfig.integrations.openaiApiKey = '***' + safeConfig.integrations.openaiApiKey.slice(-4);
    }

    res.json({
      success: true,
      config: safeConfig
    });
  } catch (error) {
    console.error('Erro ao buscar configuração de IA:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/ai/config
// @desc    Update AI configuration
// @access  Private
router.put('/config', [
  body('enabled').optional().isBoolean().withMessage('enabled deve ser boolean'),
  body('assistant.name').optional().isLength({ min: 2, max: 50 }).withMessage('Nome deve ter entre 2 e 50 caracteres'),
  body('assistant.personality').optional().isLength({ max: 500 }).withMessage('Personalidade deve ter no máximo 500 caracteres')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const updates = req.body;

    // Tentar atualização com leitura/merge para manter comportamento atual
    let config = await AIConfig.findOne({ userId: req.user._id });
    if (config) {
      // Merge deep de objetos aninhados (preserva campos existentes)
      Object.keys(updates).forEach(key => {
        if (typeof updates[key] === 'object' && updates[key] !== null && !Array.isArray(updates[key])) {
          config[key] = { ...config[key]?.toObject?.() || config[key] || {}, ...updates[key] };
        } else {
          config[key] = updates[key];
        }
      });
      await config.save();
    } else {
      // Upsert atômico na criação para evitar duplicidade
      config = await AIConfig.findOneAndUpdate(
        { userId: req.user._id },
        { $set: updates, $setOnInsert: { userId: req.user._id } },
        { new: true, upsert: true, runValidators: true }
      );
    }

    res.json({
      success: true,
      message: 'Configuração atualizada com sucesso',
      config: config
    });
  } catch (error) {
    // Em caso raro de corrida (E11000), tentar retornar a config existente
    if (error?.code === 11000) {
      try {
        const config = await AIConfig.findOne({ userId: req.user._id });
        return res.json({
          success: true,
          message: 'Configuração atualizada com sucesso',
          config
        });
      } catch (e) {}
    }
    console.error('Erro ao atualizar configuração de IA:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/ai/test
// @desc    Test AI response with sample message
// @access  Private
router.post('/test', [
  body('message').trim().isLength({ min: 1 }).withMessage('Mensagem é obrigatória'),
  body('conversationId').optional().isMongoId().withMessage('ID da conversa inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { message, conversationId } = req.body;

    // Criar contexto de teste
    const testContext = {
      messageCount: 1,
      stage: 'initial',
      lastMessages: [{
        content: { text: message, type: 'text' },
        senderType: 'contact',
        direction: 'inbound',
        createdAt: new Date()
      }],
      contact: {
        name: 'Cliente Teste',
        phone: '+5511999999999'
      }
    };

    // Detectar intent
    const intent = await aiService.detectIntent(message, testContext);

    // Gerar resposta
    const response = await aiService.generateResponse(
      message, 
      intent, 
      testContext, 
      testContext.contact
    );

    res.json({
      success: true,
      test: {
        input: message,
        intent: intent,
        response: response,
        timestamp: new Date()
      }
    });
  } catch (error) {
    console.error('Erro ao testar IA:', error);
    res.status(500).json({
      message: 'Erro ao processar teste de IA',
      code: 'AI_TEST_ERROR'
    });
  }
});

// @route   GET /api/ai/stats
// @desc    Get AI usage statistics
// @access  Private
router.get('/stats', async (req, res) => {
  try {
    const config = await AIConfig.findOne({ userId: req.user._id });
    
    if (!config) {
      return res.json({
        success: true,
        stats: {
          totalMessages: 0,
          successfulResponses: 0,
          currentMonthUsage: 0,
          monthlyLimit: 1000,
          lastUsed: null
        }
      });
    }

    // Buscar estatísticas adicionais do banco de mensagens
    const Message = require('../models/Message');
    const Conversation = require('../models/Conversation');
    
    const [totalAiMessages, conversationsWithAI] = await Promise.all([
      Message.countDocuments({
        senderType: 'bot',
        'automation.isAutomated': true,
        createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } // Último mês
      }),
      Conversation.countDocuments({
        userId: req.user._id,
        'automationSettings.aiEnabled': true
      })
    ]);

    res.json({
      success: true,
      stats: {
        ...config.usage,
        totalAiMessages,
        conversationsWithAI,
        efficiency: config.usage.totalMessages > 0 ? 
          ((config.usage.successfulResponses / config.usage.totalMessages) * 100).toFixed(1) : 0
      }
    });
  } catch (error) {
    console.error('Erro ao buscar estatísticas de IA:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/ai/prompts/reset
// @desc    Reset prompts to default
// @access  Private
router.post('/prompts/reset', async (req, res) => {
  try {
    const config = await AIConfig.findOne({ userId: req.user._id });
    
    if (!config) {
      return res.status(404).json({
        message: 'Configuração não encontrada',
        code: 'CONFIG_NOT_FOUND'
      });
    }

    // Reset prompts para padrão
    config.prompts = {
      welcome: `Olá! 👋 Sou a Megan, assistente virtual da empresa. 
Como posso te ajudar hoje? 
Estou aqui para esclarecer dúvidas e te conectar com nossa equipe! 😊`,
      qualification: `Que interessante! Para te ajudar da melhor forma, me conta:
• Qual seu principal interesse?
• Qual seria o prazo ideal para você?
• Tem algum orçamento em mente?`,
      scheduling: `Perfeito! Vou agendar uma conversa com nossa equipe comercial.
Qual horário funciona melhor para você:
🕘 Manhã (9h-12h)
🕐 Tarde (14h-17h)
Ou você prefere outro horário?`,
      unavailable: `No momento estou indisponível, mas sua mensagem é importante!
Nossa equipe retornará o contato em breve.
Obrigada pela paciência! 🙏`
    };

    await config.save();

    res.json({
      success: true,
      message: 'Prompts resetados para padrão',
      prompts: config.prompts
    });
  } catch (error) {
    console.error('Erro ao resetar prompts:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/ai/intents
// @desc    Get available intents and their descriptions
// @access  Private
router.get('/intents', (req, res) => {
  const intents = [
    {
      name: 'greeting',
      description: 'Cliente cumprimentando ou iniciando conversa',
      examples: ['Oi', 'Olá', 'Bom dia', 'Boa tarde']
    },
    {
      name: 'question',
      description: 'Cliente fazendo pergunta sobre produtos/serviços',
      examples: ['Como funciona?', 'Qual o preço?', 'Vocês fazem...?']
    },
    {
      name: 'interest',
      description: 'Cliente demonstrando interesse',
      examples: ['Tenho interesse', 'Quero saber mais', 'Me interessei']
    },
    {
      name: 'objection',
      description: 'Cliente com dúvidas ou objeções',
      examples: ['É muito caro', 'Não tenho certeza', 'Preciso pensar']
    },
    {
      name: 'ready_to_buy',
      description: 'Cliente pronto para comprar',
      examples: ['Quero contratar', 'Vamos fechar', 'Como faço para comprar?']
    },
    {
      name: 'scheduling',
      description: 'Cliente quer agendar reunião/call',
      examples: ['Vamos agendar', 'Quando podem me ligar?', 'Quero uma reunião']
    },
    {
      name: 'price_inquiry',
      description: 'Pergunta específica sobre preços',
      examples: ['Quanto custa?', 'Qual o valor?', 'Tem desconto?']
    },
    {
      name: 'complaint',
      description: 'Reclamação ou problema',
      examples: ['Não funcionou', 'Estou com problema', 'Quero cancelar']
    },
    {
      name: 'goodbye',
      description: 'Cliente se despedindo',
      examples: ['Tchau', 'Obrigado', 'Até mais', 'Falou']
    }
  ];

  res.json({
    success: true,
    intents
  });
});

module.exports = router;