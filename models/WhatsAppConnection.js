const mongoose = require('mongoose');

const whatsappConnectionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  phone: {
    type: String,
    required: true,
    trim: true
  },
  status: {
    type: String,
    enum: ['disconnected', 'connecting', 'connected', 'error'],
    default: 'disconnected'
  },
  qrCode: {
    type: String,
    default: null
  },
  sessionData: {
    type: Object,
    default: {}
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastConnection: Date,
  connectionAttempts: {
    type: Number,
    default: 0
  },
  profile: {
    name: String,
    avatar: String,
    about: String
  },
  settings: {
    autoReply: {
      enabled: {
        type: Boolean,
        default: false
      },
      message: {
        type: String,
        default: 'Obrigado pela mensagem! Em breve entraremos em contato.'
      }
    },
    businessHours: {
      enabled: {
        type: Boolean,
        default: false
      },
      schedule: {
        monday: { 
          start: { type: String, default: '09:00' }, 
          end: { type: String, default: '18:00' }, 
          enabled: { type: Boolean, default: true } 
        },
        tuesday: { 
          start: { type: String, default: '09:00' }, 
          end: { type: String, default: '18:00' }, 
          enabled: { type: Boolean, default: true } 
        },
        wednesday: { 
          start: { type: String, default: '09:00' }, 
          end: { type: String, default: '18:00' }, 
          enabled: { type: Boolean, default: true } 
        },
        thursday: { 
          start: { type: String, default: '09:00' }, 
          end: { type: String, default: '18:00' }, 
          enabled: { type: Boolean, default: true } 
        },
        friday: { 
          start: { type: String, default: '09:00' }, 
          end: { type: String, default: '18:00' }, 
          enabled: { type: Boolean, default: true } 
        },
        saturday: { 
          start: { type: String, default: '09:00' }, 
          end: { type: String, default: '12:00' }, 
          enabled: { type: Boolean, default: false } 
        },
        sunday: { 
          start: { type: String, default: '09:00' }, 
          end: { type: String, default: '12:00' }, 
          enabled: { type: Boolean, default: false } 
        }
      }
    },
    welcomeMessage: {
      enabled: {
        type: Boolean,
        default: false
      },
      message: {
        type: String,
        default: 'Olá! Seja bem-vindo(a)!'
      }
    }
  },
  webhook: {
    url: String,
    events: [{
      type: String,
      enum: ['message', 'status', 'presence']
    }],
    enabled: {
      type: Boolean,
      default: false
    }
  },
  statistics: {
    messagesSent: {
      type: Number,
      default: 0
    },
    messagesReceived: {
      type: Number,
      default: 0
    },
    conversationsStarted: {
      type: Number,
      default: 0
    },
    lastActivity: Date
  }
}, {
  timestamps: true
});

// Index for faster queries
whatsappConnectionSchema.index({ userId: 1, phone: 1 });
whatsappConnectionSchema.index({ status: 1 });

// Methods
whatsappConnectionSchema.methods.updateStatistics = function(type) {
  const updates = {};
  
  switch (type) {
    case 'messageSent':
      updates.messagesSent = (this.statistics.messagesSent || 0) + 1;
      break;
    case 'messageReceived':
      updates.messagesReceived = (this.statistics.messagesReceived || 0) + 1;
      break;
    case 'conversationStarted':
      updates.conversationsStarted = (this.statistics.conversationsStarted || 0) + 1;
      break;
  }
  
  updates.lastActivity = new Date();
  
  return this.updateOne({ 
    $set: { 
      'statistics.lastActivity': updates.lastActivity,
      [`statistics.${type === 'messageSent' ? 'messagesSent' : 
                    type === 'messageReceived' ? 'messagesReceived' : 
                    'conversationsStarted'}`]: updates[Object.keys(updates)[0]]
    }
  });
};

// Check if it's business hours
whatsappConnectionSchema.methods.isBusinessHours = function() {
  if (!this.settings.businessHours.enabled) return true;
  
  const now = new Date();
  const dayName = now.toLocaleDateString('en-US', { weekday: 'monday' }).toLowerCase();
  const currentTime = now.toTimeString().slice(0, 5);
  
  const daySchedule = this.settings.businessHours.schedule[dayName];
  
  if (!daySchedule || !daySchedule.enabled) return false;
  
  return currentTime >= daySchedule.start && currentTime <= daySchedule.end;
};

module.exports = mongoose.model('WhatsAppConnection', whatsappConnectionSchema);