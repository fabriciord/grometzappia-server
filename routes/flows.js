const express = require('express');
const { body, validationResult } = require('express-validator');
const router = express.Router();

// Simplified flow structure for basic implementation
const flows = new Map(); // In-memory storage for demo (should use database)

// @route   GET /api/flows
// @desc    Get all flows for user
// @access  Private
router.get('/', async (req, res) => {
  try {
    const userFlows = Array.from(flows.values()).filter(flow => 
      flow.userId.toString() === req.user._id.toString()
    );

    res.json({
      flows: userFlows,
      count: userFlows.length
    });
  } catch (error) {
    console.error('Erro ao buscar fluxos:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/flows
// @desc    Create new flow
// @access  Private
router.post('/', [
  body('name').trim().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres'),
  body('description').optional().trim()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { name, description, settings, nodes, edges, isActive } = req.body;

    const flow = {
      _id: Date.now().toString(), // Simple ID for demo
      userId: req.user._id,
      name,
      description: description || '',
      settings: settings || {},
      nodes: nodes || [],
      edges: edges || [],
      isActive: isActive || false,
      version: 1,
      statistics: {
        totalExecutions: 0,
        successfulExecutions: 0,
        failedExecutions: 0,
        lastExecution: null
      },
      createdAt: new Date(),
      updatedAt: new Date()
    };

    flows.set(flow._id, flow);

    res.status(201).json({
      success: true,
      message: 'Fluxo criado com sucesso',
      flow
    });
  } catch (error) {
    console.error('Erro ao criar fluxo:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/flows/:id
// @desc    Get single flow
// @access  Private
router.get('/:id', async (req, res) => {
  try {
    const flow = flows.get(req.params.id);

    if (!flow || flow.userId.toString() !== req.user._id.toString()) {
      return res.status(404).json({
        message: 'Fluxo não encontrado',
        code: 'FLOW_NOT_FOUND'
      });
    }

    res.json(flow);
  } catch (error) {
    console.error('Erro ao buscar fluxo:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/flows/:id
// @desc    Update flow
// @access  Private
router.put('/:id', async (req, res) => {
  try {
    const flow = flows.get(req.params.id);

    if (!flow || flow.userId.toString() !== req.user._id.toString()) {
      return res.status(404).json({
        message: 'Fluxo não encontrado',
        code: 'FLOW_NOT_FOUND'
      });
    }

    if (flow.isActive) {
      return res.status(400).json({
        message: 'Não é possível editar fluxo ativo. Desative primeiro.',
        code: 'FLOW_ACTIVE'
      });
    }

    const allowedUpdates = ['name', 'description', 'trigger', 'conditions', 'actions'];
    const updates = {};
    
    allowedUpdates.forEach(field => {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    });

    Object.assign(flow, updates);
    flow.updatedAt = new Date();

    res.json({
      success: true,
      message: 'Fluxo atualizado com sucesso',
      flow
    });
  } catch (error) {
    console.error('Erro ao atualizar fluxo:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   DELETE /api/flows/:id
// @desc    Delete flow
// @access  Private
router.delete('/:id', async (req, res) => {
  try {
    const flow = flows.get(req.params.id);

    if (!flow || flow.userId.toString() !== req.user._id.toString()) {
      return res.status(404).json({
        message: 'Fluxo não encontrado',
        code: 'FLOW_NOT_FOUND'
      });
    }

    if (flow.isActive) {
      return res.status(400).json({
        message: 'Não é possível excluir fluxo ativo. Desative primeiro.',
        code: 'FLOW_ACTIVE'
      });
    }

    flows.delete(req.params.id);

    res.json({
      success: true,
      message: 'Fluxo excluído com sucesso'
    });
  } catch (error) {
    console.error('Erro ao excluir fluxo:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/flows/:id/activate
// @desc    Activate flow
// @access  Private
router.post('/:id/activate', async (req, res) => {
  try {
    const flow = flows.get(req.params.id);

    if (!flow || flow.userId.toString() !== req.user._id.toString()) {
      return res.status(404).json({
        message: 'Fluxo não encontrado',
        code: 'FLOW_NOT_FOUND'
      });
    }

    if (flow.isActive) {
      return res.status(400).json({
        message: 'Fluxo já está ativo',
        code: 'FLOW_ALREADY_ACTIVE'
      });
    }

    // Basic validation
    if (!flow.actions || flow.actions.length === 0) {
      return res.status(400).json({
        message: 'Fluxo deve ter pelo menos uma ação para ser ativado',
        code: 'NO_ACTIONS'
      });
    }

    flow.isActive = true;
    flow.updatedAt = new Date();

    res.json({
      success: true,
      message: 'Fluxo ativado com sucesso',
      flow
    });
  } catch (error) {
    console.error('Erro ao ativar fluxo:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/flows/:id/deactivate
// @desc    Deactivate flow
// @access  Private
router.post('/:id/deactivate', async (req, res) => {
  try {
    const flow = flows.get(req.params.id);

    if (!flow || flow.userId.toString() !== req.user._id.toString()) {
      return res.status(404).json({
        message: 'Fluxo não encontrado',
        code: 'FLOW_NOT_FOUND'
      });
    }

    if (!flow.isActive) {
      return res.status(400).json({
        message: 'Fluxo já está inativo',
        code: 'FLOW_ALREADY_INACTIVE'
      });
    }

    flow.isActive = false;
    flow.updatedAt = new Date();

    res.json({
      success: true,
      message: 'Fluxo desativado com sucesso',
      flow
    });
  } catch (error) {
    console.error('Erro ao desativar fluxo:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/flows/templates
// @desc    Get flow templates
// @access  Private
router.get('/templates/list', async (req, res) => {
  try {
    const templates = [
      {
        id: 'welcome_new_contact',
        name: 'Boas-vindas para Novo Contato',
        description: 'Envia mensagem de boas-vindas automaticamente quando um novo contato é criado',
        trigger: 'contact_created',
        conditions: [],
        actions: [
          {
            type: 'send_message',
            config: {
              message: 'Olá! Seja bem-vindo(a)! Em breve entraremos em contato.',
              delay: 0
            }
          }
        ]
      },
      {
        id: 'follow_up_lead',
        name: 'Follow-up Automático',
        description: 'Envia follow-up automático 24 horas após primeiro contato',
        trigger: 'message_received',
        conditions: [
          {
            field: 'contact.stage',
            operator: 'equals',
            value: 'cold'
          }
        ],
        actions: [
          {
            type: 'wait',
            config: {
              duration: 1440 // 24 horas em minutos
            }
          },
          {
            type: 'send_message',
            config: {
              message: 'Olá! Gostaria de saber se tem alguma dúvida sobre nossos produtos/serviços?'
            }
          }
        ]
      },
      {
        id: 'qualification_bot',
        name: 'Bot de Qualificação',
        description: 'Qualifica leads automaticamente baseado em palavras-chave',
        trigger: 'message_received',
        conditions: [
          {
            field: 'message.text',
            operator: 'contains_any',
            value: ['preço', 'valor', 'custo', 'orçamento']
          }
        ],
        actions: [
          {
            type: 'update_contact',
            config: {
              stage: 'warm'
            }
          },
          {
            type: 'add_tag',
            config: {
              tag: 'Interessado em Preço',
              color: '#f59e0b'
            }
          },
          {
            type: 'send_message',
            config: {
              message: 'Que bom que tem interesse! Vou te passar mais informações sobre nossos valores.'
            }
          }
        ]
      }
    ];

    res.json({
      templates,
      count: templates.length
    });
  } catch (error) {
    console.error('Erro ao buscar templates:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/flows/templates/:templateId/create
// @desc    Create flow from template
// @access  Private
router.post('/templates/:templateId/create', async (req, res) => {
  try {
    // This would get template from database in real implementation
    const templates = {
      'welcome_new_contact': {
        name: 'Boas-vindas para Novo Contato',
        description: 'Envia mensagem de boas-vindas automaticamente quando um novo contato é criado',
        trigger: 'contact_created',
        conditions: [],
        actions: [
          {
            type: 'send_message',
            config: {
              message: 'Olá! Seja bem-vindo(a)! Em breve entraremos em contato.',
              delay: 0
            }
          }
        ]
      }
      // More templates would be here...
    };

    const template = templates[req.params.templateId];
    if (!template) {
      return res.status(404).json({
        message: 'Template não encontrado',
        code: 'TEMPLATE_NOT_FOUND'
      });
    }

    const { name, whatsappConnectionId } = req.body;

    const flow = {
      _id: Date.now().toString(),
      userId: req.user._id,
      name: name || template.name,
      description: template.description,
      trigger: template.trigger,
      conditions: template.conditions,
      actions: template.actions,
      whatsappConnectionId: whatsappConnectionId || null,
      isActive: false,
      statistics: {
        executions: 0,
        successful: 0,
        failed: 0
      },
      createdAt: new Date(),
      updatedAt: new Date()
    };

    flows.set(flow._id, flow);

    res.status(201).json({
      success: true,
      message: 'Fluxo criado a partir do template com sucesso',
      flow
    });
  } catch (error) {
    console.error('Erro ao criar fluxo do template:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

module.exports = router;