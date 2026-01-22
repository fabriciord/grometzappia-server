require('dotenv').config();
const GroqProvider = require('./services/aiProviders/groq.provider');

console.log('🤖 Testing Groq Provider...');
console.log('GROQ_API_KEY exists:', !!process.env.GROQ_API_KEY);
console.log('GROQ_API_KEY length:', process.env.GROQ_API_KEY?.length);
console.log('AI_PROVIDER:', process.env.AI_PROVIDER);

const prov = new GroqProvider();
console.log('\n Provider name:', prov.name);
console.log('Has key:', !!prov.key);
console.log('Has client:', !!prov.client);

const testContext = {
  stage: 'initial',
  messageCount: 1,
  lastMessages: []
};

console.log('\n🧪 Testing detectIntent...');
prov.detectIntent('ola, preciso de ajuda', testContext, null)
  .then(result => {
    console.log('✅ Intent Detection Success:', JSON.stringify(result, null, 2));
    
    console.log('\n🧪 Testing generateResponse...');
    return prov.generateResponse(
      'ola, preciso de ajuda',
      result,
      testContext,
      { name: 'Cliente Teste' },
      null
    );
  })
  .then(response => {
    console.log('✅ Response Generation Success:', JSON.stringify(response, null, 2));
    process.exit(0);
  })
  .catch(error => {
    console.error('❌ ERROR:', error.message);
    console.error('Stack:', error.stack);
    process.exit(1);
  });
