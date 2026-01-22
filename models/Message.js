const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  conversationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    index: true
  },
  whatsappConnectionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'WhatsAppConnection',
    required: true
  },
  // Direção da mensagem
  direction: {
    type: String,
    enum: ['inbound', 'outbound'],
    required: true
  },
  // Tipo de remetente
  senderType: {
    type: String,
    enum: ['contact', 'bot', 'human'],
    required: true
  },
  // Dados do WhatsApp
  whatsappData: {
    messageId: String,
    jid: String,
    participant: String,
    timestamp: Date,
    status: {
      type: String,
      enum: ['pending', 'sent', 'delivered', 'read', 'failed']
    }
  },
  // Conteúdo da mensagem
  content: {
    text: String,
    type: {
      type: String,
      enum: ['text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contact'],
      default: 'text'
    },
    // Para mensagens de mídia
    media: {
      url: String,
      mimetype: String,
      filename: String,
      caption: String,
      size: Number
    },
    // Para mensagens de localização
    location: {
      latitude: Number,
      longitude: Number,
      address: String
    },
    // Para contatos compartilhados
    contact: {
      name: String,
      phone: String,
      vcard: String
    }
  },
  // Processamento por IA
  aiProcessing: {
    processed: {
      type: Boolean,
      default: false
    },
    intent: String,
    entities: [String],
    sentiment: {
      type: String,
      enum: ['positive', 'neutral', 'negative']
    },
    confidence: Number,
    summary: String
  },
  // Automação
  automation: {
    triggeredFlow: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Flow'
    },
    flowStep: Number,
    isAutomated: {
      type: Boolean,
      default: false
    },
    responseGenerated: {
      type: Boolean,
      default: false
    }
  },
  // Metadata
  metadata: {
    platform: {
      type: String,
      default: 'whatsapp'
    },
    userAgent: String,
    deviceType: String,
    forwarded: Boolean,
    quoted: {
      messageId: String,
      content: String
    }
  },
  // Status de leitura interno
  readBy: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    readAt: {
      type: Date,
      default: Date.now
    }
  }],
  // Marcações especiais
  flags: {
    important: Boolean,
    flagged: Boolean,
    archived: Boolean
  }
}, {
  timestamps: true
});

// Índices para performance
messageSchema.index({ conversationId: 1, createdAt: -1 });
messageSchema.index({ whatsappConnectionId: 1, createdAt: -1 });
messageSchema.index({ direction: 1, senderType: 1 });
messageSchema.index({ 'whatsappData.messageId': 1 });
messageSchema.index({ 'aiProcessing.intent': 1 });

// Middleware para atualizar conversa após nova mensagem
messageSchema.post('save', async function() {
  try {
    const Conversation = mongoose.model('Conversation');
    await Conversation.findByIdAndUpdate(this.conversationId, {
      lastMessage: {
        content: this.content.text || `[${this.content.type}]`,
        timestamp: this.createdAt,
        fromBot: this.senderType === 'bot',
        messageType: this.content.type
      },
      $inc: {
        'statistics.messageCount': 1,
        [`statistics.${this.senderType}MessageCount`]: 1
      },
      [`statistics.last${this.senderType === 'contact' ? 'Human' : this.senderType.charAt(0).toUpperCase() + this.senderType.slice(1)}Activity`]: new Date()
    });
  } catch (error) {
    console.error('Error updating conversation after message:', error);
  }
});

module.exports = mongoose.model('Message', messageSchema);