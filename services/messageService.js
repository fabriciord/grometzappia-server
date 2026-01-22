const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Contact = require('../models/Contact');

class MessageService {
  constructor() {
    this.messageHandlers = new Map();
  }

  // Registrar handler para tipo de mensagem
  registerHandler(messageType, handler) {
    this.messageHandlers.set(messageType, handler);
  }

  // Processar mensagem recebida do WhatsApp
  async processInboundMessage(connectionId, messageData) {
    try {
      console.log(`📥 Processing inbound message from ${messageData.key.remoteJid}`);
      console.log(`🔑 Connection ID: ${connectionId}`);
      console.log(`📦 Message data keys:`, Object.keys(messageData));
      
      // Extrair dados da mensagem
      const messageInfo = this.extractMessageInfo(messageData);
      
      // Buscar conexão WhatsApp para obter userId (necessário antes de criar contato)
      const WhatsAppConnection = require('../models/WhatsAppConnection');
      const connection = await WhatsAppConnection.findById(connectionId);
      
      if (!connection) {
        throw new Error('WhatsApp connection not found');
      }
      
      // 1. PRIMEIRO: Buscar ou criar contato
      const contact = await this.findOrCreateContact(
        connection.userId,
        messageInfo.senderPhone,
        messageInfo.senderName,
        connectionId // ✅ Passar connectionId para o contato
      );
      
      console.log(`👤 Contact resolved: ${contact._id} (${contact.phone})`);
      
      // 2. DEPOIS: Buscar ou criar conversa (já com contactId)
      const conversation = await this.findOrCreateConversation(
        connectionId, 
        messageInfo.senderJid,
        messageInfo.senderPhone,
        contact._id // Passar contactId para a conversa
      );
      
      // Criar registro da mensagem
      const message = await this.createMessage({
        conversationId: conversation._id,
        whatsappConnectionId: connectionId,
        direction: 'inbound',
        senderType: 'contact',
        whatsappData: {
          messageId: messageData.key.id,
          jid: messageData.key.remoteJid,
          participant: messageData.key.participant,
          timestamp: new Date(messageData.messageTimestamp * 1000)
        },
        content: messageInfo.content
      });
      
      // Processar com IA (se habilitado)
      if (conversation.automationSettings?.aiEnabled) {
        await this.processWithAI(message, conversation);
      }
      
      // Executar handlers específicos do tipo de mensagem
      const handler = this.messageHandlers.get(messageInfo.content.type);
      if (handler) {
        await handler(message, conversation, contact);
      }
      
      // Emitir evento para websocket (tempo real)
      this.emitMessageEvent('new_message', {
        conversationId: conversation._id,
        message: message,
        contact: contact
      });

      // Notificar o usuário para atualizar a lista de conversas (tela de conversas)
      try {
        const realtimeService = require('./realtimeService');
        // Recuperar userId a partir da conexão usada no início
        const WhatsAppConnection = require('../models/WhatsAppConnection');
        const conn = await WhatsAppConnection.findById(connectionId);
        if (conn?.userId) {
          realtimeService.notifyUser(String(conn.userId), 'conversations_updated', {
            connectionId: String(connectionId),
            conversationId: String(conversation._id),
            lastMessage: {
              content: message.content?.text || `[${message.content?.type || 'text'}]`,
              timestamp: message.createdAt || new Date(),
              fromBot: false,
              messageType: message.content?.type || 'text'
            }
          });
        }
      } catch (e) {
        console.warn('⚠️  Error notifying user about conversations update:', e?.message || e);
      }
      
      console.log(`✅ Message processed successfully: ${message._id}`);
      return message;
      
    } catch (error) {
      console.error('❌ Error processing inbound message:', error);
      throw error;
    }
  }

