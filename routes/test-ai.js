const express = require('express');
const messageService = require('../services/messageService');
const aiService = require('../services/aiService');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');
const Contact = require('../models/Contact');
const WhatsAppConnection = require('../models/WhatsAppConnection');
const router = express.Router();

// @route   POST /api/test/simulate-message
// @desc    Simulate receiving a WhatsApp message for testing
// @access  Private
router.post('/simulate-message', async (req, res) => {
  try {
    const { connectionId, phoneNumber, senderName, messageText } = req.body;

    if (!connectionId || !phoneNumber || !messageText) {
      return res.status(400).json({
        message: 'connectionId, phoneNumber e messageText são obrigatórios',
        code: 'MISSING_REQUIRED_FIELDS'
      });
    }

    // Verificar se a conexão existe e pertence ao usuário
    const connection = await WhatsAppConnection.findOne({
      _id: connectionId,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão WhatsApp não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    // Simular dados de mensagem do WhatsApp
    const simulatedMessage = {
      key: {
        id: 'SIM_' + Date.now(),
        remoteJid: phoneNumber + '@s.whatsapp.net',
        fromMe: false
      },
      message: {
        conversation: messageText
      },
      messageTimestamp: Math.floor(Date.now() / 1000),
      pushName: senderName || phoneNumber
    };

    // Processar mensagem usando o messageService
    const processedMessage = await messageService.processInboundMessage(
      connectionId,
      simulatedMessage
    );

    res.json({
      success: true,
      message: 'Mensagem simulada processada com sucesso',
      data: {
        messageId: processedMessage._id,
        conversationId: processedMessage.conversationId,
        processed: true,
        aiResponse: 'Resposta será enviada automaticamente se IA estiver habilitada'
      }
    });

  } catch (error) {
    console.error('Erro ao simular mensagem:', error);
    res.status(500).json({
      message: 'Erro ao processar mensagem simulada',
      code: 'SIMULATION_ERROR',
      error: error.message
    });
  }
});

// @route   POST /api/test/ai-response
// @desc    Test AI response generation
// @access  Private
router.post('/ai-response', async (req, res) => {
  try {
    const { messageText } = req.body;

    if (!messageText) {
      return res.status(400).json({
        message: 'messageText é obrigatório',
        code: 'MISSING_MESSAGE'
      });
    }

    // Criar contexto de teste
    const testContext = {
      messageCount: 1,
      stage: 'initial',
      lastMessages: [{
        content: { text: messageText, type: 'text' },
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
    const intent = await aiService.detectIntent(messageText, testContext);

    // Gerar resposta
    const response = await aiService.generateResponse(
      messageText, 
      intent, 
      testContext, 
      testContext.contact
    );

    res.json({
      success: true,
      input: messageText,
      analysis: intent,
      response: response,
      timestamp: new Date()
    });

  } catch (error) {
    console.error('Erro ao testar IA:', error);
    res.status(500).json({
      message: 'Erro ao testar resposta de IA',
      code: 'AI_TEST_ERROR',
      error: error.message
    });
  }
});

// @route   GET /api/test/conversations
// @desc    Get test conversations for debugging
// @access  Private
router.get('/conversations', async (req, res) => {
  try {
    const conversations = await Conversation.find({ userId: req.user._id })
      .populate('contactId', 'name phone')
      .sort({ updatedAt: -1 })
      .limit(10);

    const conversationsWithMessages = await Promise.all(
      conversations.map(async (conv) => {
        const messages = await Message.find({ conversationId: conv._id })
          .sort({ createdAt: -1 })
          .limit(5)
          .select('content direction senderType aiProcessing createdAt');
        
        return {
          ...conv.toObject(),
          recentMessages: messages.reverse() // Ordem cronológica
        };
      })
    );

    res.json({
      success: true,
      conversations: conversationsWithMessages,
      count: conversations.length
    });

  } catch (error) {
    console.error('Erro ao buscar conversas de teste:', error);
    res.status(500).json({
      message: 'Erro ao buscar conversas',
      code: 'CONVERSATIONS_ERROR'
    });
  }
});

// @route   DELETE /api/test/reset-data
// @desc    Reset all test data (conversations and messages)
// @access  Private
router.delete('/reset-data', async (req, res) => {
  try {
    // Deletar mensagens
    const deletedMessages = await Message.deleteMany({ 
      conversationId: { $in: await Conversation.find({ userId: req.user._id }).distinct('_id') }
    });

    // Deletar conversas
    const deletedConversations = await Conversation.deleteMany({ userId: req.user._id });

    // Deletar contatos criados automaticamente
    const deletedContacts = await Contact.deleteMany({ 
      userId: req.user._id,
      source: 'whatsapp_inbound'
    });

    res.json({
      success: true,
      message: 'Dados de teste resetados com sucesso',
      deleted: {
        messages: deletedMessages.deletedCount,
        conversations: deletedConversations.deletedCount,
        contacts: deletedContacts.deletedCount
      }
    });

  } catch (error) {
    console.error('Erro ao resetar dados:', error);
    res.status(500).json({
      message: 'Erro ao resetar dados de teste',
      code: 'RESET_ERROR'
    });
  }
});

// @route   GET /api/test/ai-status
// @desc    Check AI service status
// @access  Private
router.get('/ai-status', async (req, res) => {
  try {
    const hasOpenAI = !!process.env.OPENAI_API_KEY && aiService.openai;
    
    // Testar resposta simples
    const testResponse = await aiService.generateSimpleResponse(
      { name: 'greeting' },
      { name: 'Cliente Teste' },
      { assistant: { name: 'Megan' } }
    );

    res.json({
      success: true,
      status: {
        openaiConfigured: hasOpenAI,
        serviceAvailable: true,
        fallbackActive: !hasOpenAI,
        testResponse: testResponse.text
      }
    });

  } catch (error) {
    console.error('Erro ao verificar status da IA:', error);
    res.status(500).json({
      message: 'Erro ao verificar status da IA',
      code: 'AI_STATUS_ERROR'
    });
  }
});

module.exports = router;