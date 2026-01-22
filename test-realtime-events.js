/**
 * Script de teste para verificar eventos realtime
 * Simula uma nova mensagem e verifica se os eventos são emitidos
 */

const realtimeService = require('./services/realtimeService');

async function testRealtimeEvents() {
  console.log('\n🧪 === TESTE DE EVENTOS REALTIME ===\n');

  // Dados de teste
  const testConversationId = '69081b1b3b39ee6b6d34b185';
  const testMessage = {
    _id: 'test-message-' + Date.now(),
    conversationId: testConversationId,
    content: {
      text: 'Mensagem de teste do sistema',
      type: 'text'
    },
    direction: 'inbound',
    senderType: 'contact',
    createdAt: new Date()
  };

  console.log('📊 Estado do realtimeService:');
  console.log('  - IO inicializado:', !!realtimeService.io);
  console.log('  - Conexões ativas:', realtimeService.getConnectionStats());
  
  console.log('\n📤 Emitindo evento new_message...');
  console.log('  - ConversationId:', testConversationId);
  console.log('  - Room:', `conversation_${testConversationId}`);
  
  if (!realtimeService.io) {
    console.log('❌ ERRO: Socket.IO não está inicializado!');
    console.log('   O servidor precisa estar rodando para testar eventos realtime.');
    return;
  }

  // Emitir evento
  realtimeService.emitNewMessage(testConversationId, testMessage);
  
  console.log('\n✅ Evento emitido!');
  console.log('\n📝 Para testar no frontend:');
  console.log('  1. Abra o navegador em: http://localhost:3000/conversations/' + testConversationId);
  console.log('  2. Abra o console do navegador (F12)');
  console.log('  3. Verifique se aparece: "📨 New message received:"');
  console.log('  4. Se não aparecer, verifique:');
  console.log('     - Socket está conectado? (deve mostrar: 🔌 Connected to server)');
  console.log('     - Socket entrou na sala? (deve mostrar: 📱 Socket ... joined conversation)');
  
  console.log('\n🔍 Verificando rooms ativas no Socket.IO:');
  if (realtimeService.io && realtimeService.io.sockets) {
    const rooms = Array.from(realtimeService.io.sockets.adapter.rooms.keys());
    console.log('  - Total de rooms:', rooms.length);
    console.log('  - Rooms:', rooms.filter(r => r.startsWith('conversation_')));
  }
}

// Executar teste
testRealtimeEvents().catch(err => {
  console.error('❌ Erro no teste:', err);
  process.exit(1);
});
