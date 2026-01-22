const Campaign = require('../models/Campaign');
const Contact = require('../models/Contact');
const { sendWhatsAppMessage } = require('./whatsappService');
const logger = require('../utils/logger');

class CampaignProcessor {
  constructor() {
    this.isProcessing = false;
    this.processingInterval = null;
  }

  // Iniciar processamento automático de campanhas
  start(intervalMs = 60000) { // Verifica a cada 1 minuto por padrão
    if (this.processingInterval) {
      logger.info('Campaign processor already running');
      return;
    }

    logger.info(`Starting campaign processor with interval: ${intervalMs}ms`);
    this.processingInterval = setInterval(() => {
      this.processCampaigns();
    }, intervalMs);

    // Executar imediatamente
    this.processCampaigns();
  }

  // Parar processamento
  stop() {
    if (this.processingInterval) {
      clearInterval(this.processingInterval);
      this.processingInterval = null;
      logger.info('Campaign processor stopped');
    }
  }

  // Processar campanhas agendadas e em execução
  async processCampaigns() {
    if (this.isProcessing) {
      logger.debug('Campaign processor already running, skipping...');
      return;
    }

    this.isProcessing = true;
    logger.info('Processing campaigns...');

    try {
      // 1. Iniciar campanhas agendadas que já chegaram na hora
      await this.startScheduledCampaigns();

      // 2. Processar campanhas em execução
      await this.processRunningCampaigns();

      // 3. Completar campanhas que terminaram
      await this.completeFinishedCampaigns();

    } catch (error) {
      logger.error('Error processing campaigns:', error);
    } finally {
      this.isProcessing = false;
    }
  }

  // Iniciar campanhas agendadas
  async startScheduledCampaigns() {
    try {
      const now = new Date();
      const scheduledCampaigns = await Campaign.find({
        status: 'scheduled',
        'schedule.scheduledAt': { $lte: now }
      }).populate('userId whatsappConnectionId');

      logger.info(`Found ${scheduledCampaigns.length} scheduled campaigns to start`);

      for (const campaign of scheduledCampaigns) {
        try {
          await this.startCampaign(campaign);
        } catch (error) {
          logger.error(`Error starting campaign ${campaign._id}:`, error);
        }
      }
    } catch (error) {
      logger.error('Error in startScheduledCampaigns:', error);
    }
  }

  // Iniciar uma campanha específica
  async startCampaign(campaign) {
    logger.info(`Starting campaign: ${campaign.name} (${campaign._id})`);

    // Buscar contatos alvo
    const contacts = await this.getTargetContacts(campaign);
    
    if (contacts.length === 0) {
      logger.warn(`No contacts found for campaign ${campaign._id}`);
      campaign.status = 'failed';
      await campaign.save();
      return;
    }

    // Atualizar campanha com contatos e estatísticas
    campaign.statistics.totalContacts = contacts.length;
    campaign.status = 'running';
    campaign.startedAt = new Date();

    // Criar entradas de mensagens para cada contato
    campaign.messages = contacts.map(contact => ({
      contactId: contact._id,
      status: 'pending',
      personalizedContent: this.personalizeMessage(campaign, contact)
    }));

    await campaign.save();
    logger.info(`Campaign ${campaign._id} started with ${contacts.length} contacts`);
  }

  // Processar campanhas em execução
  async processRunningCampaigns() {
    try {
      const runningCampaigns = await Campaign.find({
        status: 'running'
      }).populate('userId whatsappConnectionId');

      logger.info(`Processing ${runningCampaigns.length} running campaigns`);

      for (const campaign of runningCampaigns) {
        try {
          await this.processCampaignMessages(campaign);
        } catch (error) {
          logger.error(`Error processing campaign ${campaign._id}:`, error);
        }
      }
    } catch (error) {
      logger.error('Error in processRunningCampaigns:', error);
    }
  }

  // Processar mensagens de uma campanha
  async processCampaignMessages(campaign) {
    // Verificar se está dentro do horário comercial
    if (campaign.schedule.businessHours?.enabled) {
      if (!this.isWithinBusinessHours(campaign.schedule.businessHours)) {
        logger.debug(`Campaign ${campaign._id} outside business hours`);
        return;
      }
    }

    // Aplicar throttling
    const maxMessages = this.getMaxMessagesPerBatch(campaign);
    
    // Buscar mensagens pendentes
    const pendingMessages = campaign.messages
      .filter(msg => msg.status === 'pending')
      .slice(0, maxMessages);

    if (pendingMessages.length === 0) {
      return;
    }

    logger.info(`Sending ${pendingMessages.length} messages for campaign ${campaign._id}`);

    for (const message of pendingMessages) {
      try {
        await this.sendCampaignMessage(campaign, message);
        
        // Delay entre mensagens
        if (campaign.throttling.enabled) {
          await this.delay(campaign.throttling.delayBetweenMessages * 1000);
        }
      } catch (error) {
        logger.error(`Error sending message to ${message.contactId}:`, error);
      }
    }

    // Atualizar estatísticas
    await this.updateCampaignStatistics(campaign);
  }

