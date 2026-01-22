const express = require('express');
const { body, validationResult } = require('express-validator');
const Campaign = require('../models/Campaign');
const Contact = require('../models/Contact');
const WhatsAppConnection = require('../models/WhatsAppConnection');
const router = express.Router();

// Helper to build campaigns overview stats
async function getCampaignsOverview(userId) {
  const total = await Campaign.countDocuments({ userId });
  const byStatus = await Campaign.aggregate([
    { $match: { userId } },
    { $group: { _id: '$status', count: { $sum: 1 } } }
  ]);

  const recentCampaigns = await Campaign.find({ userId })
    .populate('whatsappConnectionId', 'name phone')
    .sort({ createdAt: -1 })
    .limit(5);

  const statusCounts = byStatus.reduce((acc, item) => {
    acc[item._id] = item.count;
    return acc;
  }, {});

  return {
    overview: {
      total,
      byStatus: {
        draft: statusCounts.draft || 0,
        running: statusCounts.running || 0,
        paused: statusCounts.paused || 0,
        completed: statusCounts.completed || 0,
        failed: statusCounts.failed || 0
      }
    },
    recentCampaigns
  };
}

// NOTE: Defina rotas estáticas antes de ":id" para evitar conflitos
// @route   GET /api/campaigns/stats
// @desc    Get campaigns statistics (alias de /stats/overview)
// @access  Private
router.get('/stats', async (req, res) => {
  try {
    const data = await getCampaignsOverview(req.user._id);
    res.json(data);
  } catch (error) {
    console.error('Erro ao buscar estatísticas de campanhas:', error);
    res.status(500).json({ message: 'Erro interno do servidor', code: 'INTERNAL_ERROR' });
  }
});

