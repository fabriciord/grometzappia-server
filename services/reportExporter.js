const Campaign = require('../models/Campaign');
const Contact = require('../models/Contact');
const Conversation = require('../models/Conversation');
const Message = require('../models/Message');

class ReportExporter {
  // Gerar relatório de campanhas
  async generateCampaignReport(userId, options = {}) {
    const {
      startDate,
      endDate,
      campaignIds,
      format = 'json'
    } = options;

    const query = { userId };
    
    if (campaignIds && campaignIds.length > 0) {
      query._id = { $in: campaignIds };
    }
    
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    const campaigns = await Campaign.find(query)
      .populate('whatsappConnectionId', 'name phone')
      .sort({ createdAt: -1 })
      .lean();

    const report = {
      generatedAt: new Date(),
      period: {
        start: startDate || 'N/A',
        end: endDate || 'N/A'
      },
      summary: {
        totalCampaigns: campaigns.length,
        totalSent: campaigns.reduce((sum, c) => sum + (c.statistics?.sent || 0), 0),
        totalDelivered: campaigns.reduce((sum, c) => sum + (c.statistics?.delivered || 0), 0),
        totalRead: campaigns.reduce((sum, c) => sum + (c.statistics?.read || 0), 0),
        totalFailed: campaigns.reduce((sum, c) => sum + (c.statistics?.failed || 0), 0),
        averageDeliveryRate: this.calculateAverageRate(campaigns, 'delivered', 'totalContacts'),
        averageReadRate: this.calculateAverageRate(campaigns, 'read', 'delivered')
      },
      campaigns: campaigns.map(campaign => ({
        id: campaign._id,
        name: campaign.name,
        type: campaign.type,
        status: campaign.status,
        whatsapp: campaign.whatsappConnectionId?.name || 'N/A',
        created: campaign.createdAt,
        started: campaign.startedAt,
        completed: campaign.completedAt,
        statistics: {
          totalContacts: campaign.statistics?.totalContacts || 0,
          sent: campaign.statistics?.sent || 0,
          delivered: campaign.statistics?.delivered || 0,
          read: campaign.statistics?.read || 0,
          replied: campaign.statistics?.replied || 0,
          failed: campaign.statistics?.failed || 0,
          deliveryRate: this.calculateRate(campaign.statistics?.delivered, campaign.statistics?.totalContacts),
          readRate: this.calculateRate(campaign.statistics?.read, campaign.statistics?.delivered),
          responseRate: this.calculateRate(campaign.statistics?.replied, campaign.statistics?.delivered)
        }
      }))
    };

    if (format === 'csv') {
      return this.convertToCSV(report.campaigns);
    }

    return report;
  }

  // Gerar relatório de contatos
  async generateContactReport(userId, options = {}) {
    const {
      startDate,
      endDate,
      status,
      tags,
      format = 'json'
    } = options;

    const query = { userId };
    
    if (status) query.status = status;
    if (tags && tags.length > 0) query['tags.name'] = { $in: tags };
    
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    const contacts = await Contact.find(query)
      .sort({ createdAt: -1 })
      .lean();

    // Estatísticas agregadas
    const statistics = await Contact.aggregate([
      { $match: query },
      {
        $group: {
          _id: null,
          totalContacts: { $sum: 1 },
          avgEngagementScore: { $avg: '$engagementScore' },
          byStatus: {
            $push: '$status'
          },
          byStage: {
            $push: '$stage'
          },
          bySources: {
            $push: '$source'
          }
        }
      }
    ]);

    const report = {
      generatedAt: new Date(),
      period: {
        start: startDate || 'N/A',
        end: endDate || 'N/A'
      },
      summary: {
        totalContacts: contacts.length,
        avgEngagementScore: statistics[0]?.avgEngagementScore?.toFixed(2) || 0,
        byStatus: this.groupAndCount(statistics[0]?.byStatus || []),
        byStage: this.groupAndCount(statistics[0]?.byStage || []),
        bySource: this.groupAndCount(statistics[0]?.bySources || [])
      },
      contacts: contacts.map(contact => ({
        id: contact._id,
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        company: contact.company,
        status: contact.status,
        stage: contact.stage,
        source: contact.source,
        engagementScore: contact.engagementScore,
        tags: contact.tags?.map(t => t.name).join(', ') || '',
        lastInteraction: contact.lastInteraction,
        createdAt: contact.createdAt
      }))
    };

    if (format === 'csv') {
      return this.convertToCSV(report.contacts);
    }

    return report;
  }

