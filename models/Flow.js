const mongoose = require('mongoose');

const flowNodeSchema = new mongoose.Schema({
  id: {
    type: String,
    required: true
  },
  type: {
    type: String,
    required: true,
    enum: [
      'trigger',      // Gatilhos (nova mensagem, palavra-chave, etc)
      'condition',    // Condições (if/else, filtros)
      'action',       // Ações (enviar mensagem, adicionar tag, etc)
      'delay',        // Aguardar tempo
      'webhook',      // Chamada HTTP
      'ai_response',  // Resposta da IA
      'human_takeover', // Transferir para humano
      'save_data',    // Salvar dados do contato
      'send_media'    // Enviar mídia
    ]
  },
  position: {
    x: { type: Number, required: true },
    y: { type: Number, required: true }
  },
  data: {
    // Configurações específicas do node
    label: String,
    description: String,
    
    // Para trigger nodes
    trigger: {
      type: String,
      enum: ['new_message', 'keyword', 'button_click', 'media_received', 'first_contact', 'schedule']
    },
    keywords: [String],
    
    // Para condition nodes
    condition: {
      field: String,        // Campo a ser testado
      operator: String,     // ==, !=, contains, etc
      value: String,        // Valor de comparação
      logicalOperator: String // and, or
    },
    conditions: [{
      field: String,
      operator: String,
      value: String
    }],
    
    // Para action nodes
    action: {
      type: String,
      enum: ['send_text', 'send_media', 'add_tag', 'remove_tag', 'save_field', 'webhook_call']
    },
    message: String,
    mediaUrl: String,
    mediaType: String,
    tags: [String],
    customFields: mongoose.Schema.Types.Mixed,
    webhookUrl: String,
    webhookMethod: String,
    
    // Para delay nodes
    delay: {
      duration: Number,     // em segundos
      unit: String         // seconds, minutes, hours, days
    },
    
    // Para AI response nodes
    aiPrompt: String,
    aiModel: String,
    temperature: Number,
    
    // Configurações visuais
    backgroundColor: String,
    textColor: String,
    icon: String
  }
});

const flowEdgeSchema = new mongoose.Schema({
  id: {
    type: String,
    required: true
  },
  source: {
    type: String,
    required: true
  },
  target: {
    type: String,
    required: true
  },
  sourceHandle: String,
  targetHandle: String,
  type: {
    type: String,
    default: 'default'
  },
  label: String,
  data: {
    condition: String,    // Para edges condicionais
    priority: Number      // Ordem de execução
  }
});

const flowExecutionLogSchema = new mongoose.Schema({
  contactPhone: String,
  nodeId: String,
  nodeType: String,
  executedAt: { type: Date, default: Date.now },
  data: mongoose.Schema.Types.Mixed,
  success: { type: Boolean, default: true },
  error: String,
  executionTime: Number // em ms
});

const flowSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  whatsappConnectionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'WhatsAppConnection'
  },
  isActive: {
    type: Boolean,
    default: false
  },
  isTemplate: {
    type: Boolean,
    default: false
  },
  templateCategory: {
    type: String,
    enum: ['welcome', 'sales', 'support', 'lead_qualification', 'appointment', 'ecommerce', 'custom']
  },
  
  // Estrutura visual do fluxo
  nodes: [flowNodeSchema],
  edges: [flowEdgeSchema],
  
  // Configurações do fluxo
  settings: {
    triggerType: {
      type: String,
      enum: ['new_contact', 'keyword', 'button', 'schedule', 'webhook'],
      default: 'new_contact'
    },
    triggerKeywords: [String],
    priority: {
      type: Number,
      default: 1
    },
    maxExecutions: Number,        // Limite de execuções
    cooldownMinutes: Number,      // Tempo entre execuções
    allowReentry: {              // Permitir reentrada no fluxo
      type: Boolean,
      default: false
    }
  },
  
  // Estatísticas de performance
  statistics: {
    totalExecutions: { type: Number, default: 0 },
    successfulExecutions: { type: Number, default: 0 },
    failedExecutions: { type: Number, default: 0 },
    avgExecutionTime: { type: Number, default: 0 },
    conversionRate: { type: Number, default: 0 },
    lastExecution: Date,
    
    // Estatísticas por node
    nodeStats: [{
      nodeId: String,
      executionCount: { type: Number, default: 0 },
      successCount: { type: Number, default: 0 },
      avgExecutionTime: { type: Number, default: 0 }
    }]
  },
  
  // Log de execuções (limitado)
  executionLogs: [flowExecutionLogSchema],
  
  // Metadados
  tags: [String],
  version: { type: Number, default: 1 },
  lastModified: { type: Date, default: Date.now },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// Indexes para performance
flowSchema.index({ userId: 1, isActive: 1 });
flowSchema.index({ 'settings.triggerKeywords': 1 });
flowSchema.index({ whatsappConnectionId: 1, isActive: 1 });
flowSchema.index({ isTemplate: 1, templateCategory: 1 });

// Middleware para atualizar updatedAt
flowSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  if (this.isModified('nodes') || this.isModified('edges')) {
    this.lastModified = new Date();
    this.version += 1;
  }
  next();
});

// Método para executar fluxo
flowSchema.methods.execute = async function(contactPhone, triggerData = {}) {
  // Implementação será feita no flowService
  const flowService = require('../services/flowService');
  return await flowService.executeFlow(this._id, contactPhone, triggerData);
};

// Método para validar fluxo
flowSchema.methods.validate = function() {
  // Verificar se há nodes órfãos, loops infinitos, etc
  const flowValidator = require('../utils/flowValidator');
  return flowValidator.validateFlow(this);
};

// Método para duplicar fluxo
flowSchema.methods.duplicate = async function(newName) {
  const newFlow = new this.constructor({
    ...this.toObject(),
    _id: undefined,
    name: newName || `${this.name} (Cópia)`,
    isActive: false,
    statistics: {
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      avgExecutionTime: 0,
      conversionRate: 0,
      nodeStats: []
    },
    executionLogs: [],
    createdAt: new Date(),
    updatedAt: new Date()
  });
  
  return await newFlow.save();
};

module.exports = mongoose.model('Flow', flowSchema);