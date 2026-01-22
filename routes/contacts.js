const express = require('express');
const { body, validationResult } = require('express-validator');
const Contact = require('../models/Contact');
const { authenticateToken, validateOwnership } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/contacts
// @desc    Get all contacts for user
// @access  Private
router.get('/', authenticateToken, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      search,
      status,
      stage,
      tags,
      whatsappConnectionId,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    const query = { userId: req.user._id };

    // Add filters
    if (whatsappConnectionId) {
      query.whatsappConnectionId = whatsappConnectionId;
    }

    if (status) {
      query.status = { $in: status.split(',') };
    }

    if (stage) {
      query.stage = { $in: stage.split(',') };
    }

    if (tags) {
      query['tags.name'] = { $in: tags.split(',') };
    }

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }

    const sortObj = {};
    sortObj[sortBy] = sortOrder === 'desc' ? -1 : 1;

    const skip = (page - 1) * limit;

    const [contacts, total] = await Promise.all([
      Contact.find(query)
        .populate('whatsappConnectionId', 'name phone')
        .sort(sortObj)
        .skip(skip)
        .limit(parseInt(limit)),
      Contact.countDocuments(query)
    ]);

    // Add engagement scores
    const contactsWithScores = contacts.map(contact => ({
      ...contact.toObject(),
      engagementScore: contact.getEngagementScore()
    }));

    res.json({
      contacts: contactsWithScores,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Get contacts error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/contacts
// @desc    Create new contact
// @access  Private
router.post('/', authenticateToken, [
  body('phone').notEmpty().withMessage('Telefone é obrigatório'),
  body('whatsappConnectionId').notEmpty().withMessage('Conexão WhatsApp é obrigatória'),
  body('name').optional().trim(),
  body('email').optional().isEmail().withMessage('Email inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { phone, name, email, whatsappConnectionId, tags, customFields } = req.body;

    // Check if contact already exists
    const existingContact = await Contact.findOne({
      userId: req.user._id,
      phone,
      whatsappConnectionId
    });

    if (existingContact) {
      return res.status(400).json({
        message: 'Contato já existe para este número',
        code: 'CONTACT_EXISTS'
      });
    }

    const contact = new Contact({
      userId: req.user._id,
      whatsappConnectionId,
      phone,
      name,
      email,
      tags: tags || [],
      customFields: customFields || {},
      source: 'manual'
    });

    await contact.save();
    await contact.populate('whatsappConnectionId', 'name phone');

    res.status(201).json({
      message: 'Contato criado com sucesso',
      contact: {
        ...contact.toObject(),
        engagementScore: contact.getEngagementScore()
      }
    });
  } catch (error) {
    console.error('Create contact error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/contacts/:id
// @desc    Get contact by ID
// @access  Private
router.get('/:id', authenticateToken, validateOwnership(Contact), async (req, res) => {
  try {
    const contact = await Contact.findById(req.params.id)
      .populate('whatsappConnectionId', 'name phone')
      .populate('notes.createdBy', 'name email');

    res.json({
      contact: {
        ...contact.toObject(),
        engagementScore: contact.getEngagementScore()
      }
    });
  } catch (error) {
    console.error('Get contact error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/contacts/:id
// @desc    Update contact
// @access  Private
router.put('/:id', authenticateToken, validateOwnership(Contact), [
  body('name').optional().trim(),
  body('email').optional().isEmail().withMessage('Email inválido'),
  body('status').optional().isIn(['lead', 'prospect', 'customer', 'blocked']).withMessage('Status inválido'),
  body('stage').optional().isIn(['cold', 'warm', 'hot', 'negotiation', 'closed-won', 'closed-lost']).withMessage('Stage inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { name, email, status, stage, tags, customFields } = req.body;

    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (email !== undefined) updateData.email = email;
    if (status !== undefined) updateData.status = status;
    if (stage !== undefined) updateData.stage = stage;
    if (tags !== undefined) updateData.tags = tags;
    if (customFields !== undefined) updateData.customFields = customFields;

    const contact = await Contact.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    ).populate('whatsappConnectionId', 'name phone');

    res.json({
      message: 'Contato atualizado com sucesso',
      contact: {
        ...contact.toObject(),
        engagementScore: contact.getEngagementScore()
      }
    });
  } catch (error) {
    console.error('Update contact error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   DELETE /api/contacts/:id
// @desc    Delete contact
// @access  Private
router.delete('/:id', authenticateToken, validateOwnership(Contact), async (req, res) => {
  try {
    await Contact.findByIdAndDelete(req.params.id);

    res.json({
      message: 'Contato excluído com sucesso'
    });
  } catch (error) {
    console.error('Delete contact error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/contacts/:id/notes
// @desc    Add note to contact
// @access  Private
router.post('/:id/notes', authenticateToken, validateOwnership(Contact), [
  body('content').notEmpty().withMessage('Conteúdo da nota é obrigatório')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { content } = req.body;
    const contact = req.resource;

    await contact.addNote(content, req.user._id);

    res.status(201).json({
      message: 'Nota adicionada com sucesso'
    });
  } catch (error) {
    console.error('Add note error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/contacts/:id/tags
// @desc    Add tag to contact
// @access  Private
router.post('/:id/tags', authenticateToken, validateOwnership(Contact), [
  body('name').notEmpty().withMessage('Nome da tag é obrigatório'),
  body('color').optional().isHexColor().withMessage('Cor deve ser um hex válido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { name, color } = req.body;
    const contact = req.resource;

    await contact.addTag(name, color);

    res.json({
      message: 'Tag adicionada com sucesso'
    });
  } catch (error) {
    console.error('Add tag error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   DELETE /api/contacts/:id/tags/:tagName
// @desc    Remove tag from contact
// @access  Private
router.delete('/:id/tags/:tagName', authenticateToken, validateOwnership(Contact), async (req, res) => {
  try {
    const { tagName } = req.params;
    const contact = req.resource;

    await contact.removeTag(tagName);

    res.json({
      message: 'Tag removida com sucesso'
    });
  } catch (error) {
    console.error('Remove tag error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/contacts/stats/overview
// @desc    Get contacts statistics overview
// @access  Private
router.get('/stats/overview', authenticateToken, async (req, res) => {
  try {
    const { whatsappConnectionId } = req.query;

    const baseQuery = { userId: req.user._id };
    if (whatsappConnectionId) {
      baseQuery.whatsappConnectionId = whatsappConnectionId;
    }

    const [
      totalContacts,
      leadContacts,
      prospectContacts,
      customerContacts,
      blockedContacts,
      stageStats,
      recentContacts
    ] = await Promise.all([
      Contact.countDocuments(baseQuery),
      Contact.countDocuments({ ...baseQuery, status: 'lead' }),
      Contact.countDocuments({ ...baseQuery, status: 'prospect' }),
      Contact.countDocuments({ ...baseQuery, status: 'customer' }),
      Contact.countDocuments({ ...baseQuery, status: 'blocked' }),
      Contact.aggregate([
        { $match: baseQuery },
        { $group: { _id: '$stage', count: { $sum: 1 } } }
      ]),
      Contact.find(baseQuery)
        .sort({ createdAt: -1 })
        .limit(5)
        .populate('whatsappConnectionId', 'name')
    ]);

    res.json({
      overview: {
        total: totalContacts,
        byStatus: {
          leads: leadContacts,
          prospects: prospectContacts,
          customers: customerContacts,
          blocked: blockedContacts
        },
        byStage: stageStats.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {})
      },
      recentContacts
    });
  } catch (error) {
    console.error('Get contacts stats error:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

module.exports = router;