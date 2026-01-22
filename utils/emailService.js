const nodemailer = require('nodemailer');
const logger = require('./logger');

class EmailService {
  constructor() {
    this.transporter = this.createTransporter();
  }

  createTransporter() {
    // Para desenvolvimento, use um serviço como Ethereal ou Mailtrap
    // Para produção, configure com seu provedor de email (Gmail, SendGrid, etc.)
    
    if (process.env.NODE_ENV === 'production') {
      // Produção - Configure com seu provedor real
      return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: process.env.SMTP_PORT || 587,
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
    } else {
      // Desenvolvimento - Use um serviço de teste
      return nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        auth: {
          user: 'test@example.com',
          pass: 'testpass',
        },
        // Para desenvolvimento, não tentará enviar realmente
        streamTransport: true,
        newline: 'unix',
        buffer: true
      });
    }
  }

  async sendPasswordResetEmail(to, resetToken) {
    const resetUrl = `${process.env.CLIENT_URL || 'http://localhost:3000'}/reset-password?token=${resetToken}`;

    const mailOptions = {
      from: process.env.FROM_EMAIL || 'noreply@grometzappia.com',
      to,
      subject: 'GrometZappIA - Recuperação de Senha',
      html: `
        <div style="max-width: 600px; margin: 0 auto; font-family: Arial, sans-serif;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
            <h1 style="color: white; margin: 0;">GrometZappIA</h1>
            <p style="color: white; margin: 10px 0 0;">Automação WhatsApp com IA</p>
          </div>
          
          <div style="background: white; padding: 30px; border-radius: 0 0 10px 10px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
            <h2 style="color: #333; margin-bottom: 20px;">Recuperação de Senha</h2>
            
            <p style="color: #666; line-height: 1.6; margin-bottom: 25px;">
              Recebemos uma solicitação para alterar a senha da sua conta GrometZappIA. 
              Se você não fez esta solicitação, pode ignorar este email.
            </p>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${resetUrl}" 
                 style="background: #667eea; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; display: inline-block; font-weight: bold;">
                Alterar Senha
              </a>
            </div>
            
            <p style="color: #666; line-height: 1.6; font-size: 14px;">
              <strong>Ou copie e cole este link no seu navegador:</strong><br>
              <span style="color: #667eea; word-break: break-all;">${resetUrl}</span>
            </p>
            
            <div style="background: #f8f9fa; padding: 15px; border-radius: 5px; margin: 25px 0;">
              <p style="margin: 0; font-size: 14px; color: #666;">
                <strong>⏰ Importante:</strong> Este link expira em 10 minutos por segurança.
              </p>
            </div>
            
            <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 30px; text-align: center;">
              <p style="color: #999; font-size: 12px; margin: 0;">
                © ${new Date().getFullYear()} GrometZappIA. Todos os direitos reservados.
              </p>
            </div>
          </div>
        </div>
      `,
    };

    try {
      const info = await this.transporter.sendMail(mailOptions);
      
      if (process.env.NODE_ENV !== 'production') {
        logger.info(`Preview URL: ${nodemailer.getTestMessageUrl(info)}`);
      }
      
      logger.info(`Email de recuperação enviado para: ${to}`);
      return { success: true, messageId: info.messageId };
    } catch (error) {
      logger.error('Erro ao enviar email:', error);
      throw error;
    }
  }

  async sendWelcomeEmail(to, name) {
    const loginUrl = `${process.env.CLIENT_URL || 'http://localhost:3000'}/login`;

    const mailOptions = {
      from: process.env.FROM_EMAIL || 'noreply@grometzappia.com',
      to,
      subject: 'Bem-vindo ao GrometZappIA! 🚀',
      html: `
        <div style="max-width: 600px; margin: 0 auto; font-family: Arial, sans-serif;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; text-align: center; border-radius: 10px 10px 0 0;">
            <h1 style="color: white; margin: 0;">🎉 Bem-vindo ao GrometZappIA!</h1>
            <p style="color: white; margin: 10px 0 0;">Automação WhatsApp com IA</p>
          </div>
          
          <div style="background: white; padding: 30px; border-radius: 0 0 10px 10px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
            <h2 style="color: #333; margin-bottom: 20px;">Olá, ${name}! 👋</h2>
            
            <p style="color: #666; line-height: 1.6; margin-bottom: 25px;">
              Sua conta foi criada com sucesso! Agora você pode aproveitar todos os recursos do GrometZappIA:
            </p>
            
            <ul style="color: #666; line-height: 1.8; margin-bottom: 25px;">
              <li>🤖 Assistente virtual IA "Megan" para vendas</li>
              <li>📱 Multi-WhatsApp com múltiplos números</li>
              <li>🎯 CRM Kanban para gerenciar leads</li>
              <li>📊 Campanhas e disparos inteligentes</li>
              <li>📈 Analytics em tempo real</li>
            </ul>
            
            <div style="text-align: center; margin: 30px 0;">
              <a href="${loginUrl}" 
                 style="background: #667eea; color: white; padding: 15px 30px; text-decoration: none; border-radius: 5px; display: inline-block; font-weight: bold;">
                Começar Agora
              </a>
            </div>
            
            <div style="background: #e8f4fd; padding: 15px; border-radius: 5px; margin: 25px 0;">
              <p style="margin: 0; font-size: 14px; color: #0369a1;">
                <strong>💎 Trial Gratuito:</strong> Você tem 7 dias grátis para testar todos os recursos!
              </p>
            </div>
            
            <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 30px; text-align: center;">
              <p style="color: #999; font-size: 12px; margin: 0;">
                © ${new Date().getFullYear()} GrometZappIA. Todos os direitos reservados.
              </p>
            </div>
          </div>
        </div>
      `,
    };

    try {
      const info = await this.transporter.sendMail(mailOptions);
      
      if (process.env.NODE_ENV !== 'production') {
        logger.info(`Preview URL: ${nodemailer.getTestMessageUrl(info)}`);
      }
      
      logger.info(`Email de boas-vindas enviado para: ${to}`);
      return { success: true, messageId: info.messageId };
    } catch (error) {
      logger.error('Erro ao enviar email:', error);
      throw error;
    }
  }
}

module.exports = new EmailService();