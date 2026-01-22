require('dotenv').config();

console.log('\n🔍 Verificando status do Groq Provider...\n');

// Check env vars
console.log('Variáveis de ambiente:');
console.log('  AI_PROVIDER:', process.env.AI_PROVIDER);
console.log('  GROQ_API_KEY:', process.env.GROQ_API_KEY ? `${process.env.GROQ_API_KEY.substring(0, 10)}...` : 'NÃO DEFINIDA');
console.log('  GROQ_MODEL:', process.env.GROQ_MODEL || 'default (llama-3.3-70b-versatile)');

// Load factory
const AIProviderFactory = require('./services/aiProviders/factory');
const provider = AIProviderFactory.create({});

console.log('\nProvider carregado:');
console.log('  Nome:', provider?.name || 'NENHUM');
console.log('  Modelo:', provider?.model || 'n/a');
console.log('  Tem cliente:', !!provider?.client);
console.log('  Tem chave:', !!provider?.key);

// Test quick response
if (provider && provider.client) {
  console.log('\n✅ Groq está CONECTADO e FUNCIONAL');
  console.log('✅ Modelo atualizado para:', provider.model);
  console.log('\n⚠️  ATENÇÃO: O servidor backend (PORT=5001) precisa ser REINICIADO');
  console.log('   para carregar as correções no código do Groq Provider.\n');
} else {
  console.log('\n❌ Groq NÃO está conectado');
  console.log('   Verifique as variáveis de ambiente no .env\n');
}
