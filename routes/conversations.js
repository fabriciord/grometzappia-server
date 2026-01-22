const express = require('express');
const messageService = require('../services/messageService');
const router = express.Router();

// @route   GET /api/conversations
// @desc    Get conversations for user
// @access  Private
router.get('/', async (req, res) => {
  try {
    const { connectionId, page = 1, limit = 20, status } = req.query;
    
    if (!connectionId) {
      return res.status(400).json({
        message: 'connectionId é obrigatório',
        code: 'MISSING_CONNECTION_ID'
      });
    }

    // Verificar se a conexão pertence ao usuário
    const WhatsAppConnection = require('../models/WhatsAppConnection');
    const connection = await WhatsAppConnection.findOne({
      _id: connectionId,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    const result = await messageService.getConversationsByConnection(
      connectionId,
      parseInt(page),
      parseInt(limit)
    );

    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    console.error('Erro ao buscar conversas:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/conversations/:id
// @desc    Get specific conversation
// @access  Private
router.get('/:id', async (req, res) => {
  try {
    const Conversation = require('../models/Conversation');
    
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      userId: req.user._id
    }).populate('contactId', 'name phone email avatar tags');

    if (!conversation) {
      return res.status(404).json({
        message: 'Conversa não encontrada',
        code: 'CONVERSATION_NOT_FOUND'
      });
    }

    res.json({
      success: true,
      conversation
    });
  } catch (error) {
    console.error('Erro ao buscar conversa:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/conversations/:id/messages
// @desc    Get messages from conversation
// @access  Private
router.get('/:id/messages', async (req, res) => {
  try {
    const { page = 1, limit = 50 } = req.query;
    
    // Verificar se a conversa pertence ao usuário
    const Conversation = require('../models/Conversation');
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!conversation) {
      return res.status(404).json({
        message: 'Conversa não encontrada',
        code: 'CONVERSATION_NOT_FOUND'
      });
    }

    const result = await messageService.getMessagesByConversation(
      req.params.id,
      parseInt(page),
      parseInt(limit)
    );

    res.json({
      success: true,
      ...result
    });
  } catch (error) {
    console.error('Erro ao buscar mensagens:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/conversations/:id/messages
// @desc    Send message to conversation
// @access  Private
router.post('/:id/messages', async (req, res) => {
  try {
    const { message, type = 'text' } = req.body;

    if (!message) {
      return res.status(400).json({
        message: 'Mensagem é obrigatória',
        code: 'MESSAGE_REQUIRED'
      });
    }

    // Verificar se a conversa pertence ao usuário
    const Conversation = require('../models/Conversation');
    const conversation = await Conversation.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!conversation) {
      return res.status(404).json({
        message: 'Conversa não encontrada',
        code: 'CONVERSATION_NOT_FOUND'
      });
    }

    // Verificar se WhatsApp está conectado (normaliza para string)
    const whatsappService = require('../services/whatsappService');
    if (!whatsappService.isConnected(conversation.whatsappConnectionId?.toString())) {
      return res.status(400).json({
        message: 'WhatsApp não conectado',
        code: 'WHATSAPP_NOT_CONNECTED'
      });
    }

    try {
      // Enviar mensagem via WhatsApp
      const result = await whatsappService.sendMessage(
        conversation.whatsappConnectionId.toString(),
        conversation.contactJid,
        message
      );

      // Criar registro da mensagem no banco
      const Message = require('../models/Message');
      const messageRecord = new Message({
        conversationId: conversation._id,
        whatsappConnectionId: conversation.whatsappConnectionId,
        direction: 'outbound',
        senderType: 'human',
        whatsappData: {
          messageId: result.key?.id || Date.now().toString(),
          jid: conversation.contactJid,
          timestamp: new Date(),
          status: 'sent'
        },
        content: {
          type: type,
          text: message
        }
      });

      await messageRecord.save();

      // Emitir eventos em tempo real
      try {
        const realtimeService = require('../services/realtimeService');
        // Para a sala da conversa (chat aberto)
        realtimeService.emitNewMessage(conversation._id, messageRecord);
        // Notificar lista de conversas do usuário
        const userId = String(conversation.userId);
        if (userId) {
          realtimeService.notifyUser(userId, 'conversations_updated', {
            connectionId: String(conversation.whatsappConnectionId),
            conversationId: String(conversation._id),
            lastMessage: {
              content: messageRecord.content?.text || '',
              timestamp: messageRecord.createdAt || new Date(),
              fromBot: false,
              messageType: messageRecord.content?.type || 'text'
            }
          });
        }
      } catch (e) {
        console.warn('⚠️  Failed to emit realtime events for human message:', e?.message || e);
      }

      res.json({
        success: true,
        message: 'Mensagem enviada com sucesso',
        messageId: messageRecord._id,
        whatsappMessageId: result.key?.id
      });
    } catch (sendError) {
      console.error('Error sending message:', sendError);
      res.status(500).json({
        message: 'Erro ao enviar mensagem',
        code: 'MESSAGE_SEND_ERROR'
      });
    }
  } catch (error) {
    console.error('Erro ao processar envio de mensagem:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/conversations/:id
// @desc    Update conversation settings
// @access  Private
router.put('/:id', async (req, res) => {
  try {
    const updates = req.body;
    const allowedUpdates = ['status', 'assignedTo', 'tags', 'notes', 'automationSettings'];
    
    // Filtrar apenas campos permitidos
    const filteredUpdates = {};
    Object.keys(updates).forEach(key => {
      if (allowedUpdates.includes(key)) {
        filteredUpdates[key] = updates[key];
      }
    });

    const Conversation = require('../models/Conversation');
    const conversation = await Conversation.findOneAndUpdate(
      {
        _id: req.params.id,
        userId: req.user._id
      },
      filteredUpdates,
      { new: true }
    ).populate('contactId', 'name phone email avatar');

    if (!conversation) {
      return res.status(404).json({
        message: 'Conversa não encontrada',
        code: 'CONVERSATION_NOT_FOUND'
      });
    }

    res.json({
      success: true,
      conversation
    });
  } catch (error) {
    console.error('Erro ao atualizar conversa:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/conversations/stats
// @desc    Get conversation statistics
// @access  Private
router.get('/stats/summary', async (req, res) => {
  try {
    const { connectionId, period = '7d' } = req.query;
    
    if (!connectionId) {
      return res.status(400).json({
        message: 'connectionId é obrigatório',
        code: 'MISSING_CONNECTION_ID'
      });
    }

    // Calcular período
    const now = new Date();
    const startDate = new Date();
    
    switch (period) {
      case '1d':
        startDate.setDate(now.getDate() - 1);
        break;
      case '7d':
        startDate.setDate(now.getDate() - 7);
        break;
      case '30d':
        startDate.setDate(now.getDate() - 30);
        break;
      default:
        startDate.setDate(now.getDate() - 7);
    }

    const Conversation = require('../models/Conversation');
    const Message = require('../models/Message');

    // Estatísticas de conversas
    const [totalConversations, activeConversations, newConversations] = await Promise.all([
      Conversation.countDocuments({ whatsappConnectionId: connectionId }),
      Conversation.countDocuments({ whatsappConnectionId: connectionId, status: 'active' }),
      Conversation.countDocuments({ 
        whatsappConnectionId: connectionId, 
        createdAt: { $gte: startDate } 
      })
    ]);

    // Estatísticas de mensagens
    const [totalMessages, inboundMessages, outboundMessages] = await Promise.all([
      Message.countDocuments({ 
        whatsappConnectionId: connectionId,
        createdAt: { $gte: startDate }
      }),
      Message.countDocuments({ 
        whatsappConnectionId: connectionId,
        direction: 'inbound',
        createdAt: { $gte: startDate }
      }),
      Message.countDocuments({ 
        whatsappConnectionId: connectionId,
        direction: 'outbound',
        createdAt: { $gte: startDate }
      })
    ]);

    res.json({
      success: true,
      stats: {
        period,
        conversations: {
          total: totalConversations,
          active: activeConversations,
          new: newConversations
        },
        messages: {
          total: totalMessages,
          inbound: inboundMessages,
          outbound: outboundMessages,
          responseRate: inboundMessages > 0 ? ((outboundMessages / inboundMessages) * 100).toFixed(1) : 0
        }
      }
    });
  } catch (error) {
    console.error('Erro ao buscar estatísticas das conversas:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/conversations/:id/messages/:messageId/read
// @desc    Mark message as read
// @access  Private
router.post('/:id/messages/:messageId/read', async (req, res) => {
  try {
    const { id, messageId } = req.params;
    const userId = req.user._id;

    const Message = require('../models/Message');
    const message = await Message.findById(messageId);
    
    if (!message || message.conversationId.toString() !== id) {
      return res.status(404).json({
        success: false,
        message: 'Mensagem não encontrada'
      });
    }

    // Update message status
    await Message.findByIdAndUpdate(messageId, {
      'whatsappData.status': 'read',
      readBy: userId,
      readAt: new Date()
    });

    // Emit real-time event
    const realtimeService = require('../services/realtimeService');
    if (realtimeService.io) {
      realtimeService.io.to(`conversation:${id}`).emit('message_read', {
        conversationId: id,
        messageId,
        readBy: userId
      });
    }

    res.json({
      success: true,
      message: 'Mensagem marcada como lida'
    });

  } catch (error) {
    console.error('Error marking message as read:', error);
    res.status(500).json({
      success: false,
      message: 'Erro ao marcar mensagem como lida'
    });
  }
});

// @route   POST /api/conversations/:id/takeover
// @desc    Take over conversation from bot
// @access  Private
router.post('/:id/takeover', async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user._id;

    const Conversation = require('../models/Conversation');
    const conversation = await Conversation.findOneAndUpdate(
      { _id: id, userId: req.user._id },
      {
        status: 'active',
        assignedTo: userId,
        'automationSettings.enabled': false,
        'automationSettings.aiEnabled': false,
        'statistics.lastHumanActivity': new Date(),
        updatedAt: new Date()
      },
      { new: true }
    );

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversa não encontrada'
      });
    }

    // Emit real-time event
    const realtimeService = require('../services/realtimeService');
    if (realtimeService.io) {
      realtimeService.io.to(`conversation:${id}`).emit('conversation_taken_over', {
        conversationId: id,
        takenBy: userId
      });
    }

    res.json({
      success: true,
      message: 'Conversa assumida com sucesso',
      conversation
    });

  } catch (error) {
    console.error('Error taking over conversation:', error);
    res.status(500).json({
      success: false,
      message: 'Erro ao assumir conversa'
    });
  }
});

// @route   POST /api/conversations/:id/assign
// @desc    Assign conversation to agent
// @access  Private
router.post('/:id/assign', async (req, res) => {
  try {
    const { id } = req.params;
    const { agentId } = req.body;

    if (!agentId) {
      return res.status(400).json({
        success: false,
        message: 'ID do agente é obrigatório'
      });
    }

    const Conversation = require('../models/Conversation');
    const conversation = await Conversation.findOneAndUpdate(
      { _id: id, userId: req.user._id },
      {
        assignedTo: agentId,
        status: 'active',
        updatedAt: new Date()
      },
      { new: true }
    );

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: 'Conversa não encontrada'
      });
    }

    // Emit real-time event
    const realtimeService = require('../services/realtimeService');
    if (realtimeService.io) {
      realtimeService.io.to(`conversation:${id}`).emit('conversation_assigned', {
        conversationId: id,
        agentId
      });
    }

    res.json({
      success: true,
      message: 'Conversa atribuída com sucesso',
      conversation
    });

  } catch (error) {
    console.error('Error assigning conversation:', error);
    res.status(500).json({
      success: false,
      message: 'Erro ao atribuir conversa'
    });
  }
});

module.exports = router;