const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');
const http = require('http');
require('dotenv').config();

// Import routes
const authRoutes = require('./routes/auth');
const whatsappRoutes = require('./routes/whatsapp');
const campaignRoutes = require('./routes/campaigns');
const contactRoutes = require('./routes/contacts');
const flowRoutes = require('./routes/flows');
const analyticsRoutes = require('./routes/analytics');
const conversationRoutes = require('./routes/conversations');
const aiRoutes = require('./routes/ai');
const testRoutes = require('./routes/test');
const testAiRoutes = require('./routes/test-ai');

// Import models (ensure they are registered)
require('./models/User');
require('./models/Contact');
require('./models/Campaign');
require('./models/WhatsAppConnection');
require('./models/Conversation');
require('./models/Message');
require('./models/AIConfig');

// Import middlewares
const { authenticateToken } = require('./middleware/auth');
const logger = require('./utils/logger');
const realtimeService = require('./services/realtimeService');
const campaignProcessor = require('./services/campaignProcessor');
const whatsappService = require('./services/whatsappService');

const app = express();
const server = http.createServer(app);

// Define allowed origins for CORS (support comma-separated list via CLIENT_URLS)
const allowedOriginsEnv = process.env.CLIENT_URLS || process.env.CLIENT_URL || 'http://localhost:3000';
const allowedOrigins = allowedOriginsEnv.split(',').map(s => s.trim());

const corsOptions = {
  origin: function(origin, callback) {
    // allow requests with no origin (like mobile apps or curl)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"]
  }
});

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // limit each IP to 1000 requests per windowMs (more permissive for development)
  message: 'Muitas tentativas, tente novamente em 15 minutos.'
});

// Middleware
app.use(helmet());
app.use(limiter);
app.use(cors(corsOptions));
// Ensure preflight requests are handled
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Database connection
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/grometzappia')
.then(async () => {
  logger.info('Conectado ao MongoDB');
  // Restaurar conexões WhatsApp marcadas como conectadas
  await whatsappService.restoreActiveConnections();
})
.catch((error) => {
  logger.error('Erro ao conectar ao MongoDB:', error);
});

// Initialize realtime service with Socket.IO
realtimeService.initialize(io);

// Make io and realtime service accessible to routes
app.set('io', io);
app.set('realtimeService', realtimeService);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/whatsapp', authenticateToken, whatsappRoutes);
app.use('/api/campaigns', authenticateToken, campaignRoutes);
app.use('/api/contacts', authenticateToken, contactRoutes);
app.use('/api/flows', authenticateToken, flowRoutes);
app.use('/api/crm', authenticateToken, require('./routes/crm'));
app.use('/api/analytics', authenticateToken, analyticsRoutes);
app.use('/api/conversations', authenticateToken, conversationRoutes);
app.use('/api/ai', authenticateToken, aiRoutes);

// Test routes (development only)
if (process.env.NODE_ENV !== 'production') {
  app.use('/api/test', testRoutes);
  app.use('/api/test-ai', authenticateToken, testAiRoutes);
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    message: 'GrometZappIA API está funcionando',
    timestamp: new Date().toISOString()
  });
});

// Error handling middleware
app.use((error, req, res, next) => {
  logger.error('Erro interno:', error);
  res.status(500).json({ 
    message: 'Erro interno do servidor',
    error: process.env.NODE_ENV === 'development' ? error.message : {}
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ message: 'Rota não encontrada' });
});

const PORT = process.env.PORT || 5000;

server.listen(PORT, () => {
  logger.info(`Servidor rodando na porta ${PORT}`);
  console.log(`🚀 GrometZappIA API iniciada em http://localhost:${PORT}`);
  
  // Iniciar processador de campanhas
  campaignProcessor.start();
  logger.info('📢 Campaign processor started');
});

module.exports = { app, io };