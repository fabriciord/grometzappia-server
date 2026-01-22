const Flow = require('../models/Flow');
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Contact = require('../models/Contact');
const whatsappService = require('./whatsappService');
const aiService = require('./aiService');
const logger = require('../utils/logger');

class FlowService {
  constructor() {
    this.executionQueue = new Map(); // Para evitar execuções simultâneas
    this.nodeExecutors = {
      trigger: this.executeTriggerNode.bind(this),
      condition: this.executeConditionNode.bind(this),
      action: this.executeActionNode.bind(this),
      delay: this.executeDelayNode.bind(this),
      webhook: this.executeWebhookNode.bind(this),
      ai_response: this.executeAiResponseNode.bind(this),
      human_takeover: this.executeHumanTakeoverNode.bind(this),
      save_data: this.executeSaveDataNode.bind(this),
      send_media: this.executeSendMediaNode.bind(this)
    };
  }

  // Encontrar fluxos ativos para um gatilho específico
  async findTriggeredFlows(triggerType, triggerData = {}) {
    try {
      const query = {
        isActive: true,
        'settings.triggerType': triggerType
      };

      // Se for gatilho por palavra-chave, filtrar pelas keywords
      if (triggerType === 'keyword' && triggerData.message) {
        query['settings.triggerKeywords'] = {
          $in: [new RegExp(triggerData.message, 'i')]
        };
      }

      const flows = await Flow.find(query)
        .populate('whatsappConnectionId')
        .sort({ 'settings.priority': -1 });

      return flows.filter(flow => {
        // Verificar se o fluxo se aplica à conexão WhatsApp
        if (triggerData.whatsappConnectionId && flow.whatsappConnectionId) {
          return flow.whatsappConnectionId._id.toString() === triggerData.whatsappConnectionId;
        }
        return true;
      });

    } catch (error) {
      logger.error('Erro ao buscar fluxos:', error);
      return [];
    }
  }

  // Executar fluxo para um contato
  async executeFlow(flowId, contactPhone, triggerData = {}) {
    try {
      const executionId = `${flowId}_${contactPhone}_${Date.now()}`;
      
      // Evitar execuções simultâneas
      if (this.executionQueue.has(`${flowId}_${contactPhone}`)) {
        logger.warn(`Execução já em andamento para fluxo ${flowId} e contato ${contactPhone}`);
        return { success: false, error: 'Execução já em andamento' };
      }

      this.executionQueue.set(`${flowId}_${contactPhone}`, executionId);

      const startTime = Date.now();
      let executionLog = {
        flowId,
        contactPhone,
        startTime,
        nodes: [],
        success: false,
        error: null
      };

      try {
        const flow = await Flow.findById(flowId);
        if (!flow || !flow.isActive) {
          throw new Error('Fluxo não encontrado ou inativo');
        }

        // Verificar cooldown
        if (await this.isInCooldown(flowId, contactPhone)) {
          throw new Error('Contato em cooldown para este fluxo');
        }

        // Buscar contato
        let contact = await Contact.findOne({ phone: contactPhone });
        if (!contact) {
          // Criar contato se não existir
          contact = new Contact({
            phone: contactPhone,
            name: triggerData.contactName || contactPhone,
            tags: [],
            customFields: {}
          });
          await contact.save();
        }

        // Encontrar node inicial (trigger)
        const startNode = flow.nodes.find(node => node.type === 'trigger');
        if (!startNode) {
          throw new Error('Fluxo sem node de gatilho');
        }

        // Executar fluxo a partir do node inicial
        const result = await this.executeNode(
          flow, 
          startNode, 
          contactPhone, 
          { ...triggerData, contact },
          executionLog
        );

        // Atualizar estatísticas do fluxo
        await this.updateFlowStatistics(flowId, true, Date.now() - startTime);

        executionLog.success = true;
        executionLog.endTime = Date.now();
        executionLog.totalTime = executionLog.endTime - startTime;

        logger.info(`Fluxo ${flowId} executado com sucesso para ${contactPhone}`);
        return { success: true, executionLog };

      } catch (error) {
        executionLog.success = false;
        executionLog.error = error.message;
        executionLog.endTime = Date.now();

        await this.updateFlowStatistics(flowId, false, Date.now() - startTime);
        
        logger.error(`Erro na execução do fluxo ${flowId}:`, error);
        return { success: false, error: error.message, executionLog };

      } finally {
        this.executionQueue.delete(`${flowId}_${contactPhone}`);
      }

    } catch (error) {
      logger.error('Erro geral na execução de fluxo:', error);
      return { success: false, error: error.message };
    }
  }

