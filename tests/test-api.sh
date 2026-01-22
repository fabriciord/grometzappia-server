#!/bin/bash

echo "=== Testando API GrometZappIA ==="

echo "1. Testando health check..."
curl -s http://localhost:5001/api/health

echo -e "\n\n2. Registrando usuário..."
REGISTER_RESPONSE=$(curl -s -X POST http://localhost:5001/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Teste User","email":"teste@teste.com","password":"123456"}')

echo "Resposta do registro: $REGISTER_RESPONSE"

# Extrair token da resposta (assumindo formato JSON)
TOKEN=$(echo $REGISTER_RESPONSE | grep -o '"token":"[^"]*"' | cut -d'"' -f4)
echo "Token extraído: $TOKEN"

if [ -n "$TOKEN" ]; then
    echo -e "\n\n3. Testando criação de WhatsApp..."
    curl -s -X POST http://localhost:5001/api/whatsapp \
      -H "Content-Type: application/json" \
      -H "Authorization: Bearer $TOKEN" \
      -d '{"name":"WhatsApp Teste","phone":"+5511999999999"}'
else
    echo "Erro: Token não encontrado"
fi

echo -e "\n\nTeste concluído."