const express = require('express');
const Contact = require('../models/Contact');
const auth = require('../middleware/auth');
const router = express.Router();

// @route   GET /api/crm/leads
// @desc    Obter todos os leads com filtros  
// @access  Private
router.get('/leads', auth, async (req, res) => {
  try {
    const {
      stage,
      status = 'active',
      assignedTo,
      page = 1,
      limit = 20,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    // Construir query
    const query = { status };
    
    if (stage) query.stage = stage;
    if (assignedTo) query.assignedTo = assignedTo;
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { company: { $regex: search, $options: 'i' } }
      ];
    }

    // Ordenação
    const sortOptions = {};
    sortOptions[sortBy] = sortOrder === 'desc' ? -1 : 1;

    // Paginação
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [leads, total] = await Promise.all([
      Lead.find(query)
        .sort(sortOptions)
        .skip(skip)
        .limit(parseInt(limit))
        .populate('assignedTo', 'name email')
        .populate('createdBy', 'name email')
        .lean(),
      Lead.countDocuments(query)
    ]);

    res.json({
      success: true,
      data: {
        leads,
        pagination: {
          current: parseInt(page),
          total: Math.ceil(total / parseInt(limit)),
          count: leads.length,
          totalItems: total
        }
      }
    });
  } catch (error) {
    console.error('Erro ao buscar leads:', error);
    res.status(500).json({
      success: false,
      message: 'Erro interno do servidor'
    });
  }
});

// @route   GET /api/crm/leads/kanban
// @desc    Obter dados para Kanban board
// @access  Private
router.get('/leads/kanban', auth, async (req, res) => {
  try {
    const { assignedTo } = req.query;
    
    // Construir query base
    const baseQuery = { status: 'active' };
    if (assignedTo) baseQuery.assignedTo = assignedTo;

    // Definir estágios do funil
    const stages = ['new', 'contacted', 'qualified', 'proposal', 'negotiation', 'closed_won', 'closed_lost'];
    
    const kanbanData = {
      stages: {},
      totals: {
        leads: 0,
        value: 0
      }
    };

    // Buscar leads por estágio
    for (const stage of stages) {
      const stageQuery = { ...baseQuery, stage };
      
      const leads = await Lead.find(stageQuery)
        .populate('assignedTo', 'name email')
        .sort({ updatedAt: -1 })
        .lean();

      const totalValue = leads.reduce((sum, lead) => sum + (lead.estimatedValue || 0), 0);

      kanbanData.stages[stage] = {
        name: stage,
        leads,
        count: leads.length,
        totalValue
      };

      kanbanData.totals.leads += leads.length;
      kanbanData.totals.value += totalValue;
    }

    res.json({
      success: true,
      data: kanbanData
    });
  } catch (error) {
    console.error('Erro ao buscar dados Kanban:', error);
    res.status(500).json({
      success: false,
      message: 'Erro interno do servidor'
    });
  }
});

// @route   POST /api/crm/leads
// @desc    Criar novo lead
// @access  Private
router.post('/leads', auth, async (req, res) => {
  try {
    const leadData = {
      ...req.body,
      assignedTo: req.user._id,
      createdBy: req.user._id,
      status: 'active',
      stage: req.body.stage || 'new'
    };

    const lead = new Lead(leadData);
    
    // Calcular score inicial
    lead.calculateLeadScore();
    
    await lead.save();

    // Popular dados para resposta
    await lead.populate([
      { path: 'assignedTo', select: 'name email' },
      { path: 'createdBy', select: 'name email' }
    ]);

    res.status(201).json({
      success: true,
      message: 'Lead criado com sucesso',
      data: lead
    });
  } catch (error) {
    console.error('Erro ao criar lead:', error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: 'Dados inválidos',
        errors: Object.values(error.errors).map(err => err.message)
      });
    }
    res.status(500).json({
      success: false,
      message: 'Erro interno do servidor'
    });
  }
});

// @route   PUT /api/crm/leads/:id/stage
// @desc    Mover lead para outro estágio
// @access  Private
router.put('/leads/:id/stage', auth, async (req, res) => {
  try {
    const { stage, reason } = req.body;
    
    const lead = await Lead.findById(req.params.id);

    if (!lead) {
      return res.status(404).json({
        success: false,
        message: 'Lead não encontrado'
      });
    }

    await lead.moveToStage(stage, req.user._id, reason);

    res.json({
      success: true,
      message: `Lead movido para ${stage}`,
      data: lead
    });
  } catch (error) {
    console.error('Erro ao mover lead:', error);
    res.status(500).json({
      success: false,
      message: 'Erro interno do servidor'
    });
  }
});

// @route   GET /api/crm/stats
// @desc    Obter estatísticas do CRM
// @access  Private  
router.get('/stats', auth, async (req, res) => {
  try {
    const { period = '30d', assignedTo } = req.query;
    
    // Calcular data de início baseada no período
    const now = new Date();
    let startDate = new Date();
    
    switch (period) {
      case '7d':
        startDate.setDate(now.getDate() - 7);
        break;
      case '30d':
        startDate.setDate(now.getDate() - 30);
        break;
      case '90d':
        startDate.setDate(now.getDate() - 90);
        break;
      case '1y':
        startDate.setFullYear(now.getFullYear() - 1);
        break;
      default:
        startDate.setDate(now.getDate() - 30);
    }

    // Query base
    const baseQuery = { status: 'active' };
    if (assignedTo) baseQuery.assignedTo = assignedTo;

    // Estatísticas gerais
    const [totalLeads, activeLeads, wonLeads, lostLeads] = await Promise.all([
      Lead.countDocuments(baseQuery),
      Lead.countDocuments({ ...baseQuery, stage: { $nin: ['closed_won', 'closed_lost'] } }),
      Lead.countDocuments({ ...baseQuery, stage: 'closed_won' }),
      Lead.countDocuments({ ...baseQuery, stage: 'closed_lost' })
    ]);

    // Valor total
    const valueStats = await Lead.aggregate([
      { $match: baseQuery },
      {
        $group: {
          _id: null,
          totalValue: { $sum: '$estimatedValue' },
          wonValue: {
            $sum: {
              $cond: [{ $eq: ['$stage', 'closed_won'] }, '$estimatedValue', 0]
            }
          }
        }
      }
    ]);

    const totalValue = valueStats[0]?.totalValue || 0;
    const wonValue = valueStats[0]?.wonValue || 0;
    
    // Taxa de conversão
    const conversionRate = totalLeads > 0 ? (wonLeads / totalLeads) * 100 : 0;

    // Leads por estágio
    const stageStats = await Lead.aggregate([
      { $match: baseQuery },
      { $group: { _id: '$stage', count: { $sum: 1 } } }
    ]);

    const stages = {};
    stageStats.forEach(stat => {
      stages[stat._id] = stat.count;
    });

    res.json({
      success: true,
      data: {
        overview: {
          totalLeads,
          activeLeads,
          wonLeads,
          lostLeads,
          totalValue,
          wonValue,
          conversionRate
        },
        stages,
        period: {
          start: startDate,
          end: now
        }
      }
    });
  } catch (error) {
    console.error('Erro ao buscar estatísticas:', error);
    res.status(500).json({
      success: false,
      message: 'Erro interno do servidor'
    });
  }
});

module.exports = router;