  // Extrair informações da mensagem do WhatsApp
  extractMessageInfo(messageData) {
    console.log('🔍 Extracting message info from:', JSON.stringify(messageData, null, 2));
    
    const message = messageData.message;
    const senderJid = messageData.key.remoteJid;
    
    // Se for LID (@lid), usar remoteJidAlt para pegar o número real
    let realJid = senderJid;
    if (messageData.key.remoteJidAlt && senderJid.includes('@lid')) {
      realJid = messageData.key.remoteJidAlt;
      console.log(`🔄 LID detected, using remoteJidAlt: ${realJid}`);
    }
    
    const senderPhone = realJid.split('@')[0];
    const senderName = messageData.pushName || senderPhone;
    
    console.log(`📝 Extracted: JID=${senderJid}, RealJID=${realJid}, Phone=${senderPhone}, Name=${senderName}`);
    
    let content = {
      type: 'text',
      text: ''
    };
    
    // Processar diferentes tipos de mensagem
    if (message?.conversation) {
      content.text = message.conversation;
      console.log(`💬 Message type: conversation, text="${content.text}"`);
    } else if (message?.extendedTextMessage) {
      content.text = message.extendedTextMessage.text;
    } else if (message?.imageMessage) {
      content.type = 'image';
      content.text = message.imageMessage.caption || '';
      content.media = {
        mimetype: message.imageMessage.mimetype,
        caption: message.imageMessage.caption
      };
    } else if (message?.audioMessage) {
      content.type = 'audio';
      content.media = {
        mimetype: message.audioMessage.mimetype,
        duration: message.audioMessage.seconds
      };
    } else if (message?.videoMessage) {
      content.type = 'video';
      content.text = message.videoMessage.caption || '';
      content.media = {
        mimetype: message.videoMessage.mimetype,
        caption: message.videoMessage.caption
      };
    } else if (message?.documentMessage) {
      content.type = 'document';
      content.media = {
        filename: message.documentMessage.fileName,
        mimetype: message.documentMessage.mimetype
      };
    } else if (message?.locationMessage) {
      content.type = 'location';
      content.location = {
        latitude: message.locationMessage.degreesLatitude,
        longitude: message.locationMessage.degreesLongitude,
        address: message.locationMessage.address
      };
    } else if (message?.contactMessage) {
      content.type = 'contact';
      content.contact = {
        name: message.contactMessage.displayName,
        vcard: message.contactMessage.vcard
      };
    } else if (message?.stickerMessage) {
      content.type = 'sticker';
    }
    
    console.log(`✅ Message info extracted:`, { senderJid, realJid, senderPhone, senderName, contentType: content.type, hasText: !!content.text });
    
    return {
      senderJid: realJid, // Retornar o JID real (não o LID)
      senderPhone,
      senderName,
      content
    };
  }

  // Buscar ou criar conversa
  async findOrCreateConversation(connectionId, contactJid, contactPhone, contactId) {
    try {
      // Buscar conversa existente
      let conversation = await Conversation.findOne({
        whatsappConnectionId: connectionId,
        contactJid: contactJid
      });
      
      if (!conversation) {
        // Buscar conexão WhatsApp para obter userId
        const WhatsAppConnection = require('../models/WhatsAppConnection');
        const connection = await WhatsAppConnection.findById(connectionId);
        
        if (!connection) {
          throw new Error('WhatsApp connection not found');
        }
        
        // Criar nova conversa (agora com contactId preenchido)
        conversation = new Conversation({
          userId: connection.userId,
          whatsappConnectionId: connectionId,
          contactId: contactId, // ✅ Agora passamos o contactId correto
          contactPhone: contactPhone,
          contactJid: contactJid,
          status: 'active',
          automationSettings: {
            enabled: true,
            aiEnabled: true
          }
        });
        
        await conversation.save();
        console.log(`📝 New conversation created: ${conversation._id} for contact ${contactId}`);
      }
      
      return conversation;
    } catch (error) {
      console.error('Error finding/creating conversation:', error);
      throw error;
    }
  }

  // Buscar ou criar contato
  async findOrCreateContact(userId, phone, name, whatsappConnectionId = null) {
    try {
      // Buscar contato existente
      let contact = await Contact.findOne({
        userId: userId,
        phone: phone
      });
      
      if (!contact) {
        // Criar novo contato conforme schema do modelo
        contact = new Contact({
          userId: userId,
          whatsappConnectionId: whatsappConnectionId, // ✅ Campo obrigatório
          name: name || phone,
          phone: phone,
          email: '',
          tags: [{ name: 'whatsapp', color: '#25D366' }], // ✅ Array de objetos
          source: 'whatsapp', // ✅ Valor válido do enum
          status: 'lead' // ✅ Valor válido do enum
        });
        
        await contact.save();
        console.log(`👤 New contact created: ${contact._id} (${phone})`);
        
        // Atualizar conversa com contactId
        await Conversation.updateOne(
          { userId: userId, contactPhone: phone },
          { contactId: contact._id }
        );
      }
      
      return contact;
    } catch (error) {
      console.error('Error finding/creating contact:', error);
      throw error;
    }
  }

