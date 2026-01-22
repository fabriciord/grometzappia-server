const { default: makeWASocket, DisconnectReason, useMultiFileAuthState } = require('@whiskeysockets/baileys');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');
const WhatsAppConnection = require('../models/WhatsAppConnection');
const messageService = require('./messageService');

class WhatsAppService {
  constructor() {
    this.connections = new Map(); // connectionId -> socket instance
    this.qrCodes = new Map(); // connectionId -> qr code data
  }

  // Restaurar conexões marcadas como conectadas no banco ao iniciar o servidor
  async restoreActiveConnections() {
    try {
      const active = await WhatsAppConnection.find({ status: 'connected' });
      if (!active.length) {
        console.log('🔁 No active WhatsApp connections to restore');
        return;
      }
      console.log(`🔁 Restoring ${active.length} WhatsApp connection(s) from session`);
      for (const conn of active) {
        const id = String(conn._id);
        if (this.connections.has(id)) continue;
        // Apenas tenta restaurar se existir sessão no disco
        if (this.hasValidSession(id)) {
          try {
            await this.createConnection(id, conn.userId);
          } catch (e) {
            console.error(`❌ Failed to restore connection ${id}:`, e.message);
          }
        } else {
          console.warn(`⚠️ No valid session found for ${id}, marking as disconnected`);
          await WhatsAppConnection.findByIdAndUpdate(id, { status: 'disconnected', qrCode: null }).catch(() => {});
        }
      }
    } catch (e) {
      console.error('❌ Error restoring active WhatsApp connections:', e);
    }
  }

