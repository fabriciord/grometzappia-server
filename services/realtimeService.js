class RealtimeService {
  constructor() {
    this.io = null;
    this.userSockets = new Map(); // userId -> Set of socket IDs
    this.socketUsers = new Map(); // socket ID -> userId
    this.conversationRooms = new Map(); // conversationId -> Set of socket IDs
  }

  // Inicializar Socket.IO
  initialize(io) {
    this.io = io;
    console.log('🔌 Realtime service initialized');

    io.on('connection', (socket) => {
      console.log(`👤 User connected: ${socket.id}`);

      // Autenticação do socket
      socket.on('authenticate', async (data) => {
        try {
          const { token, userId } = data;
          
          // Validar token aqui se necessário
          if (userId) {
            this.addUserSocket(userId, socket.id);
            socket.userId = userId;
            
            // Emitir confirmação de autenticação
            socket.emit('authenticated', { success: true, userId });
            
            console.log(`✅ User authenticated: ${userId} (${socket.id})`);
          }
        } catch (error) {
          console.error('❌ Authentication error:', error);
          socket.emit('authentication_error', { message: 'Authentication failed' });
        }
      });

      // Entrar em sala de conversa
      socket.on('join_conversation', (conversationId) => {
        try {
          const room = `conversation_${conversationId}`;
          socket.join(room);
          this.addToConversationRoom(conversationId, socket.id);
          
          socket.emit('joined_conversation', { conversationId });
          
          console.log(`📱 Socket ${socket.id} joined conversation: ${conversationId}`);
          console.log(`📱 Room: ${room}`);
          console.log(`📱 Total clients in room:`, this.conversationRooms.get(conversationId)?.size || 0);
          console.log(`📱 UserId: ${socket.userId || 'not authenticated'}`);
        } catch (error) {
          console.error('❌ Error joining conversation:', error);
          socket.emit('error', { message: 'Failed to join conversation' });
        }
      });

      // Sair da sala de conversa
      socket.on('leave_conversation', (conversationId) => {
        try {
          socket.leave(`conversation_${conversationId}`);
          this.removeFromConversationRoom(conversationId, socket.id);
          
          socket.emit('left_conversation', { conversationId });
          console.log(`📱 Socket ${socket.id} left conversation: ${conversationId}`);
        } catch (error) {
          console.error('❌ Error leaving conversation:', error);
        }
      });

      // Indicar que está digitando
      socket.on('typing_start', (data) => {
        const { conversationId } = data;
        if (conversationId && socket.userId) {
          socket.to(`conversation_${conversationId}`).emit('user_typing', {
            conversationId,
            userId: socket.userId,
            isTyping: true
          });
        }
      });

      // Parar de digitar
      socket.on('typing_stop', (data) => {
        const { conversationId } = data;
        if (conversationId && socket.userId) {
          socket.to(`conversation_${conversationId}`).emit('user_typing', {
            conversationId,
            userId: socket.userId,
            isTyping: false
          });
        }
      });

      // Marcar mensagem como lida
      socket.on('mark_as_read', async (data) => {
        try {
          const { conversationId, messageId } = data;
          
          // Atualizar no banco de dados
          await this.markMessageAsRead(messageId, socket.userId);
          
          // Notificar outros usuários na conversa
          socket.to(`conversation_${conversationId}`).emit('message_read', {
            conversationId,
            messageId,
            readBy: socket.userId,
            readAt: new Date()
          });
        } catch (error) {
          console.error('❌ Error marking message as read:', error);
        }
      });

      // Solicitar transfer para humano
      socket.on('request_human_takeover', async (data) => {
        try {
          const { conversationId } = data;
          
          // Atualizar conversa para aguardando atendimento
          await this.requestHumanTakeover(conversationId);
          
          // Notificar equipe de atendimento
          this.notifySupport('human_takeover_request', {
            conversationId,
            requestedBy: socket.userId,
            timestamp: new Date()
          });
        } catch (error) {
          console.error('❌ Error requesting human takeover:', error);
        }
      });

      // Atribuir conversa para atendente
      socket.on('assign_conversation', async (data) => {
        try {
          const { conversationId, assignedTo } = data;
          
          // Atualizar no banco
          await this.assignConversation(conversationId, assignedTo);
          
          // Notificar todos na conversa
          this.io.to(`conversation_${conversationId}`).emit('conversation_assigned', {
            conversationId,
            assignedTo,
            assignedBy: socket.userId,
            timestamp: new Date()
          });
        } catch (error) {
          console.error('❌ Error assigning conversation:', error);
        }
      });

      // Desconexão
      socket.on('disconnect', () => {
        console.log(`👋 User disconnected: ${socket.id}`);
        
        if (socket.userId) {
          this.removeUserSocket(socket.userId, socket.id);
        }
        
        // Remover de todas as salas de conversa
        this.conversationRooms.forEach((sockets, conversationId) => {
          if (sockets.has(socket.id)) {
            this.removeFromConversationRoom(conversationId, socket.id);
          }
        });
        
        this.socketUsers.delete(socket.id);
      });
    });
  }

  // Gerenciar usuários conectados
  addUserSocket(userId, socketId) {
    if (!this.userSockets.has(userId)) {
      this.userSockets.set(userId, new Set());
    }
    this.userSockets.get(userId).add(socketId);
    this.socketUsers.set(socketId, userId);
  }

  removeUserSocket(userId, socketId) {
    if (this.userSockets.has(userId)) {
      this.userSockets.get(userId).delete(socketId);
      if (this.userSockets.get(userId).size === 0) {
        this.userSockets.delete(userId);
      }
    }
    this.socketUsers.delete(socketId);
  }

  // Gerenciar salas de conversa
  addToConversationRoom(conversationId, socketId) {
    if (!this.conversationRooms.has(conversationId)) {
      this.conversationRooms.set(conversationId, new Set());
    }
    this.conversationRooms.get(conversationId).add(socketId);
  }

  removeFromConversationRoom(conversationId, socketId) {
    if (this.conversationRooms.has(conversationId)) {
      this.conversationRooms.get(conversationId).delete(socketId);
      if (this.conversationRooms.get(conversationId).size === 0) {
        this.conversationRooms.delete(conversationId);
      }
    }
  }

  // Emitir nova mensagem para conversa
  emitNewMessage(conversationId, message) {
    if (this.io) {
      const room = `conversation_${conversationId}`;
      const payload = {
        conversationId,
        message,
        timestamp: new Date()
      };
      
      console.log(`📬 Emitting new_message to room: ${room}`);
      console.log(`📬 ConversationId: ${conversationId}`);
      console.log(`📬 Clients in room:`, this.conversationRooms.get(conversationId)?.size || 0);
      console.log(`📬 Message preview:`, message.content?.text?.substring(0, 50));
      
      this.io.to(room).emit('new_message', payload);
      
      console.log(`✅ new_message event emitted successfully`);
    } else {
      console.error('❌ Cannot emit new_message: IO not initialized');
    }
  }

  // Emitir atualização de status da conversa
  emitConversationUpdate(conversationId, update) {
    if (this.io) {
      this.io.to(`conversation_${conversationId}`).emit('conversation_updated', {
        conversationId,
        update,
        timestamp: new Date()
      });
    }
  }

  // Notificar usuário específico
  notifyUser(userId, event, data) {
    if (this.userSockets.has(userId)) {
      const userSocketIds = this.userSockets.get(userId);
      userSocketIds.forEach(socketId => {
        this.io.to(socketId).emit(event, data);
      });
    }
  }

  // Notificar equipe de suporte
  notifySupport(event, data) {
    if (this.io) {
      this.io.emit('support_notification', {
        event,
        data,
        timestamp: new Date()
      });
    }
  }

  // Broadcast para todos os usuários conectados
  broadcast(event, data) {
    if (this.io) {
      this.io.emit(event, data);
    }
  }

  // Marcar mensagem como lida no banco
  async markMessageAsRead(messageId, userId) {
    try {
      const Message = require('../models/Message');
      
      await Message.findByIdAndUpdate(messageId, {
        $addToSet: {
          readBy: {
            userId: userId,
            readAt: new Date()
          }
        }
      });
    } catch (error) {
      console.error('Error marking message as read:', error);
    }
  }

  // Solicitar transferência para atendimento humano
  async requestHumanTakeover(conversationId) {
    try {
      const Conversation = require('../models/Conversation');
      
      await Conversation.findByIdAndUpdate(conversationId, {
        status: 'waiting',
        'automationSettings.aiEnabled': false
      });
    } catch (error) {
      console.error('Error requesting human takeover:', error);
    }
  }

  // Atribuir conversa para atendente
  async assignConversation(conversationId, assignedTo) {
    try {
      const Conversation = require('../models/Conversation');
      
      await Conversation.findByIdAndUpdate(conversationId, {
        assignedTo: assignedTo,
        status: 'active'
      });
    } catch (error) {
      console.error('Error assigning conversation:', error);
    }
  }

  // Verificar se usuário está online
  isUserOnline(userId) {
    return this.userSockets.has(userId) && this.userSockets.get(userId).size > 0;
  }

  // Obter estatísticas de conexões
  getConnectionStats() {
    return {
      totalConnections: this.socketUsers.size,
      uniqueUsers: this.userSockets.size,
      activeConversations: this.conversationRooms.size,
      timestamp: new Date()
    };
  }
}

module.exports = new RealtimeService();