  // Criar mensagem no banco
  async createMessage(messageData) {
    try {
      const message = new Message(messageData);
      await message.save();
      return message;
    } catch (error) {
      console.error('Error creating message:', error);
      throw error;
    }
  }

  // Processar mensagem com IA
  async processWithAI(message, conversation) {
    try {
      console.log(`🤖 Processing message with AI: ${message._id}`);
      console.log(`📊 Conversation AI settings:`, {
        enabled: conversation.automationSettings?.enabled,
        aiEnabled: conversation.automationSettings?.aiEnabled,
        conversationId: conversation._id
      });
      
      // Importar AI service
      const aiService = require('./aiService');
      
      // Buscar contato da conversa
      const contact = await this.findOrCreateContact(
        conversation.userId,
        conversation.contactPhone,
        conversation.contactId?.name,
        conversation.whatsappConnectionId // ✅ Passar whatsappConnectionId
      );
      
      console.log(`👤 Contact found/created: ${contact._id} (${contact.phone})`);
      
      // Processar mensagem com IA
      const response = await aiService.processMessage(message, conversation, contact);
      
      console.log(`💬 AI Response:`, response ? {
        intent: response.intent,
        text: response.text?.substring(0, 50) + '...',
        confidence: response.confidence
      } : 'null');
      
      // Se IA gerou resposta e deve responder automaticamente
      if (response && aiService.shouldAutoRespond(conversation, { name: response.intent })) {
        console.log(`✅ Scheduling auto-response with delay...`);
        // Adicionar delay humano (1-3 segundos)
        const delay = Math.random() * 2000 + 1000;
        setTimeout(async () => {
          try {
            console.log(`📤 Sending auto-response now...`);
            await aiService.sendAutoResponse(conversation._id, response);
          } catch (error) {
            console.error('❌ Error sending auto response:', error);
          }
        }, delay);
      } else {
        console.log(`⏭️  Auto-response skipped:`, {
          hasResponse: !!response,
          shouldRespond: response ? aiService.shouldAutoRespond(conversation, { name: response.intent }) : false
        });
      }
      
    } catch (error) {
      console.error('❌ Error processing with AI:', error);
    }
  }

  // Emitir evento para websocket
  emitMessageEvent(event, data) {
    try {
      const realtimeService = require('./realtimeService');
      
      switch (event) {
        case 'new_message':
          realtimeService.emitNewMessage(data.conversationId, data.message);
          break;
        case 'conversation_updated':
          realtimeService.emitConversationUpdate(data.conversationId, data);
          break;
        default:
          console.log(`🔔 Event emitted: ${event}`, data.conversationId);
      }
    } catch (error) {
      console.error('Error emitting message event:', error);
    }
  }

  // Buscar conversas por conexão WhatsApp
  async getConversationsByConnection(connectionId, page = 1, limit = 20) {
    try {
      const skip = (page - 1) * limit;
      
      const conversations = await Conversation.find({
        whatsappConnectionId: connectionId
      })
      .populate('contactId', 'name phone email avatar')
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(limit);
      
      const total = await Conversation.countDocuments({
        whatsappConnectionId: connectionId
      });
      
      return {
        conversations,
        pagination: {
          current: page,
          pages: Math.ceil(total / limit),
          total
        }
      };
    } catch (error) {
      console.error('Error fetching conversations:', error);
      throw error;
    }
  }

  // Buscar mensagens de uma conversa
  async getMessagesByConversation(conversationId, page = 1, limit = 50) {
    try {
      const skip = (page - 1) * limit;
      
      const messages = await Message.find({
        conversationId: conversationId
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
      
      const total = await Message.countDocuments({
        conversationId: conversationId
      });
      
      return {
        messages: messages.reverse(), // Ordem cronológica
        pagination: {
          current: page,
          pages: Math.ceil(total / limit),
          total
        }
      };
    } catch (error) {
      console.error('Error fetching messages:', error);
      throw error;
    }
  }
}

module.exports = new MessageService();