  // Enviar mensagem de campanha
  async sendCampaignMessage(campaign, message) {
    try {
      const contact = await Contact.findById(message.contactId);
      
      if (!contact) {
        message.status = 'failed';
        message.errorMessage = 'Contact not found';
        message.failedAt = new Date();
        await campaign.save();
        return;
      }

      // Enviar mensagem via WhatsApp
      const result = await sendWhatsAppMessage(
        campaign.whatsappConnectionId._id,
        contact.phone,
        message.personalizedContent.text,
        message.personalizedContent.media
      );

      // Atualizar status da mensagem
      message.status = 'sent';
      message.sentAt = new Date();
      message.messageId = result.messageId;
      
      campaign.statistics.sent++;
      await campaign.save();

      logger.info(`Message sent to ${contact.phone} for campaign ${campaign._id}`);
    } catch (error) {
      message.status = 'failed';
      message.errorMessage = error.message;
      message.failedAt = new Date();
      campaign.statistics.failed++;
      await campaign.save();
      
      logger.error(`Failed to send message:`, error);
      throw error;
    }
  }

  // Completar campanhas finalizadas
  async completeFinishedCampaigns() {
    try {
      const runningCampaigns = await Campaign.find({ status: 'running' });

      for (const campaign of runningCampaigns) {
        const pendingMessages = campaign.messages.filter(msg => msg.status === 'pending');
        
        if (pendingMessages.length === 0) {
          campaign.status = 'completed';
          campaign.completedAt = new Date();
          await campaign.save();
          
          logger.info(`Campaign ${campaign._id} completed`);
        }
      }
    } catch (error) {
      logger.error('Error in completeFinishedCampaigns:', error);
    }
  }

  // Buscar contatos alvo da campanha
  async getTargetContacts(campaign) {
    let query = {};

    // Filtrar por contatos específicos
    if (campaign.targeting.contacts && campaign.targeting.contacts.length > 0) {
      query._id = { $in: campaign.targeting.contacts };
    }

    // Filtrar por tags
    if (campaign.targeting.tags && campaign.targeting.tags.length > 0) {
      query.tags = { $in: campaign.targeting.tags };
    }

    // Filtrar por status
    if (campaign.targeting.filters?.status && campaign.targeting.filters.status.length > 0) {
      query.status = { $in: campaign.targeting.filters.status };
    }

    // Filtrar por data
    if (campaign.targeting.filters?.dateRange) {
      const { start, end, field } = campaign.targeting.filters.dateRange;
      if (start || end) {
        query[field || 'createdAt'] = {};
        if (start) query[field || 'createdAt'].$gte = new Date(start);
        if (end) query[field || 'createdAt'].$lte = new Date(end);
      }
    }

    return await Contact.find(query);
  }

  // Personalizar mensagem com variáveis do contato
  personalizeMessage(campaign, contact) {
    let text = campaign.content.message.text;

    // Substituir variáveis
    text = text.replace(/\{nome\}/gi, contact.name || '');
    text = text.replace(/\{telefone\}/gi, contact.phone || '');
    text = text.replace(/\{email\}/gi, contact.email || '');
    text = text.replace(/\{empresa\}/gi, contact.company || '');

    // Campos customizados
    if (campaign.content.variables && campaign.content.variables.length > 0) {
      campaign.content.variables.forEach(variable => {
        const regex = new RegExp(`\\{${variable.name}\\}`, 'gi');
        const value = contact.customFields?.[variable.name] || variable.defaultValue || '';
        text = text.replace(regex, value);
      });
    }

    return {
      text,
      media: campaign.content.message.media
    };
  }

  // Atualizar estatísticas da campanha
  async updateCampaignStatistics(campaign) {
    campaign.statistics.sent = campaign.messages.filter(m => ['sent', 'delivered', 'read'].includes(m.status)).length;
    campaign.statistics.delivered = campaign.messages.filter(m => ['delivered', 'read'].includes(m.status)).length;
    campaign.statistics.read = campaign.messages.filter(m => m.status === 'read').length;
    campaign.statistics.replied = campaign.messages.filter(m => m.repliedAt).length;
    campaign.statistics.failed = campaign.messages.filter(m => m.status === 'failed').length;
    
    await campaign.save();
  }

  // Verificar se está dentro do horário comercial
  isWithinBusinessHours(businessHours) {
    const now = new Date();
    const currentTime = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    
    return currentTime >= businessHours.start && currentTime <= businessHours.end;
  }

  // Calcular máximo de mensagens por lote baseado no throttling
  getMaxMessagesPerBatch(campaign) {
    if (!campaign.throttling.enabled) {
      return 100; // Limite padrão
    }

    // Calcular com base em mensagens por hora
    const messagesPerMinute = campaign.throttling.messagesPerHour / 60;
    return Math.max(1, Math.floor(messagesPerMinute));
  }

  // Utilitário de delay
  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Instância singleton
const campaignProcessor = new CampaignProcessor();

module.exports = campaignProcessor;