  // Executar node específico
  async executeNode(flow, node, contactPhone, context, executionLog) {
    const nodeStartTime = Date.now();
    const nodeLog = {
      nodeId: node.id,
      type: node.type,
      startTime: nodeStartTime,
      success: false,
      data: null,
      error: null
    };

    try {
      logger.debug(`Executando node ${node.id} (${node.type}) para ${contactPhone}`);

      // Executar o node baseado no tipo
      const executor = this.nodeExecutors[node.type];
      if (!executor) {
        throw new Error(`Tipo de node não suportado: ${node.type}`);
      }

      const result = await executor(node, contactPhone, context);
      nodeLog.success = true;
      nodeLog.data = result;
      nodeLog.endTime = Date.now();
      nodeLog.executionTime = nodeLog.endTime - nodeStartTime;

      executionLog.nodes.push(nodeLog);

      // Encontrar próximo node baseado nas edges
      const nextNodes = this.getNextNodes(flow, node, result, context);
      
      // Executar próximos nodes
      for (const nextNode of nextNodes) {
        await this.executeNode(flow, nextNode, contactPhone, context, executionLog);
      }

      return result;

    } catch (error) {
      nodeLog.success = false;
      nodeLog.error = error.message;
      nodeLog.endTime = Date.now();
      nodeLog.executionTime = nodeLog.endTime - nodeStartTime;

      executionLog.nodes.push(nodeLog);

      logger.error(`Erro no node ${node.id}:`, error);
      throw error;
    }
  }

  // Executores específicos para cada tipo de node
  async executeTriggerNode(node, contactPhone, context) {
    // Trigger nodes apenas iniciam o fluxo
    return { triggered: true, triggerType: node.data.trigger };
  }

  async executeConditionNode(node, contactPhone, context) {
    const { condition, conditions = [] } = node.data;
    let result = true;

    // Avaliar condição única ou múltiplas condições
    const conditionsToEvaluate = condition ? [condition] : conditions;

    for (const cond of conditionsToEvaluate) {
      const fieldValue = this.getFieldValue(cond.field, context);
      const conditionResult = this.evaluateCondition(fieldValue, cond.operator, cond.value);

      if (cond.logicalOperator === 'or') {
        result = result || conditionResult;
      } else {
        result = result && conditionResult;
      }
    }

    return { conditionMet: result };
  }

  async executeActionNode(node, contactPhone, context) {
    const { action } = node.data;

    switch (action.type) {
      case 'send_text':
        return await this.sendTextMessage(contactPhone, node.data.message, context);
      
      case 'send_media':
        return await this.sendMediaMessage(contactPhone, node.data, context);
      
      case 'add_tag':
        return await this.addContactTag(contactPhone, node.data.tags);
      
      case 'remove_tag':
        return await this.removeContactTag(contactPhone, node.data.tags);
      
      case 'save_field':
        return await this.saveContactField(contactPhone, node.data.customFields);
      
      case 'webhook_call':
        return await this.callWebhook(node.data.webhookUrl, node.data.webhookMethod, context);
      
      default:
        throw new Error(`Ação não suportada: ${action.type}`);
    }
  }

