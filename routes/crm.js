const express = require('express');
const { body, query, param, validationResult } = require('express-validator');
const Contact = require('../models/Contact');
const router = express.Router();

// @route   GET /api/crm/leads
// @desc    Get leads with filters and pagination
// @access  Private
router.get('/leads', [
  query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
  query('stage').optional().isString(),
  query('assignedTo').optional().isMongoId(),
  query('search').optional().isString(),
  query('minScore').optional().isFloat({ min: 0, max: 100 }),
  query('maxScore').optional().isFloat({ min: 0, max: 100 }),
  query('sortBy').optional().isIn(['createdAt', 'updatedAt', 'score', 'value', 'lastInteractionAt']),
  query('sortOrder').optional().isIn(['asc', 'desc'])
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Parâmetros inválidos',
        errors: errors.array()
      });
    }

    const {
      page = 1,
      limit = 20,
      stage,
      assignedTo,
      search,
      minScore,
      maxScore,
      minValue,
      maxValue,
      priority,
      quality,
      source,
      tags,
      createdAfter,
      createdBefore,
      sortBy = 'updatedAt',
      sortOrder = 'desc'
    } = req.query;

    // Construir filtros
    const filters = {
      stage,
      assignedTo,
      search,
      minScore: minScore ? parseFloat(minScore) : undefined,
      maxScore: maxScore ? parseFloat(maxScore) : undefined,
      minValue: minValue ? parseFloat(minValue) : undefined,
      maxValue: maxValue ? parseFloat(maxValue) : undefined,
      priority,
      quality,
      source,
      tags: tags ? tags.split(',') : undefined,
      createdAfter,
      createdBefore
    };

    // Remover filtros undefined
    Object.keys(filters).forEach(key => {
      if (filters[key] === undefined) delete filters[key];
    });

    // Busca com paginação
    const query = Lead.advancedSearch(req.user._id, filters);
    
    // Aplicar ordenação
    const sortOptions = {};
    sortOptions[sortBy] = sortOrder === 'desc' ? -1 : 1;
    query.sort(sortOptions);

    // Aplicar paginação
    const skip = (parseInt(page) - 1) * parseInt(limit);
    query.skip(skip).limit(parseInt(limit));

    // Popular referências
    query.populate('assignedTo', 'name email')
         .populate('contactId', 'name phone email');

    const leads = await query.exec();
    
    // Contar total para paginação
    const totalQuery = Lead.advancedSearch(req.user._id, filters);
    const total = await totalQuery.countDocuments();

    res.json({
      leads,
      pagination: {
        current: parseInt(page),
        pages: Math.ceil(total / parseInt(limit)),
        total,
        limit: parseInt(limit)
      }
    });
  } catch (error) {
    console.error('Erro ao buscar leads:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/crm/leads
// @desc    Create new lead
// @access  Private
router.post('/leads', [
  body('name').trim().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres'),
  body('phone').trim().isLength({ min: 10 }).withMessage('Telefone deve ter pelo menos 10 dígitos'),
  body('email').optional().isEmail().withMessage('Email inválido'),
  body('stage').optional().isString(),
  body('value').optional().isFloat({ min: 0 }).withMessage('Valor deve ser positivo'),
  body('assignedTo').optional().isMongoId().withMessage('ID do usuário inválido')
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
      phone,
      email,
      whatsappNumber,
      company,
      position,
      stage = 'prospect',
      value = 0,
      source = 'manual',
      sourceDetails,
      assignedTo,
      tags = [],
      customFields = [],
      priority = 'medium'
    } = req.body;

    // Verificar se já existe lead com este telefone/whatsapp
    const existingLead = await Lead.findOne({
      userId: req.user._id,
      $or: [
        { phone },
        { whatsappNumber: phone },
        { whatsappNumber }
      ].filter(Boolean)
    });

    if (existingLead) {
      return res.status(400).json({
        message: 'Já existe um lead com este número de telefone',
        code: 'LEAD_EXISTS',
        existingLead: existingLead._id
      });
    }

    // Criar o lead
    const lead = new Lead({
      userId: req.user._id,
      name,
      phone,
      email,
      whatsappNumber: whatsappNumber || phone,
      company,
      position,
      stage,
      value,
      source,
      sourceDetails,
      assignedTo,
      tags,
      customFields,
      priority,
      statistics: {
        firstContactAt: new Date()
      }
    });

    // Calcular pontuação inicial
    const crmConfig = await CrmConfig.findOne({ userId: req.user._id });
    if (crmConfig) {
      lead.score = crmConfig.calculateScore(lead);
    }

    await lead.save();

    // Popular referências para retorno
    await lead.populate('assignedTo', 'name email');

    // Adicionar interação inicial
    await lead.addInteraction('note', 'Lead criado manualmente', {
      source,
      sourceDetails
    }, req.user._id);

    res.status(201).json({
      success: true,
      message: 'Lead criado com sucesso',
      lead
    });
  } catch (error) {
    console.error('Erro ao criar lead:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/crm/leads/:id
// @desc    Get single lead with full details
// @access  Private
router.get('/leads/:id', [
  param('id').isMongoId().withMessage('ID do lead inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'ID inválido',
        errors: errors.array()
      });
    }

    const lead = await Lead.findOne({
      _id: req.params.id,
      userId: req.user._id
    })
    .populate('assignedTo', 'name email avatar')
    .populate('contactId', 'name phone email avatar')
    .populate('conversationId');

    if (!lead) {
      return res.status(404).json({
        message: 'Lead não encontrado',
        code: 'LEAD_NOT_FOUND'
      });
    }

    res.json({ lead });
  } catch (error) {
    console.error('Erro ao buscar lead:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/crm/leads/:id
// @desc    Update lead
// @access  Private
router.put('/leads/:id', [
  param('id').isMongoId().withMessage('ID do lead inválido'),
  body('name').optional().trim().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres'),
  body('email').optional().isEmail().withMessage('Email inválido'),
  body('value').optional().isFloat({ min: 0 }).withMessage('Valor deve ser positivo'),
  body('score').optional().isFloat({ min: 0, max: 100 }).withMessage('Score deve ser entre 0 e 100')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const lead = await Lead.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!lead) {
      return res.status(404).json({
        message: 'Lead não encontrado',
        code: 'LEAD_NOT_FOUND'
      });
    }

    const updateData = { ...req.body };
    delete updateData.userId; // Não permitir alteração do usuário
    delete updateData._id;
    delete updateData.createdAt;

    // Atualizar campos
    Object.keys(updateData).forEach(key => {
      if (updateData[key] !== undefined) {
        lead[key] = updateData[key];
      }
    });

    await lead.save();

    // Popular referências para retorno
    await lead.populate('assignedTo', 'name email');

    res.json({
      success: true,
      message: 'Lead atualizado com sucesso',
      lead
    });
  } catch (error) {
    console.error('Erro ao atualizar lead:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/crm/leads/:id/stage
// @desc    Change lead stage
// @access  Private
router.put('/leads/:id/stage', [
  param('id').isMongoId().withMessage('ID do lead inválido'),
  body('stage').isString().withMessage('Estágio é obrigatório'),
  body('note').optional().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { stage, note } = req.body;

    const lead = await Lead.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!lead) {
      return res.status(404).json({
        message: 'Lead não encontrado',
        code: 'LEAD_NOT_FOUND'
      });
    }

    // Verificar se o estágio é válido
    const crmConfig = await CrmConfig.findOne({ userId: req.user._id });
    if (crmConfig) {
      const validStage = crmConfig.getStageByKey(stage);
      if (!validStage) {
        return res.status(400).json({
          message: 'Estágio inválido',
          code: 'INVALID_STAGE'
        });
      }
    }

    await lead.changeStage(stage, req.user._id, note);

    res.json({
      success: true,
      message: 'Estágio alterado com sucesso',
      lead
    });
  } catch (error) {
    console.error('Erro ao alterar estágio:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/crm/leads/:id/interactions
// @desc    Add interaction to lead
// @access  Private
router.post('/leads/:id/interactions', [
  param('id').isMongoId().withMessage('ID do lead inválido'),
  body('type').isIn(['message', 'call', 'email', 'note']).withMessage('Tipo de interação inválido'),
  body('content').trim().isLength({ min: 1 }).withMessage('Conteúdo é obrigatório')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { type, content, metadata = {} } = req.body;

    const lead = await Lead.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!lead) {
      return res.status(404).json({
        message: 'Lead não encontrado',
        code: 'LEAD_NOT_FOUND'
      });
    }

    await lead.addInteraction(type, content, metadata, req.user._id);

    // Recalcular pontuação
    const crmConfig = await CrmConfig.findOne({ userId: req.user._id });
    if (crmConfig) {
      const newScore = crmConfig.calculateScore(lead);
      if (newScore !== lead.score) {
        await lead.updateScore(newScore, 'Pontuação atualizada automaticamente', req.user._id);
      }
    }

    res.json({
      success: true,
      message: 'Interação adicionada com sucesso',
      lead
    });
  } catch (error) {
    console.error('Erro ao adicionar interação:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   DELETE /api/crm/leads/:id
// @desc    Delete lead
// @access  Private
router.delete('/leads/:id', [
  param('id').isMongoId().withMessage('ID do lead inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'ID inválido',
        errors: errors.array()
      });
    }

    const lead = await Lead.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!lead) {
      return res.status(404).json({
        message: 'Lead não encontrado',
        code: 'LEAD_NOT_FOUND'
      });
    }

    res.json({
      success: true,
      message: 'Lead excluído com sucesso'
    });
  } catch (error) {
    console.error('Erro ao excluir lead:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/crm/pipeline/stats
// @desc    Get pipeline statistics
// @access  Private
router.get('/pipeline/stats', [
  query('startDate').optional().isISO8601().withMessage('Data inicial inválida'),
  query('endDate').optional().isISO8601().withMessage('Data final inválida')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Parâmetros inválidos',
        errors: errors.array()
      });
    }

    const { startDate, endDate } = req.query;
    const dateRange = {};
    
    if (startDate) dateRange.start = new Date(startDate);
    if (endDate) dateRange.end = new Date(endDate);

    // Estatísticas do pipeline
    const pipelineStats = await Lead.getPipelineStats(req.user._id, dateRange);
    
    // Estatísticas gerais
    const generalStats = await Lead.aggregate([
      { $match: { userId: req.user._id } },
      {
        $group: {
          _id: null,
          totalLeads: { $sum: 1 },
          totalValue: { $sum: '$value' },
          avgScore: { $avg: '$score' },
          avgDaysInPipeline: { $avg: '$statistics.totalDaysInPipeline' },
          conversionRate: {
            $avg: {
              $cond: [
                { $in: ['$stage', ['closed_won']] },
                1,
                0
              ]
            }
          }
        }
      }
    ]);

    // Leads por fonte
    const leadsBySource = await Lead.aggregate([
      { $match: { userId: req.user._id } },
      {
        $group: {
          _id: '$source',
          count: { $sum: 1 },
          totalValue: { $sum: '$value' },
          avgScore: { $avg: '$score' }
        }
      }
    ]);

    // Performance por período (últimos 30 dias)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    const periodStats = await Lead.aggregate([
      {
        $match: {
          userId: req.user._id,
          createdAt: { $gte: thirtyDaysAgo }
        }
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
            day: { $dayOfMonth: '$createdAt' }
          },
          count: { $sum: 1 },
          totalValue: { $sum: '$value' }
        }
      },
      { $sort: { '_id.year': 1, '_id.month': 1, '_id.day': 1 } }
    ]);

    res.json({
      pipeline: pipelineStats[0] || { stages: [], totalLeads: 0, totalPipelineValue: 0 },
      general: generalStats[0] || { 
        totalLeads: 0, 
        totalValue: 0, 
        avgScore: 0, 
        avgDaysInPipeline: 0, 
        conversionRate: 0 
      },
      bySource: leadsBySource,
      period: periodStats
    });
  } catch (error) {
    console.error('Erro ao buscar estatísticas:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

module.exports = router;
