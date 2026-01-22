const mongoose = require('mongoose');

const contactSchema = new mongoose.Schema({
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
  phone: {
    type: String,
    required: true,
    trim: true
  },
  name: {
    type: String,
    trim: true
  },
  email: {
    type: String,
    trim: true,
    lowercase: true
  },
  avatar: String,
  tags: [{
    name: String,
    color: String
  }],
  customFields: {
    type: Map,
    of: String
  },
  status: {
    type: String,
    enum: ['lead', 'prospect', 'customer', 'blocked'],
    default: 'lead'
  },
  stage: {
    type: String,
    enum: ['cold', 'warm', 'hot', 'negotiation', 'closed-won', 'closed-lost'],
    default: 'cold'
  },
  source: {
    type: String,
    enum: ['manual', 'import', 'whatsapp', 'campaign', 'api'],
    default: 'whatsapp'
  },
  lastMessage: {
    content: String,
    timestamp: Date,
    type: {
      type: String,
      enum: ['incoming', 'outgoing']
    }
  },
  lastSeen: Date,
  isOnline: {
    type: Boolean,
    default: false
  },
  notes: [{
    content: String,
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    createdAt: {
      type: Date,
      default: Date.now
    }
  }],
  segments: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Segment'
  }],
  campaigns: [{
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign'
    },
    status: {
      type: String,
      enum: ['pending', 'sent', 'delivered', 'read', 'replied', 'failed'],
      default: 'pending'
    },
    sentAt: Date,
    deliveredAt: Date,
    readAt: Date,
    repliedAt: Date
  }],
  flows: [{
    flowId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Flow'
    },
    status: {
      type: String,
      enum: ['active', 'paused', 'completed', 'failed'],
      default: 'active'
    },
    currentStep: Number,
    startedAt: {
      type: Date,
      default: Date.now
    },
    completedAt: Date,
    variables: {
      type: Map,
      of: String
    }
  }],
  aiInteractions: [{
    question: String,
    answer: String,
    timestamp: {
      type: Date,
      default: Date.now
    },
    tokensUsed: Number
  }],
  statistics: {
    messagesReceived: {
      type: Number,
      default: 0
    },
    messagesSent: {
      type: Number,
      default: 0
    },
    conversationsCount: {
      type: Number,
      default: 0
    },
    averageResponseTime: Number, // in minutes
    lastInteraction: Date,
    firstInteraction: Date
  },
  preferences: {
    language: {
      type: String,
      default: 'pt-BR'
    },
    timezone: {
      type: String,
      default: 'America/Sao_Paulo'
    },
    optOut: {
      marketing: {
        type: Boolean,
        default: false
      },
      notifications: {
        type: Boolean,
        default: false
      }
    }
  }
}, {
  timestamps: true
});

// Indexes for better performance
contactSchema.index({ userId: 1, phone: 1 }, { unique: true });
contactSchema.index({ whatsappConnectionId: 1 });
contactSchema.index({ status: 1 });
contactSchema.index({ stage: 1 });
contactSchema.index({ 'tags.name': 1 });
contactSchema.index({ createdAt: -1 });

// Virtual for full name
contactSchema.virtual('fullName').get(function() {
  return this.name || this.phone;
});

// Methods
contactSchema.methods.addNote = function(content, userId) {
  this.notes.push({
    content,
    createdBy: userId,
    createdAt: new Date()
  });
  return this.save();
};

contactSchema.methods.addTag = function(name, color = '#3B82F6') {
  const existingTag = this.tags.find(tag => tag.name === name);
  if (!existingTag) {
    this.tags.push({ name, color });
    return this.save();
  }
  return Promise.resolve(this);
};

contactSchema.methods.removeTag = function(tagName) {
  this.tags = this.tags.filter(tag => tag.name !== tagName);
  return this.save();
};

contactSchema.methods.updateStage = function(newStage) {
  const validStages = ['cold', 'warm', 'hot', 'negotiation', 'closed-won', 'closed-lost'];
  if (validStages.includes(newStage)) {
    this.stage = newStage;
    return this.save();
  }
  throw new Error('Invalid stage');
};

contactSchema.methods.updateStatistics = function(type, value = 1) {
  const now = new Date();
  
  switch (type) {
    case 'messageReceived':
      this.statistics.messagesReceived += value;
      break;
    case 'messageSent':
      this.statistics.messagesSent += value;
      break;
    case 'conversation':
      this.statistics.conversationsCount += value;
      break;
  }
  
  this.statistics.lastInteraction = now;
  
  if (!this.statistics.firstInteraction) {
    this.statistics.firstInteraction = now;
  }
  
  return this.save();
};

contactSchema.methods.getEngagementScore = function() {
  const now = new Date();
  const daysSinceFirst = this.statistics.firstInteraction 
    ? (now - this.statistics.firstInteraction) / (1000 * 60 * 60 * 24)
    : 1;
  
  const messageFrequency = (this.statistics.messagesReceived + this.statistics.messagesSent) / daysSinceFirst;
  const conversationFrequency = this.statistics.conversationsCount / daysSinceFirst;
  
  // Calculate engagement score (0-100)
  let score = 0;
  score += Math.min(messageFrequency * 10, 40); // Max 40 points for message frequency
  score += Math.min(conversationFrequency * 20, 30); // Max 30 points for conversation frequency
  
  // Recency bonus
  const daysSinceLastInteraction = this.statistics.lastInteraction
    ? (now - this.statistics.lastInteraction) / (1000 * 60 * 60 * 24)
    : 999;
  
  if (daysSinceLastInteraction < 1) score += 30;
  else if (daysSinceLastInteraction < 7) score += 20;
  else if (daysSinceLastInteraction < 30) score += 10;
  
  return Math.round(Math.min(score, 100));
};

module.exports = mongoose.model('Contact', contactSchema);