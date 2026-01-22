const express = require('express');
const Campaign = require('../models/Campaign');
const Contact = require('../models/Contact');
const WhatsAppConnection = require('../models/WhatsAppConnection');
const User = require('../models/User');
const reportExporter = require('../services/reportExporter');
const router = express.Router();

// @route   GET /api/analytics
// @desc    Get general analytics overview
// @access  Private
router.get('/', async (req, res) => {
  try {
    const userId = req.user._id;
    const { period = '7d' } = req.query;
    
    // Calculate date range
    const now = new Date();
    const daysAgo = period === '30d' ? 30 : period === '90d' ? 90 : 7;
    const startDate = new Date(now.getTime() - (daysAgo * 24 * 60 * 60 * 1000));

    // Overall statistics
    const totalContacts = await Contact.countDocuments({ userId });
    const totalCampaigns = await Campaign.countDocuments({ userId });
    const activeConnections = await WhatsAppConnection.countDocuments({ 
      userId, 
      status: 'connected' 
    });

    // Recent campaigns performance
    const recentCampaigns = await Campaign.find({
      userId,
      createdAt: { $gte: startDate }
    }).populate('whatsappConnectionId', 'name');

    const campaignsMetrics = {
      total: recentCampaigns.length,
      completed: recentCampaigns.filter(c => c.status === 'completed').length,
      running: recentCampaigns.filter(c => c.status === 'running').length,
      totalMessagesSent: recentCampaigns.reduce((acc, c) => acc + (c.results?.sent || 0), 0),
      totalMessagesFailed: recentCampaigns.reduce((acc, c) => acc + (c.results?.failed || 0), 0)
    };

    // Contact growth
    const contactGrowth = await Contact.aggregate([
      {
        $match: {
          userId: userId,
          createdAt: { $gte: startDate }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt"
            }
          },
          count: { $sum: 1 }
        }
      },
      { $sort: { "_id": 1 } }
    ]);

    // Contacts by status
    const contactsByStatus = await Contact.aggregate([
      { $match: { userId: userId } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 }
        }
      }
    ]);

    // Contacts by stage
    const contactsByStage = await Contact.aggregate([
      { $match: { userId: userId } },
      {
        $group: {
          _id: '$stage',
          count: { $sum: 1 }
        }
      }
    ]);

    // WhatsApp connections performance
    const connectionsStats = await WhatsAppConnection.find({ userId })
      .select('name phone status statistics');

    res.json({
      overview: {
        totalContacts,
        totalCampaigns,
        activeConnections,
        period: `${daysAgo} days`
      },
      campaigns: campaignsMetrics,
      contactGrowth: contactGrowth.map(item => ({
        date: item._id,
        count: item.count
      })),
      contactDistribution: {
        byStatus: contactsByStatus.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {}),
        byStage: contactsByStage.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {})
      },
      connections: connectionsStats,
      recentCampaigns: recentCampaigns.slice(0, 5)
    });
  } catch (error) {
    console.error('Erro ao buscar analytics:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/analytics/campaigns
// @desc    Get campaigns analytics
// @access  Private
router.get('/campaigns', async (req, res) => {
  try {
    const userId = req.user._id;
    const { period = '30d' } = req.query;
    
    const daysAgo = period === '90d' ? 90 : period === '7d' ? 7 : 30;
    const startDate = new Date(Date.now() - (daysAgo * 24 * 60 * 60 * 1000));

    // Campaign performance over time
    const campaignPerformance = await Campaign.aggregate([
      {
        $match: {
          userId: userId,
          createdAt: { $gte: startDate }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt"
            }
          },
          campaigns: { $sum: 1 },
          messagesSent: { $sum: "$results.sent" },
          messagesFailed: { $sum: "$results.failed" }
        }
      },
      { $sort: { "_id": 1 } }
    ]);

    // Top performing campaigns
    const topCampaigns = await Campaign.find({
      userId,
      status: 'completed',
      results: { $exists: true }
    })
    .populate('whatsappConnectionId', 'name')
    .sort({ 'results.sent': -1 })
    .limit(10);

    // Campaign types distribution
    const campaignTypes = await Campaign.aggregate([
      { $match: { userId: userId } },
      {
        $group: {
          _id: '$type',
          count: { $sum: 1 },
          totalSent: { $sum: '$results.sent' },
          totalFailed: { $sum: '$results.failed' }
        }
      }
    ]);

    res.json({
      performance: campaignPerformance.map(item => ({
        date: item._id,
        campaigns: item.campaigns || 0,
        messagesSent: item.messagesSent || 0,
        messagesFailed: item.messagesFailed || 0
      })),
      topCampaigns,
      typeDistribution: campaignTypes.reduce((acc, item) => {
        acc[item._id] = {
          count: item.count,
          sent: item.totalSent || 0,
          failed: item.totalFailed || 0
        };
        return acc;
      }, {})
    });
  } catch (error) {
    console.error('Erro ao buscar analytics de campanhas:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/analytics/contacts
// @desc    Get contacts analytics
// @access  Private
router.get('/contacts', async (req, res) => {
  try {
    const userId = req.user._id;
    const { period = '30d' } = req.query;
    
    const daysAgo = period === '90d' ? 90 : period === '7d' ? 7 : 30;
    const startDate = new Date(Date.now() - (daysAgo * 24 * 60 * 60 * 1000));

    // Contact acquisition over time
    const contactAcquisition = await Contact.aggregate([
      {
        $match: {
          userId: userId,
          createdAt: { $gte: startDate }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt"
            }
          },
          newContacts: { $sum: 1 }
        }
      },
      { $sort: { "_id": 1 } }
    ]);

    // Contact sources
    const contactSources = await Contact.aggregate([
      { $match: { userId: userId } },
      {
        $group: {
          _id: '$source',
          count: { $sum: 1 }
        }
      }
    ]);

    // Most used tags
    const popularTags = await Contact.aggregate([
      { $match: { userId: userId } },
      { $unwind: '$tags' },
      {
        $group: {
          _id: '$tags.name',
          count: { $sum: 1 },
          color: { $first: '$tags.color' }
        }
      },
      { $sort: { count: -1 } },
      { $limit: 10 }
    ]);

    // Engagement scores distribution
    const engagementDistribution = await Contact.aggregate([
      { $match: { userId: userId } },
      {
        $bucket: {
          groupBy: '$engagementScore',
          boundaries: [0, 20, 40, 60, 80, 100],
          default: 'other',
          output: {
            count: { $sum: 1 }
          }
        }
      }
    ]);

    res.json({
      acquisition: contactAcquisition.map(item => ({
        date: item._id,
        count: item.newContacts
      })),
      sources: contactSources.reduce((acc, item) => {
        acc[item._id] = item.count;
        return acc;
      }, {}),
      popularTags: popularTags.map(item => ({
        name: item._id,
        count: item.count,
        color: item.color
      })),
      engagement: engagementDistribution.reduce((acc, item) => {
        const key = item._id === 'other' ? '100+' : `${item._id}-${item._id + 19}`;
        acc[key] = item.count;
        return acc;
      }, {})
    });
  } catch (error) {
    console.error('Erro ao buscar analytics de contatos:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/analytics/whatsapp
// @desc    Get WhatsApp connections analytics
// @access  Private
router.get('/whatsapp', async (req, res) => {
  try {
    const userId = req.user._id;
    
    // Get all connections with statistics
    const connections = await WhatsAppConnection.find({ userId })
      .select('name phone status statistics createdAt lastConnection');

    // Calculate total messages across all connections
    const totalStats = connections.reduce((acc, conn) => {
      acc.messagesSent += conn.statistics.messagesSent || 0;
      acc.messagesReceived += conn.statistics.messagesReceived || 0;
      acc.conversationsStarted += conn.statistics.conversationsStarted || 0;
      return acc;
    }, {
      messagesSent: 0,
      messagesReceived: 0,
      conversationsStarted: 0
    });

    // Connection status distribution
    const statusDistribution = connections.reduce((acc, conn) => {
      acc[conn.status] = (acc[conn.status] || 0) + 1;
      return acc;
    }, {});

    // Most active connections
    const activeConnections = connections
      .sort((a, b) => (b.statistics.messagesSent + b.statistics.messagesReceived) - 
                      (a.statistics.messagesSent + a.statistics.messagesReceived))
      .slice(0, 5);

    res.json({
      overview: {
        totalConnections: connections.length,
        ...totalStats
      },
      statusDistribution,
      activeConnections,
      connections: connections.map(conn => ({
        _id: conn._id,
        name: conn.name,
        phone: conn.phone,
        status: conn.status,
        statistics: conn.statistics,
        createdAt: conn.createdAt,
        lastConnection: conn.lastConnection,
        totalActivity: conn.statistics.messagesSent + conn.statistics.messagesReceived
      }))
    });
  } catch (error) {
    console.error('Erro ao buscar analytics do WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/analytics/export/campaigns
// @desc    Export campaigns report
// @access  Private
router.get('/export/campaigns', async (req, res) => {
  try {
    const userId = req.user._id;
    const { startDate, endDate, format = 'json', campaignIds } = req.query;

    const report = await reportExporter.generateCampaignReport(userId, {
      startDate,
      endDate,
      campaignIds: campaignIds ? campaignIds.split(',') : null,
      format
    });

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename=campanhas-report.csv');
      return res.send(report);
    }

    res.json(report);
  } catch (error) {
    console.error('Erro ao exportar relatório de campanhas:', error);
    res.status(500).json({
      message: 'Erro ao exportar relatório',
      code: 'EXPORT_ERROR'
    });
  }
});

// @route   GET /api/analytics/export/contacts
// @desc    Export contacts report
// @access  Private
router.get('/export/contacts', async (req, res) => {
  try {
    const userId = req.user._id;
    const { startDate, endDate, format = 'json', status, tags } = req.query;

    const report = await reportExporter.generateContactReport(userId, {
      startDate,
      endDate,
      status,
      tags: tags ? tags.split(',') : null,
      format
    });

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename=contatos-report.csv');
      return res.send(report);
    }

    res.json(report);
  } catch (error) {
    console.error('Erro ao exportar relatório de contatos:', error);
    res.status(500).json({
      message: 'Erro ao exportar relatório',
      code: 'EXPORT_ERROR'
    });
  }
});

// @route   GET /api/analytics/export/conversations
// @desc    Export conversations report
// @access  Private
router.get('/export/conversations', async (req, res) => {
  try {
    const userId = req.user._id;
    const { startDate, endDate, format = 'json', whatsappConnectionId } = req.query;

    const report = await reportExporter.generateConversationReport(userId, {
      startDate,
      endDate,
      whatsappConnectionId,
      format
    });

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename=conversas-report.csv');
      return res.send(report);
    }

    res.json(report);
  } catch (error) {
    console.error('Erro ao exportar relatório de conversas:', error);
    res.status(500).json({
      message: 'Erro ao exportar relatório',
      code: 'EXPORT_ERROR'
    });
  }
});

// @route   GET /api/analytics/export/consolidated
// @desc    Export consolidated report
// @access  Private
router.get('/export/consolidated', async (req, res) => {
  try {
    const userId = req.user._id;
    const { startDate, endDate } = req.query;

    const report = await reportExporter.generateConsolidatedReport(userId, {
      startDate,
      endDate
    });

    res.json(report);
  } catch (error) {
    console.error('Erro ao exportar relatório consolidado:', error);
    res.status(500).json({
      message: 'Erro ao exportar relatório',
      code: 'EXPORT_ERROR'
    });
  }
});

module.exports = router;