  // Gerar relatório de conversas
  async generateConversationReport(userId, options = {}) {
    const {
      startDate,
      endDate,
      whatsappConnectionId,
      format = 'json'
    } = options;

    const query = { userId };
    
    if (whatsappConnectionId) query.whatsappConnectionId = whatsappConnectionId;
    
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }

    const conversations = await Conversation.find(query)
      .populate('contactId', 'name phone')
      .populate('whatsappConnectionId', 'name')
      .sort({ lastMessageAt: -1 })
      .lean();

    // Buscar mensagens de cada conversa
    const conversationIds = conversations.map(c => c._id);
    const messagesCount = await Message.aggregate([
      { $match: { conversationId: { $in: conversationIds } } },
      {
        $group: {
          _id: '$conversationId',
          totalMessages: { $sum: 1 },
          sentMessages: {
            $sum: { $cond: [{ $eq: ['$direction', 'outgoing'] }, 1, 0] }
          },
          receivedMessages: {
            $sum: { $cond: [{ $eq: ['$direction', 'incoming'] }, 1, 0] }
          }
        }
      }
    ]);

    const messagesByConversation = messagesCount.reduce((acc, item) => {
      acc[item._id.toString()] = item;
      return acc;
    }, {});

    const report = {
      generatedAt: new Date(),
      period: {
        start: startDate || 'N/A',
        end: endDate || 'N/A'
      },
      summary: {
        totalConversations: conversations.length,
        activeConversations: conversations.filter(c => c.status === 'active').length,
        closedConversations: conversations.filter(c => c.status === 'closed').length,
        avgMessagesPerConversation: conversations.length > 0 
          ? (messagesCount.reduce((sum, m) => sum + m.totalMessages, 0) / conversations.length).toFixed(2)
          : 0
      },
      conversations: conversations.map(conv => {
        const messages = messagesByConversation[conv._id.toString()] || {};
        return {
          id: conv._id,
          contact: conv.contactId?.name || 'N/A',
          phone: conv.contactId?.phone || 'N/A',
          whatsapp: conv.whatsappConnectionId?.name || 'N/A',
          status: conv.status,
          tags: conv.tags?.join(', ') || '',
          totalMessages: messages.totalMessages || 0,
          sentMessages: messages.sentMessages || 0,
          receivedMessages: messages.receivedMessages || 0,
          assignedTo: conv.assignedTo || 'N/A',
          createdAt: conv.createdAt,
          lastMessageAt: conv.lastMessageAt
        };
      })
    };

    if (format === 'csv') {
      return this.convertToCSV(report.conversations);
    }

    return report;
  }

  // Gerar relatório consolidado
  async generateConsolidatedReport(userId, options = {}) {
    const { startDate, endDate } = options;

    const [campaignReport, contactReport, conversationReport] = await Promise.all([
      this.generateCampaignReport(userId, { startDate, endDate }),
      this.generateContactReport(userId, { startDate, endDate }),
      this.generateConversationReport(userId, { startDate, endDate })
    ]);

    return {
      generatedAt: new Date(),
      period: {
        start: startDate || 'N/A',
        end: endDate || 'N/A'
      },
      overview: {
        campaigns: campaignReport.summary,
        contacts: contactReport.summary,
        conversations: conversationReport.summary
      },
      details: {
        campaigns: campaignReport.campaigns,
        contacts: contactReport.contacts,
        conversations: conversationReport.conversations
      }
    };
  }

  // Utilitários
  calculateRate(value, total) {
    if (!total || total === 0) return '0%';
    return ((value / total) * 100).toFixed(2) + '%';
  }

  calculateAverageRate(items, valueField, totalField) {
    if (items.length === 0) return '0%';
    
    const sum = items.reduce((acc, item) => {
      const value = item.statistics?.[valueField] || 0;
      const total = item.statistics?.[totalField] || 0;
      return acc + (total > 0 ? (value / total) : 0);
    }, 0);

    return ((sum / items.length) * 100).toFixed(2) + '%';
  }

  groupAndCount(array) {
    return array.reduce((acc, item) => {
      acc[item] = (acc[item] || 0) + 1;
      return acc;
    }, {});
  }

  // Converter para CSV
  convertToCSV(data) {
    if (data.length === 0) return '';

    const headers = Object.keys(data[0]);
    const csvRows = [headers.join(',')];

    for (const row of data) {
      const values = headers.map(header => {
        const value = row[header];
        return typeof value === 'string' ? `"${value}"` : value;
      });
      csvRows.push(values.join(','));
    }

    return csvRows.join('\n');
  }
}

module.exports = new ReportExporter();