  async createConnection(connectionId, userId) {
    try {
      console.log(`🔄 Creating WhatsApp connection for: ${connectionId}`);
      
      // Buscar dados da conexão no banco
      const connection = await WhatsAppConnection.findById(connectionId);
        const id = String(connectionId);
        console.log(`🔄 Creating WhatsApp connection for: ${id}`);
      if (!connection || connection.userId.toString() !== userId.toString()) {
        throw new Error('Connection not found or unauthorized');
      }

      // Limpar conexão anterior se existir
      if (this.connections.has(connectionId)) {
        console.log(`🧹 Cleaning up existing connection for: ${connectionId}`);
        try {
          const oldSock = this.connections.get(connectionId);
          if (oldSock && oldSock.end) {
            await oldSock.end();
          }
        } catch (e) {
          console.log('Error cleaning old connection:', e.message);
        }
        this.connections.delete(connectionId);
        this.qrCodes.delete(connectionId);
      }
          this.connections.delete(id);
          this.qrCodes.delete(id);
      const authDir = path.join(__dirname, '../auth_sessions', connectionId);
      if (!fs.existsSync(authDir)) {
        fs.mkdirSync(authDir, { recursive: true });
      }

      // Verificar se deve preservar sessão existente (não limpar automaticamente)
      console.log(`🔄 Preparing connection for: ${connectionId}`);
      
      // Apenas garantir que o diretório existe
      if (!fs.existsSync(authDir)) {
        fs.mkdirSync(authDir, { recursive: true });
        console.log(`📁 Created auth directory for: ${connectionId}`);
      } else {
        const files = fs.readdirSync(authDir);
        console.log(`📁 Auth directory exists with ${files.length} files for: ${connectionId}`);
      }

      // Usar autenticação multi-arquivo
      const { state, saveCreds } = await useMultiFileAuthState(authDir);

      console.log(`🚀 Starting Baileys socket for: ${connectionId}`);

      // Criar socket WhatsApp com configuração otimizada
      const sock = makeWASocket({
        auth: state,
        printQRInTerminal: true, // Habilitar para debug
        logger: {
          level: 'info',
          trace: console.log,
          debug: console.log,
          info: console.log,
          warn: console.warn,
          error: console.error,
          fatal: console.error,
          child: () => ({
            level: 'info',
            trace: console.log,
            debug: console.log,
            info: console.log,
            warn: console.warn,
            error: console.error,
            fatal: console.error
          })
        },
        browser: ['GrometZappIA', 'Chrome', '130.0.0'],
        markOnlineOnConnect: true,
        syncFullHistory: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 60 * 1000,
        defaultQueryTimeoutMs: 60 * 1000
      });

      // Gerenciar QR Code e estados de conexão
      sock.ev.on('connection.update', async (update) => {
        const { connection: connState, lastDisconnect, qr, isNewLogin } = update;
        
        console.log(`📱 Connection update for ${connectionId}:`, { 
          state: connState, 
          qr: qr ? '✅ QR Generated!' : '❌ No QR',
          isNewLogin,
          lastDisconnect: lastDisconnect?.error?.message || 'No Error'
        });
        
        if (qr) {
          console.log(`🔄 Generating QR Code for connection: ${connectionId}`);
          try {
            // Gerar QR Code como data URL
            const qrDataURL = await QRCode.toDataURL(qr, { 
              width: 300,
              margin: 2,
              color: {
                dark: '#000000',
                light: '#FFFFFF'
              }
            });
            
            // Salvar QR Code no mapa e no banco
            this.qrCodes.set(id, qrDataURL);
            await WhatsAppConnection.findByIdAndUpdate(id, {
              qrCode: qrDataURL,
              status: 'connecting'
            });
            
            console.log(`✅ QR Code saved for connection: ${id}, size: ${Math.round(qrDataURL.length/1024)}KB`);
          } catch (qrError) {
            console.error('❌ Error generating QR code:', qrError);
          }
        }

        if (connState === 'close') {
          const statusCode = (lastDisconnect?.error)?.output?.statusCode;
          const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
          
          console.log(`📱 Connection closed for ${connectionId}:`, {
            statusCode,
            error: lastDisconnect?.error?.message,
            shouldReconnect
          });
          
          // Verificar se foi uma conexão que já estava estabelecida
          const currentConnection = await WhatsAppConnection.findById(id);
          const wasConnected = currentConnection?.status === 'connected';
          
          // Verificar se foi um restart após pareamento bem-sucedido
          if (statusCode === DisconnectReason.restartRequired) {
            console.log(`🔄 Restart required after pairing for: ${id}, reconnecting...`);
            
            // Não limpar a sessão, apenas reconectar
            this.connections.delete(id);
            this.qrCodes.delete(id);
            
            // Tentar reconectar automaticamente após 3 segundos
            setTimeout(async () => {
              try {
                console.log(`🚀 Attempting auto-reconnect for: ${id}`);
                await this.createConnection(id, userId);
              } catch (reconnectError) {
                console.error(`❌ Auto-reconnect failed for ${id}:`, reconnectError.message);
                await WhatsAppConnection.findByIdAndUpdate(id, {
                  status: 'error',
                  qrCode: null
                });
              }
            }, 3000);
            
            return; // Não atualizar status ainda, aguardar reconexão
          }
          
          // Se a conexão estava estabelecida e foi encerrada normalmente, manter como conectada
          if (wasConnected && (statusCode === undefined || statusCode === 200)) {
            console.log(`📱 Connection was established, keeping as connected for: ${id}`);
            
            // Remover da memória mas manter status conectado no banco
            this.connections.delete(id);
            this.qrCodes.delete(id);
            
            return; // Não alterar status no banco
          }
          
          // Outros tipos de erro
          let newStatus = 'disconnected';
          if (statusCode === DisconnectReason.badSession) {
            newStatus = 'error';
            console.log(`🔄 Bad session detected, will need fresh QR for: ${id}`);
            // Limpar sessão corrompida
            await this.clearCorruptedSession(id);
          }
          
          await WhatsAppConnection.findByIdAndUpdate(id, {
            status: newStatus,
            qrCode: null
          });

          // Remover da memória
          this.connections.delete(id);
          this.qrCodes.delete(id);

          console.log(`❌ Connection closed for ${id}, status: ${newStatus}`);
        } else if (connState === 'open') {
          console.log(`✅ WhatsApp connected successfully: ${id}`);
          
          try {
            // Obter informações do perfil
            const profilePic = await sock.profilePictureUrl(sock.user.id, 'image').catch(() => null);
            
            // Buscar conexão atual do banco para preservar dados
            const currentConnection = await WhatsAppConnection.findById(id);
            
            // Atualizar status no banco
            await WhatsAppConnection.findByIdAndUpdate(id, {
              status: 'connected',
              qrCode: null,
              lastConnection: new Date(),
              profile: {
                name: sock.user.name || currentConnection.name,
                phone: sock.user.id.split(':')[0],
                avatar: profilePic,
                whatsappId: sock.user.id
              }
            });

            // Limpar QR Code da memória mas manter a conexão ativa
            this.qrCodes.delete(id);
            
            console.log(`📱 Connection established for ${id} - ${sock.user.id}`);
          } catch (profileError) {
            console.error(`⚠️ Error updating profile for ${id}:`, profileError.message);
            
            // Mesmo com erro no perfil, marcar como conectado
            await WhatsAppConnection.findByIdAndUpdate(id, {
              status: 'connected',
              qrCode: null,
              lastConnection: new Date()
            });
          }
        }
      });

      // Salvar credenciais quando necessário
      sock.ev.on('creds.update', saveCreds);

      console.log(`✅ Event listeners registered for connection ${connectionId}`);
      console.log(`📱 Available events:`, Object.keys(sock.ev.listeners || {}));

      // Handler para mensagens recebidas
      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        try {
          console.log(`🔔 messages.upsert event triggered! Type: ${type}, Messages: ${messages.length}`);
          
          if (type !== 'notify') {
            console.log(`⏭️  Skipping type: ${type}`);
            return;
          }
          
          console.log(`🔄 Processing ${messages.length} messages...`);
          
          for (const message of messages) {
            console.log(`📨 Processing message from ${message.key.remoteJid}`, {
              fromMe: message.key.fromMe,
              remoteJid: message.key.remoteJid
            });
            
            // Ignorar mensagens próprias e de status
            if (message.key.fromMe || message.key.remoteJid === 'status@broadcast') {
              console.log(`⏭️  Skipping message (fromMe: ${message.key.fromMe}, isStatus: ${message.key.remoteJid === 'status@broadcast'})`);
              continue;
            }
            
            console.log(`📩 Received message from ${message.key.remoteJid}:`, {
              id: message.key.id,
              type: Object.keys(message.message || {})[0],
              timestamp: new Date(message.messageTimestamp * 1000)
            });
            
            console.log(`🚀 Calling messageService.processInboundMessage with connectionId: ${connectionId}`);
            
            // Processar mensagem com messageService
            try {
              await messageService.processInboundMessage(connectionId, message);
              console.log(`✅ Message ${message.key.id} processed successfully`);
            } catch (processError) {
              console.error(`❌ Error processing message ${message.key.id}:`, processError);
            }
          }
        } catch (error) {
          console.error(`❌ Error in messages handler for ${connectionId}:`, error);
        }
      });

