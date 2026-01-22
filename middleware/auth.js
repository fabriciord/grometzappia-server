const jwt = require('jsonwebtoken');
const User = require('../models/User');

const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

    if (!token) {
      return res.status(401).json({ 
        message: 'Token de acesso requerido',
        code: 'NO_TOKEN' 
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.userId)
      .select('-password')
      .populate('whatsappNumbers');
      
    if (!user) {
      return res.status(401).json({ 
        message: 'Token inválido - usuário não encontrado',
        code: 'INVALID_TOKEN' 
      });
    }

    if (!user.isActive) {
      return res.status(401).json({ 
        message: 'Conta desativada',
        code: 'ACCOUNT_DISABLED' 
      });
    }

    // Check if account is locked
    if (user.isLocked) {
      return res.status(423).json({ 
        message: 'Conta temporariamente bloqueada devido a muitas tentativas de login',
        code: 'ACCOUNT_LOCKED',
        lockUntil: user.lockUntil
      });
    }

    // Check subscription status
    if (user.subscription.status === 'inactive' || user.subscription.status === 'cancelled') {
      return res.status(403).json({ 
        message: 'Assinatura inativa ou cancelada',
        code: 'SUBSCRIPTION_INACTIVE' 
      });
    }

    // Check if trial has expired
    if (user.subscription.status === 'trial' && new Date() > user.subscription.endDate) {
      return res.status(403).json({ 
        message: 'Período de teste expirado',
        code: 'TRIAL_EXPIRED',
        endDate: user.subscription.endDate
      });
    }

    req.user = user;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ 
        message: 'Token inválido',
        code: 'INVALID_TOKEN' 
      });
    }
    
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        message: 'Token expirado',
        code: 'TOKEN_EXPIRED' 
      });
    }
    
    return res.status(500).json({ 
      message: 'Erro interno do servidor',
      code: 'INTERNAL_ERROR' 
    });
  }
};

const requireRole = (roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        message: 'Acesso não autorizado',
        code: 'UNAUTHORIZED' 
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ 
        message: 'Permissões insuficientes',
        code: 'INSUFFICIENT_PERMISSIONS',
        required: roles,
        current: req.user.role
      });
    }

    next();
  };
};

const requirePlan = (plans) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        message: 'Acesso não autorizado',
        code: 'UNAUTHORIZED' 
      });
    }

    if (!plans.includes(req.user.subscription.plan)) {
      return res.status(403).json({ 
        message: 'Plano insuficiente para esta funcionalidade',
        code: 'PLAN_REQUIRED',
        required: plans,
        current: req.user.subscription.plan,
        upgrade_url: '/upgrade'
      });
    }

    next();
  };
};

const checkTokens = (tokensRequired) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        message: 'Acesso não autorizado',
        code: 'UNAUTHORIZED' 
      });
    }

    if (!req.user.hasAvailableTokens(tokensRequired)) {
      return res.status(429).json({ 
        message: 'Limite de tokens excedido',
        code: 'TOKEN_LIMIT_EXCEEDED',
        used: req.user.subscription.tokensUsed,
        limit: req.user.getTokensLimit(),
        required: tokensRequired
      });
    }

    next();
  };
};

const rateLimitByUser = (maxRequests = 60, windowMs = 60000) => {
  const userRequests = new Map();

  return (req, res, next) => {
    if (!req.user) {
      return next();
    }

    const userId = req.user._id.toString();
    const now = Date.now();
    const windowStart = now - windowMs;

    // Clean old requests
    if (userRequests.has(userId)) {
      const requests = userRequests.get(userId).filter(time => time > windowStart);
      userRequests.set(userId, requests);
    }

    // Get current requests count
    const requests = userRequests.get(userId) || [];
    
    if (requests.length >= maxRequests) {
      return res.status(429).json({
        message: 'Muitas requisições, tente novamente em alguns minutos',
        code: 'RATE_LIMIT_EXCEEDED',
        limit: maxRequests,
        window: windowMs / 1000,
        retryAfter: Math.ceil((requests[0] + windowMs - now) / 1000)
      });
    }

    // Add current request
    requests.push(now);
    userRequests.set(userId, requests);

    next();
  };
};

const validateOwnership = (Model, paramName = 'id') => {
  return async (req, res, next) => {
    try {
      const resourceId = req.params[paramName];
      const resource = await Model.findById(resourceId);

      if (!resource) {
        return res.status(404).json({
          message: 'Recurso não encontrado',
          code: 'RESOURCE_NOT_FOUND'
        });
      }

      if (resource.userId.toString() !== req.user._id.toString()) {
        return res.status(403).json({
          message: 'Acesso negado - recurso pertence a outro usuário',
          code: 'ACCESS_DENIED'
        });
      }

      req.resource = resource;
      next();
    } catch (error) {
      return res.status(500).json({
        message: 'Erro ao validar propriedade do recurso',
        code: 'VALIDATION_ERROR'
      });
    }
  };
};

module.exports = {
  authenticateToken,
  requireRole,
  requirePlan,
  checkTokens,
  rateLimitByUser,
  validateOwnership
};