  async executeDelayNode(node, contactPhone, context) {
    const { delay } = node.data;
    let delayMs = delay.duration * 1000; // padrão em segundos

    switch (delay.unit) {
      case 'minutes':
        delayMs = delay.duration * 60 * 1000;
        break;
      case 'hours':
        delayMs = delay.duration * 60 * 60 * 1000;
        break;
      case 'days':
        delayMs = delay.duration * 24 * 60 * 60 * 1000;
        break;
    }

    await new Promise(resolve => setTimeout(resolve, delayMs));
    return { delayed: true, duration: delayMs };
  }

  async executeWebhookNode(node, contactPhone, context) {
    return await this.callWebhook(
      node.data.webhookUrl,
      node.data.webhookMethod || 'POST',
      context
    );
  }

  async executeAiResponseNode(node, contactPhone, context) {
    try {
      const response = await aiService.processMessage(
        context.message || 'Continuar conversa',
        contactPhone,
        {
          customPrompt: node.data.aiPrompt,
          model: node.data.aiModel || 'gpt-4',
          temperature: node.data.temperature || 0.7
        }
      );

      // Enviar resposta da IA
      if (response.reply) {
        await this.sendTextMessage(contactPhone, response.reply, context);
      }

      return { aiResponse: response.reply, intent: response.intent };

    } catch (error) {
      logger.error('Erro na resposta da IA:', error);
      throw new Error('Falha na geração de resposta da IA');
    }
  }

  async executeHumanTakeoverNode(node, contactPhone, context) {
    try {
      // Encontrar conversa
      const conversation = await Conversation.findOne({
        contactPhone,
        whatsappConnectionId: context.whatsappConnectionId
      });

      if (conversation) {
        await Conversation.findByIdAndUpdate(conversation._id, {
          status: 'waiting',
          'automationSettings.enabled': false,
          'automationSettings.aiEnabled': false,
          notes: `Transferido automaticamente por fluxo: ${node.data.label || 'Sem rótulo'}`
        });

        // Notificar agentes via real-time
        const realtimeService = require('./realtimeService');
        if (realtimeService.io) {
          realtimeService.io.emit('conversation_needs_attention', {
            conversationId: conversation._id,
            contactPhone,
            reason: 'flow_takeover'
          });
        }
      }

      return { takenOver: true };

    } catch (error) {
      logger.error('Erro ao transferir para humano:', error);
      throw new Error('Falha na transferência para humano');
    }
  }

  async executeSaveDataNode(node, contactPhone, context) {
    return await this.saveContactField(contactPhone, node.data.customFields);
  }

  async executeSendMediaNode(node, contactPhone, context) {
    return await this.sendMediaMessage(contactPhone, node.data, context);
  }

  // Métodos auxiliares
  getNextNodes(flow, currentNode, executionResult, context) {
    const outgoingEdges = flow.edges.filter(edge => edge.source === currentNode.id);
    const nextNodes = [];

    for (const edge of outgoingEdges) {
      let shouldFollow = true;

      // Verificar condições da edge
      if (edge.data && edge.data.condition) {
        shouldFollow = this.evaluateEdgeCondition(edge.data.condition, executionResult, context);
      }

      if (shouldFollow) {
        const nextNode = flow.nodes.find(node => node.id === edge.target);
        if (nextNode) {
          nextNodes.push(nextNode);
        }
      }
    }

    // Ordenar por prioridade se definida
    return nextNodes.sort((a, b) => (a.data.priority || 0) - (b.data.priority || 0));
  }