      // Handler para atualizações de status de mensagem
      sock.ev.on('messages.update', async (updates) => {
        try {
          for (const update of updates) {
            if (update.update.status) {
              console.log(`📝 Message status update:`, {
                id: update.key.id,
                status: update.update.status,
                connectionId
              });
              
              // TODO: Atualizar status da mensagem no banco de dados
            }
          }
        } catch (error) {
          console.error(`❌ Error handling message updates for ${connectionId}:`, error);
        }
      });

      // Salvar conexão ativa na memória
      this.connections.set(connectionId, sock);

      return sock;
    } catch (error) {
      console.error('Error creating WhatsApp connection:', error);
      
      // Atualizar status de erro no banco
      await WhatsAppConnection.findByIdAndUpdate(connectionId, {
        status: 'error',
        qrCode: null
      }).catch(console.error);
      
      throw error;
    }
  }

  async disconnect(connectionId) {
    try {
      const sock = this.connections.get(connectionId);
      if (sock) {
        try {
          await sock.logout();
        } catch (e) {
          console.log('Error during logout, forcing disconnect:', e.message);
        }
        this.connections.delete(connectionId);
      }
      
      this.qrCodes.delete(connectionId);
      
      // Atualizar status no banco
      await WhatsAppConnection.findByIdAndUpdate(connectionId, {
        status: 'disconnected',
        qrCode: null
      });

      // Remover pasta de sessão completamente
      const authDir = path.join(__dirname, '../auth_sessions', connectionId);
      if (fs.existsSync(authDir)) {
        try {
          fs.rmSync(authDir, { recursive: true, force: true });
          console.log(`🧹 Cleaned session directory: ${authDir}`);
        } catch (e) {
          console.error('Error removing session dir:', e);
        }
      }
      
      console.log(`✅ WhatsApp disconnected: ${connectionId}`);
    } catch (error) {
      console.error('❌ Error disconnecting WhatsApp:', error);
      throw error;
    }
  }

  // Método para verificar se sessão existe e está válida
  hasValidSession(connectionId) {
    try {
      const authDir = path.join(__dirname, '../auth_sessions', connectionId);
      if (!fs.existsSync(authDir)) {
        return false;
      }
      
      const files = fs.readdirSync(authDir);
      // Verificar se tem arquivos essenciais da sessão
      const hasCredentials = files.some(file => file.includes('creds.json'));
      const hasKeys = files.some(file => file.includes('keys.json') || file.includes('app-state'));
      
      console.log(`📁 Session check for ${connectionId}: files=${files.length}, creds=${hasCredentials}, keys=${hasKeys}`);
      
      return hasCredentials || hasKeys || files.length > 0;
    } catch (error) {
      console.error(`Error checking session for ${connectionId}:`, error);
      return false;
    }
  }

  // Método para limpar sessão corrompida
  async clearCorruptedSession(connectionId) {
    try {
      console.log(`🧹 Clearing potentially corrupted session for: ${connectionId}`);
      
      // Remover da memória
      if (this.connections.has(connectionId)) {
        const sock = this.connections.get(connectionId);
        try {
          await sock.end();
        } catch (e) {
          console.log('Error ending socket:', e.message);
        }
        this.connections.delete(connectionId);
      }
      
      this.qrCodes.delete(connectionId);
      
      // Remover completamente a pasta de sessão
      const authDir = path.join(__dirname, '../auth_sessions', connectionId);
      if (fs.existsSync(authDir)) {
        const files = fs.readdirSync(authDir);
        for (const file of files) {
          const filePath = path.join(authDir, file);
          try {
            fs.unlinkSync(filePath);
          } catch (e) {
            console.log(`Error removing file ${filePath}:`, e.message);
          }
        }
        
        try {
          fs.rmdirSync(authDir);
        } catch (e) {
          console.log('Error removing directory:', e.message);
        }
      }
      
      // Atualizar status no banco
      await WhatsAppConnection.findByIdAndUpdate(connectionId, {
        status: 'disconnected',
        qrCode: null
      });
      
      console.log(`✅ Session cleared for: ${connectionId}`);
    } catch (error) {
      console.error('❌ Error clearing session:', error);
    }
  }

  getQRCode(connectionId) {
    return this.qrCodes.get(connectionId) || null;
  }

  isConnected(connectionId) {
    const sock = this.connections.get(connectionId);
    return sock?.user ? true : false;
  }

  async sendMessage(connectionId, to, message) {
    try {
      const sock = this.connections.get(connectionId);
      if (!sock || !sock.user) {
        throw new Error('WhatsApp not connected');
      }

      // Formatar número
      const jid = to.includes('@') ? to : `${to}@s.whatsapp.net`;
      
      // Enviar mensagem
      const result = await sock.sendMessage(jid, { text: message });
      
      console.log(`Message sent from ${connectionId} to ${to}`);
      return result;
    } catch (error) {
      console.error('Error sending message:', error);
      throw error;
    }
  }

  // Limpar todas as conexões ao reiniciar o servidor
  async cleanup() {
    for (const [connectionId, sock] of this.connections.entries()) {
      try {
        await sock.end();
      } catch (error) {
        console.error(`Error cleaning up connection ${connectionId}:`, error);
      }
    }
    this.connections.clear();
    this.qrCodes.clear();
  }
}

// Singleton instance
const whatsappService = new WhatsAppService();

// Cleanup on process exit
process.on('SIGINT', async () => {
  console.log('Cleaning up WhatsApp connections...');
  await whatsappService.cleanup();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('Cleaning up WhatsApp connections...');
  await whatsappService.cleanup();
  process.exit(0);
});

module.exports = whatsappService;