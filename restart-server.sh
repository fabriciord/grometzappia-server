#!/bin/bash

echo "🔄 Reiniciando servidor backend..."

# Encontrar processo node rodando na porta 5001
PID=$(lsof -ti:5001)

if [ -z "$PID" ]; then
  echo "❌ Servidor não está rodando na porta 5001"
  echo "   Inicie manualmente com: cd server && PORT=5001 node index.js"
  exit 1
fi

echo "📌 Processo encontrado: PID $PID"
echo "🛑 Parando servidor..."
kill $PID

# Aguardar processo terminar
sleep 2

echo "🚀 Iniciando servidor com correções..."
cd "$(dirname "$0")"
PORT=5001 node index.js > ../logs/server.log 2>&1 &

NEW_PID=$!
echo "✅ Servidor reiniciado com PID $NEW_PID"
echo "📋 Logs em: logs/server.log"
echo ""
echo "Para acompanhar os logs:"
echo "  tail -f logs/server.log"
