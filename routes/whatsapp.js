const express = require('express');
const { body, validationResult } = require('express-validator');
const WhatsAppConnection = require('../models/WhatsAppConnection');
const whatsappService = require('../services/whatsappService');
const router = express.Router();

// @route   GET /api/whatsapp
// @desc    Get WhatsApp connections
// @access  Private
router.get('/', async (req, res) => {
  try {
    const connections = await WhatsAppConnection.find({ userId: req.user._id })
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      connections,
      count: connections.length
    });
  } catch (error) {
    console.error('Erro ao buscar conexões WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/whatsapp
// @desc    Create new WhatsApp connection
// @access  Private
router.post('/', [
  body('name').trim().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres'),
  body('phone').matches(/^[\+]?[1-9][\d]{0,15}$/).withMessage('Número de telefone inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const { name, phone } = req.body;

    // Check if phone already exists for this user
    const existingConnection = await WhatsAppConnection.findOne({
      userId: req.user._id,
      phone
    });

    if (existingConnection) {
      return res.status(400).json({
        message: 'Já existe uma conexão com este número',
        code: 'PHONE_EXISTS'
      });
    }

    const connection = new WhatsAppConnection({
      userId: req.user._id,
      name,
      phone,
      status: 'disconnected'
    });

    await connection.save();

    res.status(201).json({
      success: true,
      message: 'Conexão WhatsApp criada com sucesso',
      connection
    });
  } catch (error) {
    console.error('Erro ao criar conexão WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/whatsapp/:id
// @desc    Get specific WhatsApp connection
// @access  Private
router.get('/:id', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    res.json({
      success: true,
      connection
    });
  } catch (error) {
    console.error('Erro ao buscar conexão WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/whatsapp/:id/connect
// @desc    Connect to WhatsApp
// @access  Private
router.post('/:id/connect', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    // Check if already connecting or connected
    if (connection.status === 'connected') {
      return res.status(400).json({
        message: 'WhatsApp já está conectado',
        code: 'ALREADY_CONNECTED'
      });
    }

    if (connection.status === 'connecting') {
      // Return current QR code if available
      const qrCode = whatsappService.getQRCode(req.params.id);
      return res.json({
        success: true,
        message: 'Conexão já em andamento',
        qrCode: qrCode
      });
    }

    // Update status to connecting
    connection.status = 'connecting';
    connection.qrCode = null;
    await connection.save();

    // Start real WhatsApp connection
    console.log(`🔄 Starting WhatsApp connection for ${connection.name} (${req.params.id})`);
    
    try {
      await whatsappService.createConnection(req.params.id, req.user._id);
      
      res.json({
        success: true,
        message: 'Iniciando conexão WhatsApp. O QR Code aparecerá em breve...',
        qrCode: null
      });
    } catch (serviceError) {
      console.error('❌ WhatsApp service error:', serviceError);
      
      // Update status to error
      connection.status = 'error';
      await connection.save();
      
      res.status(500).json({
        message: 'Erro ao inicializar conexão WhatsApp: ' + serviceError.message,
        code: 'CONNECTION_INIT_ERROR'
      });
    }
  } catch (error) {
    console.error('Erro ao conectar WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/whatsapp/:id/disconnect
// @desc    Disconnect from WhatsApp
// @access  Private
router.post('/:id/disconnect', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    // Disconnect using WhatsApp service
    try {
      await whatsappService.disconnect(req.params.id);
      
      res.json({
        success: true,
        message: 'WhatsApp desconectado com sucesso'
      });
    } catch (serviceError) {
      console.error('WhatsApp service disconnect error:', serviceError);
      
      // Force update status even if service fails
      await WhatsAppConnection.findByIdAndUpdate(req.params.id, {
        status: 'disconnected',
        qrCode: null
      });
      
      res.json({
        success: true,
        message: 'WhatsApp desconectado (forçado)'
      });
    }
  } catch (error) {
    console.error('Erro ao desconectar WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/whatsapp/:id/reset
// @desc    Reset WhatsApp connection (clear session)
// @access  Private
router.post('/:id/reset', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    console.log(`🔄 Resetting WhatsApp connection: ${req.params.id}`);

    // Clear corrupted session
    try {
      await whatsappService.clearCorruptedSession(req.params.id);
      
      // Update status to disconnected
      await WhatsAppConnection.findByIdAndUpdate(req.params.id, {
        status: 'disconnected',
        qrCode: null,
        updatedAt: new Date()
      });
      
      res.json({
        success: true,
        message: 'Sessão WhatsApp resetada com sucesso. Você pode tentar conectar novamente.'
      });
    } catch (serviceError) {
      console.error('WhatsApp service reset error:', serviceError);
      
      res.status(500).json({
        message: 'Erro ao resetar sessão WhatsApp',
        code: 'RESET_ERROR'
      });
    }
  } catch (error) {
    console.error('Erro ao resetar WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/whatsapp/:id/reconnect
// @desc    Try to reconnect existing WhatsApp session
// @access  Private
router.post('/:id/reconnect', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    console.log(`🔄 Attempting to reconnect existing session: ${req.params.id}`);

    // Verificar se existe sessão válida
    const hasSession = whatsappService.hasValidSession(req.params.id);
    
    if (!hasSession) {
      return res.status(400).json({
        message: 'Nenhuma sessão encontrada. Use "Conectar" para gerar novo QR Code.',
        code: 'NO_SESSION_FOUND'
      });
    }

    // Tentar reconectar com sessão existente
    try {
      // Update status to connecting
      await WhatsAppConnection.findByIdAndUpdate(req.params.id, {
        status: 'connecting',
        qrCode: null,
        updatedAt: new Date()
      });

      await whatsappService.createConnection(req.params.id, req.user._id);
      
      res.json({
        success: true,
        message: 'Tentando reconectar com sessão existente...'
      });
    } catch (serviceError) {
      console.error('WhatsApp service reconnect error:', serviceError);
      
      // Update status back to error
      await WhatsAppConnection.findByIdAndUpdate(req.params.id, {
        status: 'error'
      });
      
      res.status(500).json({
        message: 'Erro ao reconectar sessão WhatsApp. Tente resetar e conectar novamente.',
        code: 'RECONNECT_ERROR'
      });
    }
  } catch (error) {
    console.error('Erro ao reconectar WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   DELETE /api/whatsapp/:id
// @desc    Delete WhatsApp connection
// @access  Private
router.delete('/:id', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    await connection.deleteOne();

    res.json({
      success: true,
      message: 'Conexão removida com sucesso'
    });
  } catch (error) {
    console.error('Erro ao remover conexão WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/whatsapp/:id/qr
// @desc    Get QR Code for WhatsApp connection
// @access  Private
router.get('/:id/qr', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    // Try to get QR code from service first (most current), then from database
    const serviceQR = whatsappService.getQRCode(req.params.id);
    let qrCode = serviceQR || connection.qrCode;

    if (!qrCode) {
      // Generate demo QR code if connection is in connecting state
      if (connection.status === 'connecting') {
        try {
          const QRCode = require('qrcode');
          const demoQR = await QRCode.toDataURL(`Demo WhatsApp QR - ${connection._id} - ${new Date().toISOString()}`, { 
            width: 256,
            margin: 1 
          });
          
          // Update connection with demo QR
          await WhatsAppConnection.findByIdAndUpdate(req.params.id, {
            qrCode: demoQR
          });
          
          console.log('Generated demo QR code for connection:', req.params.id);
          
          return res.json({
            success: true,
            qrCode: demoQR,
            status: connection.status,
            isConnected: false,
            isDemo: true
          });
        } catch (qrError) {
          console.error('Error generating demo QR:', qrError);
        }
      }
      
      return res.status(400).json({
        message: 'QR Code não disponível. Inicie a conexão primeiro.',
        code: 'QR_CODE_NOT_AVAILABLE'
      });
    }

    res.json({
      success: true,
      qrCode: qrCode,
      status: connection.status,
      isConnected: whatsappService.isConnected(req.params.id)
    });
  } catch (error) {
    console.error('Erro ao obter QR Code:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   POST /api/whatsapp/:id/send
// @desc    Send WhatsApp message
// @access  Private
router.post('/:id/send', [
  body('to').matches(/^[\+]?[1-9][\d]{0,15}$/).withMessage('Número de telefone inválido'),
  body('message').trim().isLength({ min: 1 }).withMessage('Mensagem é obrigatória'),
  body('type').optional().isIn(['text', 'image', 'document', 'audio']).withMessage('Tipo inválido')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        message: 'Dados inválidos',
        errors: errors.array()
      });
    }

    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    // Check if WhatsApp is connected
    if (!whatsappService.isConnected(req.params.id)) {
      return res.status(400).json({
        message: 'WhatsApp não conectado',
        code: 'WHATSAPP_NOT_CONNECTED'
      });
    }

    const { to, message, type = 'text' } = req.body;

    try {
      // Send message using WhatsApp service
      const result = await whatsappService.sendMessage(req.params.id, to, message);
      
      // Update statistics
      connection.statistics.messagesSent += 1;
      await connection.save();

      res.json({
        success: true,
        message: 'Mensagem enviada com sucesso',
        messageId: result.key?.id || Date.now().toString(),
        sentAt: new Date(),
        to,
        content: message,
        type
      });
    } catch (sendError) {
      console.error('Error sending WhatsApp message:', sendError);
      res.status(500).json({
        message: 'Erro ao enviar mensagem WhatsApp',
        code: 'MESSAGE_SEND_ERROR'
      });
    }
  } catch (error) {
    console.error('Erro ao enviar mensagem:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   GET /api/whatsapp/:id/status
// @desc    Get WhatsApp connection status
// @access  Private
router.get('/:id/status', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    res.json({
      success: true,
      status: connection.status,
      qrCode: connection.qrCode,
      lastConnection: connection.lastConnection,
      statistics: connection.statistics
    });
  } catch (error) {
    console.error('Erro ao verificar status WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

// @route   PUT /api/whatsapp/:id/settings
// @desc    Update WhatsApp connection settings
// @access  Private
router.put('/:id/settings', async (req, res) => {
  try {
    const connection = await WhatsAppConnection.findOne({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!connection) {
      return res.status(404).json({
        message: 'Conexão não encontrada',
        code: 'CONNECTION_NOT_FOUND'
      });
    }

    // Update settings - merge deep objects
    const currentSettings = connection.settings || {};
    const updatedSettings = { ...currentSettings };
    
    // Check if settings are nested in req.body.settings
    const settingsData = req.body.settings || req.body;
    
    // Handle autoReply
    if (settingsData.autoReply) {
      updatedSettings.autoReply = { 
        ...(updatedSettings.autoReply || {}), 
        ...settingsData.autoReply 
      };
    }
    
    // Handle businessHours
    if (settingsData.businessHours) {
      updatedSettings.businessHours = { 
        ...(updatedSettings.businessHours || {}), 
        ...settingsData.businessHours 
      };
      
      if (settingsData.businessHours.schedule) {
        updatedSettings.businessHours.schedule = {
          ...(updatedSettings.businessHours.schedule || {}),
          ...settingsData.businessHours.schedule
        };
      }
    }
    
    // Handle welcomeMessage
    if (settingsData.welcomeMessage) {
      updatedSettings.welcomeMessage = { 
        ...(updatedSettings.welcomeMessage || {}), 
        ...settingsData.welcomeMessage 
      };
    }

    connection.settings = updatedSettings;
    connection.updatedAt = new Date();
    await connection.save();

    res.json({
      success: true,
      message: 'Configurações atualizadas com sucesso',
      connection
    });
  } catch (error) {
    console.error('Erro ao atualizar configurações WhatsApp:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR'
    });
  }
});

module.exports = router;