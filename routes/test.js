const express = require('express');
const User = require('../models/User');
const jwt = require('jsonwebtoken');
const router = express.Router();

// Generate JWT token
const generateToken = (userId) => {
  return jwt.sign(
    { userId }, 
    process.env.JWT_SECRET || 'fallback_secret',
    { expiresIn: '7d' }
  );
};

// @route   POST /api/test/create-user
// @desc    Create test user (development only)
// @access  Public
router.post('/create-user', async (req, res) => {
  try {
    // Delete existing test user
    await User.deleteMany({ email: 'teste@teste.com' });
    
    // Create new test user
    const user = new User({
      name: 'Usuário Teste',
      email: 'teste@teste.com',
      password: '123456'
    });

    await user.save();

    // Generate token
    const token = generateToken(user._id);

    res.json({
      success: true,
      message: 'Usuário de teste criado com sucesso',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email
      }
    });
  } catch (error) {
    console.error('Erro ao criar usuário teste:', error);
    res.status(500).json({
      message: 'Erro interno do servidor',
      error: error.message
    });
  }
});

// @route   GET /api/test/qr
// @desc    Generate test QR code
// @access  Public
router.get('/qr', async (req, res) => {
  try {
    const QRCode = require('qrcode');
    console.log('Generating test QR code...');
    
    // Gerar QR Code de teste
    const testData = `Test QR Code - ${new Date().toISOString()}`;
    const qrDataURL = await QRCode.toDataURL(testData, { 
      width: 256,
      margin: 1 
    });
    
    console.log('Test QR code generated successfully');
    
    res.json({
      success: true,
      message: 'QR Code de teste gerado',
      qrCode: qrDataURL,
      data: testData
    });
  } catch (error) {
    console.error('Error generating test QR code:', error);
    res.status(500).json({
      success: false,
      message: 'Erro ao gerar QR Code de teste',
      error: error.message
    });
  }
});

module.exports = router;