const mongoose = require('mongoose');

const aiConfigSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  // Configurações gerais da IA
  enabled: {
    type: Boolean,
    default: true
  },
  // Configurações da assistente Megan
  assistant: {
    name: {
      type: String,
      default: 'Megan'
    },
    personality: {
      type: String,
      default: 'profissional, amigável e prestativa'
    },
    role: {
      type: String,
      default: 'Assistente Virtual de Vendas'
    },
    language: {
      type: String,
      default: 'pt-BR'
    }
  },
  // Configurações de comportamento
  behavior: {
    autoResponse: {
      type: Boolean,
      default: true
    },
    responseDelay: {
      min: {
        type: Number,
        default: 1000 // ms
      },
      max: {
        type: Number,
        default: 3000 // ms
      }
    },
    maxMessagesPerDay: {
      type: Number,
      default: 100
    },
    workingHours: {
      enabled: {
        type: Boolean,
        default: false
      },
      timezone: {
        type: String,
        default: 'America/Sao_Paulo'
      },
      schedule: {
        monday: { start: { type: String, default: '09:00' }, end: { type: String, default: '18:00' } },
        tuesday: { start: { type: String, default: '09:00' }, end: { type: String, default: '18:00' } },
        wednesday: { start: { type: String, default: '09:00' }, end: { type: String, default: '18:00' } },
        thursday: { start: { type: String, default: '09:00' }, end: { type: String, default: '18:00' } },
        friday: { start: { type: String, default: '09:00' }, end: { type: String, default: '18:00' } },
        saturday: { start: { type: String, default: '09:00' }, end: { type: String, default: '12:00' } },
        sunday: { enabled: { type: Boolean, default: false } }
      }
    }
  },
  // Prompts personalizados
  prompts: {
    welcome: {
      type: String,
      default: `Olá! 👋 Sou a Megan, assistente virtual da empresa. 
Como posso te ajudar hoje? 
Estou aqui para esclarecer dúvidas e te conectar com nossa equipe! 😊`
    },
    qualification: {
      type: String,
      default: `Que interessante! Para te ajudar da melhor forma, me conta:
• Qual seu principal interesse?
• Qual seria o prazo ideal para você?
• Tem algum orçamento em mente?`
    },
    scheduling: {
      type: String,
      default: `Perfeito! Vou agendar uma conversa com nossa equipe comercial.
Qual horário funciona melhor para você:
🕘 Manhã (9h-12h)
🕐 Tarde (14h-17h)
Ou você prefere outro horário?`
    },
    unavailable: {
      type: String,
      default: `No momento estou indisponível, mas sua mensagem é importante!
Nossa equipe retornará o contato em breve.
Obrigada pela paciência! 🙏`
    }
  },
  // Configurações do negócio
  business: {
    companyName: String,
    industry: String,
    products: [String],
    services: [String],
    targetAudience: String,
    salesProcess: {
      stages: [{
        name: String,
        description: String,
        triggers: [String],
        actions: [String]
      }]
    },
    qualificationQuestions: [String],
    objectionHandling: [{
      objection: String,
      response: String
    }]
  },
  // Configurações avançadas
  advanced: {
    model: {
      type: String,
      default: 'gpt-4',
      enum: ['gpt-3.5-turbo', 'gpt-4', 'gpt-4-turbo']
    },
    temperature: {
      type: Number,
      default: 0.7,
      min: 0,
      max: 2
    },
    maxTokens: {
      type: Number,
      default: 150
    },
    contextLength: {
      type: Number,
      default: 10 // Número de mensagens anteriores para contexto
    }
  },
  // Filtros e regras
  filters: {
    blockedWords: [String],
    minimumMessageLength: {
      type: Number,
      default: 3
    },
    skipIntents: {
      type: [String],
      default: ['spam', 'inappropriate', 'complaint']
    }
  },
  // Estatísticas de uso
  usage: {
    totalMessages: {
      type: Number,
      default: 0
    },
    successfulResponses: {
      type: Number,
      default: 0
    },
    lastUsed: Date,
    monthlyLimit: {
      type: Number,
      default: 1000
    },
    currentMonthUsage: {
      type: Number,
      default: 0
    }
  },
  // Integrações
  integrations: {
    openaiApiKey: String, // Criptografado
    webhooks: [{
      url: String,
      events: [String],
      active: Boolean
    }]
  }
}, {
  timestamps: true
});

// Índices são definidos automaticamente pela propriedade unique no schema

// Middleware para resetar uso mensal
aiConfigSchema.pre('save', function(next) {
  const now = new Date();
  const lastUsed = this.usage.lastUsed;
  
  // Se mudou o mês, resetar contador
  if (lastUsed && 
      (now.getMonth() !== lastUsed.getMonth() || 
       now.getFullYear() !== lastUsed.getFullYear())) {
    this.usage.currentMonthUsage = 0;
  }
  
  next();
});

// Métodos do schema
aiConfigSchema.methods.isWithinWorkingHours = function() {
  if (!this.behavior.workingHours.enabled) return true;
  
  const now = new Date();
  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const today = dayNames[now.getDay()];
  const todaySchedule = this.behavior.workingHours.schedule[today];
  
  if (!todaySchedule || !todaySchedule.enabled) return false;
  
  const currentTime = now.getHours() * 100 + now.getMinutes();
  const startTime = parseInt(todaySchedule.start.replace(':', ''));
  const endTime = parseInt(todaySchedule.end.replace(':', ''));
  
  return currentTime >= startTime && currentTime <= endTime;
};

aiConfigSchema.methods.canSendMessage = function() {
  // Verificar limite diário
  if (this.usage.currentMonthUsage >= this.usage.monthlyLimit) {
    return false;
  }
  
  // Verificar horário de funcionamento
  if (!this.isWithinWorkingHours()) {
    return false;
  }
  
  return true;
};

aiConfigSchema.methods.incrementUsage = function() {
  this.usage.totalMessages += 1;
  this.usage.currentMonthUsage += 1;
  this.usage.lastUsed = new Date();
  return this.save();
};

module.exports = mongoose.model('AIConfig', aiConfigSchema);