// @route   GET /api/campaigns
// @desc    Get campaigns
// @access  Private
router.get('/', async (req, res) => {
  try {
    const { page = 1, limit = 20, status, type } = req.query;
    
    const query = { userId: req.user._id };
    if (status) query.status = status;
    if (type) query.type = type;

    const campaigns = await Campaign.find(query)
      .populate('whatsappConnectionId', 'name phone')
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await Campaign.countDocuments(query);

    res.json({
      campaigns,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Erro ao buscar campanhas:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/campaigns
// @desc    Create campaign
// @access  Private
router.post('/', [
  body('name').trim().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres'),
  body('whatsappConnectionId').isMongoId().withMessage('Conexão WhatsApp inválida'),
  body('message').trim().isLength({ min: 1 }).withMessage('Mensagem é obrigatória'),
  body('type').isIn(['immediate', 'scheduled', 'drip']).withMessage('Tipo inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { 
      name, 
      whatsappConnectionId, 
      message, 
      type, 
      scheduledFor, 
      targetContacts, 
      filters 
    } = req.body;

    // Verify WhatsApp connection belongs to user
    const connection = await WhatsAppConnection.findOne({
      _id: whatsappConnectionId,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(400).json({
        message: 'Conexão WhatsApp não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    // Mapear formato da API para o schema Campaign
    const scheduleType = type === 'scheduled' ? 'scheduled' : (type === 'drip' ? 'recurring' : 'immediate');
    const campaignType = type === 'drip' ? 'drip' : 'broadcast';

    const normalizedFilters = {
      stage: Array.isArray(filters?.stage) ? filters.stage : (filters?.stage ? [filters.stage] : []),
      status: Array.isArray(filters?.status) ? filters.status : (filters?.status ? [filters.status] : []),
      // dateRange opcional; não mapeado por enquanto
    };

    const campaign = new Campaign({
      userId: req.user._id,
      whatsappConnectionId,
      name,
      type: campaignType,
      status: type === 'immediate' ? 'running' : 'draft',
      content: {
        message: { text: message }
      },
      targeting: {
        contacts: Array.isArray(targetContacts) ? targetContacts : [],
        tags: Array.isArray(filters?.tags) ? filters.tags : (filters?.tags ? [filters.tags] : []),
        filters: normalizedFilters
      },
      schedule: {
        type: scheduleType,
        scheduledAt: type === 'scheduled' ? scheduledFor : undefined
      }
    });

    await campaign.save();

    // If immediate campaign, start processing
    if (type === 'immediate') {
      processImmediateCampaign(campaign._id);
    }

    res.status(201).json({
      success: true,
      message: 'Campanha criada com sucesso',
      campaign
    });
  } catch (error) {
    console.error('Erro ao criar campanha:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/campaigns/:id
// @desc    Get single campaign
// @access  Private
router.get('/:id', async (req, res) => {
  try {
    // Validação de ObjectId para evitar CastError quando path for, por exemplo, "stats"
    const { id } = req.params;
    const isValidObjectId = require('mongoose').Types.ObjectId.isValid(id);
    if (!isValidObjectId) {
      return res.status(400).json({ message: 'ID inválido', code: 'INVALID_ID' });
    }
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      userId: req.user._id
    }).populate('whatsappConnectionId', 'name phone status');

    if (!campaign) {
      return res.status(404).json({
        message: 'Campanha não encontrada',
        code: 'CAMPAIGN_NOT_FOUND'
      });
    }

    res.json(campaign);
  } catch (error) {
    console.error('Erro ao buscar campanha:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/campaigns/:id
// @desc    Update campaign
// @access  Private
router.put('/:id', async (req, res) => {
  try {
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!campaign) {
      return res.status(404).json({
        message: 'Campanha não encontrada',
        code: 'CAMPAIGN_NOT_FOUND'
      });
    }

    if (campaign.status === 'completed' || campaign.status === 'running') {
      return res.status(400).json({
        message: 'Não é possível editar campanha em execução ou finalizada',
        code: 'CAMPAIGN_IMMUTABLE'
      });
    }

    const allowedUpdates = ['name', 'message', 'scheduledFor', 'targetContacts', 'filters'];
    const updates = {};
    
    allowedUpdates.forEach(field => {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    });

    Object.assign(campaign, updates);
    campaign.updatedAt = new Date();
    await campaign.save();

    res.json({
      success: true,
      message: 'Campanha atualizada com sucesso',
      campaign
    });
  } catch (error) {
    console.error('Erro ao atualizar campanha:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   DELETE /api/campaigns/:id
// @desc    Delete campaign
// @access  Private
router.delete('/:id', async (req, res) => {
  try {
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!campaign) {
      return res.status(404).json({
        message: 'Campanha não encontrada',
        code: 'CAMPAIGN_NOT_FOUND'
      });
    }

    if (campaign.status === 'running') {
      return res.status(400).json({
        message: 'Não é possível excluir campanha em execução',
        code: 'CAMPAIGN_RUNNING'
      });
    }

    await Campaign.findByIdAndDelete(req.params.id);

    res.json({
      success: true,
      message: 'Campanha excluída com sucesso'
    });
  } catch (error) {
    console.error('Erro ao excluir campanha:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/campaigns/:id/start
// @desc    Start campaign
// @access  Private
router.post('/:id/start', async (req, res) => {
  try {
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!campaign) {
      return res.status(404).json({
        message: 'Campanha não encontrada',
        code: 'CAMPAIGN_NOT_FOUND'
      });
    }

    if (campaign.status !== 'draft') {
      return res.status(400).json({
        message: 'Apenas campanhas em rascunho podem ser iniciadas',
        code: 'INVALID_STATUS'
      });
    }

    campaign.status = 'running';
    campaign.startedAt = new Date();
    await campaign.save();

    // Process campaign
    processImmediateCampaign(campaign._id);

    res.json({
      success: true,
      message: 'Campanha iniciada com sucesso',
      campaign
    });
  } catch (error) {
    console.error('Erro ao iniciar campanha:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/campaigns/:id/pause
// @desc    Pause campaign
// @access  Private
router.post('/:id/pause', async (req, res) => {
  try {
    const campaign = await Campaign.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!campaign) {
      return res.status(404).json({
        message: 'Campanha não encontrada',
        code: 'CAMPAIGN_NOT_FOUND'
      });
    }

    if (campaign.status !== 'running') {
      return res.status(400).json({
        message: 'Apenas campanhas em execução podem ser pausadas',
        code: 'INVALID_STATUS'
      });
    }

    campaign.status = 'paused';
    await campaign.save();

    res.json({
      success: true,
      message: 'Campanha pausada com sucesso',
      campaign
    });
  } catch (error) {
    console.error('Erro ao pausar campanha:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/campaigns/stats/overview
// @desc    Get campaigns statistics
// @access  Private
router.get('/stats/overview', async (req, res) => {
  try {
    const data = await getCampaignsOverview(req.user._id);
    res.json(data);
  } catch (error) {
    console.error('Erro ao buscar estatísticas de campanhas:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// Helper function to process immediate campaigns
async function processImmediateCampaign(campaignId) {
  try {
    const campaign = await Campaign.findById(campaignId)
      .populate('whatsappConnectionId');
    
    if (!campaign) return;

    let contacts = [];
    
    // Obter contatos alvo com base no targeting
    const targeting = campaign.targeting || {};
    if (Array.isArray(targeting.contacts) && targeting.contacts.length > 0) {
      contacts = await Contact.find({
        _id: { $in: targeting.contacts },
        userId: campaign.userId
      });
    } else {
      const query = { userId: campaign.userId };
      // Filtros por status/estágio
      if (Array.isArray(targeting.filters?.status) && targeting.filters.status.length > 0) {
        query.status = { $in: targeting.filters.status };
      }
      if (Array.isArray(targeting.filters?.stage) && targeting.filters.stage.length > 0) {
        query.stage = { $in: targeting.filters.stage };
      }
      // Filtro por tags (campo é tags.name no Contact)
      if (Array.isArray(targeting.tags) && targeting.tags.length > 0) {
        query['tags.name'] = { $in: targeting.tags };
      }
      contacts = await Contact.find(query);
    }

    // Simulate sending messages (here would integrate with Baileys)
    const results = {
      sent: 0,
      failed: 0,
      total: contacts.length
    };

    const text = campaign.content?.message?.text || '';
    for (const contact of contacts) {
      try {
        // Simulate message sending
        console.log(`Sending campaign message to ${contact.phone}: ${text}`);
        
        // In real implementation, send via WhatsApp API
        // await sendWhatsAppMessage(campaign.whatsappConnectionId, contact.phone, campaign.message);
        
        results.sent += 1;
        
        // Add small delay to avoid rate limits
        await new Promise(resolve => setTimeout(resolve, 1000));
      } catch (error) {
        console.error(`Failed to send to ${contact.phone}:`, error);
        results.failed += 1;
      }
    }

    // Update campaign with results
    campaign.results = results;
    campaign.status = 'completed';
    campaign.completedAt = new Date();
    await campaign.save();

    console.log(`Campaign ${campaignId} completed:`, results);
  } catch (error) {
    console.error('Error processing campaign:', error);
    
    // Mark campaign as failed
    await Campaign.findByIdAndUpdate(campaignId, {
      status: 'failed',
      completedAt: new Date()
    });
  }
}

module.exports = router;