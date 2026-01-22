const mongoose = require('mongoose');

const conversationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  whatsappConnectionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'WhatsAppConnection',
    required: true
  },
  contactId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Contact',
    required: true
  },
  // Número do contato (para busca rápida)
  contactPhone: {
    type: String,
    required: true,
    index: true
  },
  // WhatsApp JID do contato
  contactJid: {
    type: String,
    required: true,
    index: true
  },
  // Status da conversa
  status: {
    type: String,
    enum: ['active', 'closed', 'waiting', 'bot_active'],
    default: 'active'
  },
  // Última mensagem
  lastMessage: {
    content: String,
    timestamp: Date,
    fromBot: Boolean,
    messageType: String
  },
  // Atribuição para atendente
  assignedTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  // Etiquetas/Tags
  tags: [{
    type: String
  }],
  // Notas internas
  notes: String,
  // Metadata adicional
  metadata: {
    leadSource: String,
    utm_source: String,
    utm_medium: String,
    utm_campaign: String,
    customFields: Object
  },
  // Configurações de automação
  automationSettings: {
    enabled: {
      type: Boolean,
      default: true
    },
    aiEnabled: {
      type: Boolean,
      default: true
    },
    flowId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Flow'
    },
    currentFlowStep: Number
  },
  // Estatísticas
  statistics: {
    messageCount: {
      type: Number,
      default: 0
    },
    botMessageCount: {
      type: Number,
      default: 0
    },
    humanMessageCount: {
      type: Number,
      default: 0
    },
    avgResponseTime: Number,
    lastBotActivity: Date,
    lastHumanActivity: Date
  }
}, {
  timestamps: true
});

// Índices compostos para performance
conversationSchema.index({ userId: 1, whatsappConnectionId: 1 });
conversationSchema.index({ contactPhone: 1, whatsappConnectionId: 1 });
conversationSchema.index({ contactJid: 1, whatsappConnectionId: 1 });
conversationSchema.index({ status: 1, updatedAt: -1 });

module.exports = mongoose.model('Conversation', conversationSchema);