  evaluateEdgeCondition(condition, executionResult, context) {
    // Implementar lógica de condições para edges
    // Por exemplo: "conditionMet == true", "intent == purchase", etc.
    try {
      // Substituir variáveis na condição
      let evalCondition = condition
        .replace(/\${([^}]+)}/g, (match, variable) => {
          return this.getFieldValue(variable, { ...context, ...executionResult });
        });

      // Avaliação segura da condição
      return this.safeEvaluate(evalCondition);
    } catch (error) {
      logger.error('Erro ao avaliar condição da edge:', error);
      return false;
    }
  }

  evaluateCondition(fieldValue, operator, expectedValue) {
    switch (operator) {
      case '==':
        return fieldValue == expectedValue;
      case '!=':
        return fieldValue != expectedValue;
      case '>':
        return Number(fieldValue) > Number(expectedValue);
      case '<':
        return Number(fieldValue) < Number(expectedValue);
      case '>=':
        return Number(fieldValue) >= Number(expectedValue);
      case '<=':
        return Number(fieldValue) <= Number(expectedValue);
      case 'contains':
        return String(fieldValue).toLowerCase().includes(String(expectedValue).toLowerCase());
      case 'not_contains':
        return !String(fieldValue).toLowerCase().includes(String(expectedValue).toLowerCase());
      case 'starts_with':
        return String(fieldValue).toLowerCase().startsWith(String(expectedValue).toLowerCase());
      case 'ends_with':
        return String(fieldValue).toLowerCase().endsWith(String(expectedValue).toLowerCase());
      case 'regex':
        return new RegExp(expectedValue, 'i').test(String(fieldValue));
      case 'is_empty':
        return !fieldValue || fieldValue === '';
      case 'is_not_empty':
        return fieldValue && fieldValue !== '';
      default:
        return false;
    }
  }

  getFieldValue(fieldPath, context) {
    const path = fieldPath.split('.');
    let value = context;

    for (const key of path) {
      if (value && typeof value === 'object' && key in value) {
        value = value[key];
      } else {
        return null;
      }
    }

    return value;
  }

  safeEvaluate(expression) {
    // Implementação segura para avaliar expressões simples
    // Por exemplo: "true == true", "5 > 3", etc.
    try {
      // Lista de operadores permitidos
      const allowedOperators = ['==', '!=', '>', '<', '>=', '<=', '&&', '||'];
      const hasAllowedOperator = allowedOperators.some(op => expression.includes(op));
      
      if (!hasAllowedOperator) {
        return Boolean(expression);
      }

      // Avaliação simples e segura
      return Function(`"use strict"; return (${expression})`)();
    } catch (error) {
      logger.error('Erro na avaliação segura:', error);
      return false;
    }
  }

  // Métodos de ação
  async sendTextMessage(contactPhone, message, context) {
    try {
      if (!context.whatsappConnectionId) {
        throw new Error('Conexão WhatsApp não especificada');
      }

      // Substituir variáveis na mensagem
      const processedMessage = this.processMessageTemplate(message, context);

      const result = await whatsappService.sendMessage(
        context.whatsappConnectionId,
        contactPhone,
        processedMessage
      );

      return { messageSent: true, messageId: result };
    } catch (error) {
      logger.error('Erro ao enviar mensagem:', error);
      throw error;
    }
  }

  async sendMediaMessage(contactPhone, mediaData, context) {
    try {
      const result = await whatsappService.sendMedia(
        context.whatsappConnectionId,
        contactPhone,
        mediaData.mediaUrl,
        mediaData.mediaType,
        mediaData.message
      );

      return { mediaSent: true, messageId: result };
    } catch (error) {
      logger.error('Erro ao enviar mídia:', error);
      throw error;
    }
  }

  async addContactTag(contactPhone, tags) {
    try {
      await Contact.findOneAndUpdate(
        { phone: contactPhone },
        { $addToSet: { tags: { $each: tags } } },
        { upsert: true }
      );

      return { tagsAdded: tags };
    } catch (error) {
      logger.error('Erro ao adicionar tags:', error);
      throw error;
    }
  }

  async removeContactTag(contactPhone, tags) {
    try {
      await Contact.findOneAndUpdate(
        { phone: contactPhone },
        { $pull: { tags: { $in: tags } } }
      );

      return { tagsRemoved: tags };
    } catch (error) {
      logger.error('Erro ao remover tags:', error);
      throw error;
    }
  }

  async saveContactField(contactPhone, customFields) {
    try {
      const updateData = {};
      for (const [key, value] of Object.entries(customFields)) {
        updateData[`customFields.${key}`] = value;
      }

      await Contact.findOneAndUpdate(
        { phone: contactPhone },
        { $set: updateData },
        { upsert: true }
      );

      return { fieldsSaved: customFields };
    } catch (error) {
      logger.error('Erro ao salvar campos:', error);
      throw error;
    }
  }

  async callWebhook(url, method, context) {
    try {
      const fetch = require('node-fetch');
      const response = await fetch(url, {
        method: method.toUpperCase(),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'GrometZappIA-Flow/1.0'
        },
        body: method.toUpperCase() !== 'GET' ? JSON.stringify(context) : undefined,
        timeout: 30000
      });

      const data = await response.json().catch(() => ({}));
      
      return { 
        webhookCalled: true, 
        status: response.status, 
        response: data 
      };
    } catch (error) {
      logger.error('Erro no webhook:', error);
      throw error;
    }
  }

  processMessageTemplate(message, context) {
    // Substituir variáveis no formato ${variable.path}
    return message.replace(/\${([^}]+)}/g, (match, variablePath) => {
      const value = this.getFieldValue(variablePath, context);
      return value !== null ? String(value) : match;
    });
  }

  async isInCooldown(flowId, contactPhone) {
    try {
      const flow = await Flow.findById(flowId);
      if (!flow || !flow.settings.cooldownMinutes) {
        return false;
      }

      const cooldownMs = flow.settings.cooldownMinutes * 60 * 1000;
      const lastExecution = flow.executionLogs
        .filter(log => log.contactPhone === contactPhone)
        .sort((a, b) => new Date(b.executedAt) - new Date(a.executedAt))[0];

      if (!lastExecution) {
        return false;
      }

      const timeSinceLastExecution = Date.now() - new Date(lastExecution.executedAt).getTime();
      return timeSinceLastExecution < cooldownMs;

    } catch (error) {
      logger.error('Erro ao verificar cooldown:', error);
      return false;
    }
  }

  async updateFlowStatistics(flowId, success, executionTime) {
    try {
      const updateData = {
        $inc: {
          'statistics.totalExecutions': 1,
          [`statistics.${success ? 'successful' : 'failed'}Executions`]: 1
        },
        $set: {
          'statistics.lastExecution': new Date()
        }
      };

      // Atualizar tempo médio de execução
      const flow = await Flow.findById(flowId);
      if (flow && flow.statistics.totalExecutions > 0) {
        const newAvgTime = (
          (flow.statistics.avgExecutionTime * flow.statistics.totalExecutions) + executionTime
        ) / (flow.statistics.totalExecutions + 1);
        
        updateData.$set['statistics.avgExecutionTime'] = Math.round(newAvgTime);
      } else {
        updateData.$set['statistics.avgExecutionTime'] = executionTime;
      }

      await Flow.findByIdAndUpdate(flowId, updateData);

    } catch (error) {
      logger.error('Erro ao atualizar estatísticas:', error);
    }
  }

  // Processar mensagem recebida e verificar gatilhos
  async processInboundMessage(message, conversation, contact) {
    try {
      // Buscar fluxos que podem ser acionados por esta mensagem
      const flows = await this.findTriggeredFlows('keyword', {
        message: message.content.text,
        whatsappConnectionId: conversation.whatsappConnectionId._id || conversation.whatsappConnectionId
      });

      const results = [];

      for (const flow of flows) {
        const result = await this.executeFlow(
          flow._id,
          contact.phone,
          {
            message: message.content.text,
            messageId: message._id,
            conversationId: conversation._id,
            whatsappConnectionId: conversation.whatsappConnectionId._id || conversation.whatsappConnectionId,
            contact: contact,
            contactName: contact.name
          }
        );

        results.push({
          flowId: flow._id,
          flowName: flow.name,
          ...result
        });

        // Se o fluxo foi executado com sucesso e não permite reentrada, parar aqui
        if (result.success && !flow.settings.allowReentry) {
          break;
        }
      }

      return results;

    } catch (error) {
      logger.error('Erro ao processar mensagem para fluxos:', error);
      return [];
    }
  }
}

module.exports = new FlowService();