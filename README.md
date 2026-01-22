# GrometZappIA Server (Backend)

Backend do GrometZappIA construído com Node.js + Express.

## ✅ Requisitos

- Node.js 18+
- MongoDB

## ⚙️ Configuração

Copie o .env.example para .env e ajuste as variáveis:

```
cp .env.example .env
```

Principais variáveis:
- `PORT` (ex.: 5001)
- `MONGODB_URI`
- `JWT_SECRET`
- `CLIENT_URL`/`CLIENT_URLS`

## ▶️ Executar em desenvolvimento

```
npm install
npm run dev
```

API exposta por padrão em http://localhost:5001.
