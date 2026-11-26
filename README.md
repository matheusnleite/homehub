# HomeHub

Mini OS PWA para acessar e controlar apps dos seus projetos pelo celular (Tailscale/LAN).

## O que faz

- Grade de apps com status.
- Iniciar, parar, reiniciar.
- Log ao vivo + log persistido por app.
- Reattach após restart do HomeHub (PID/porta).
- Login por senha.

## Stack

- Node.js + TypeScript
- Server: Fastify
- App: React + Vite + PWA

## Rodar

```bash
npm install
cp homehub.config.example.json homehub.config.json
npm run dev
```

Prod:

```bash
npm run build
npm start
```

## Config

`homehub.config.json`:

```json
{
  "host": "0.0.0.0",
  "port": 8788,
  "apps": [
    {
      "id": "meu-app",
      "name": "Meu App",
      "cwd": "C:/caminho/do/projeto",
      "startCommand": "npm run dev",
      "url": "http://100.x.y.z:3000",
      "port": 3000,
      "icon": "🚀",
      "autostart": false
    }
  ]
}
```

## Env

Veja `.env.example`. Senha pode ser `HOMEHUB_PASSWORD`; se ausente, HomeHub gera e salva em `~/.homehub/credentials.json`.

## Dados

Runtime em `~/.homehub/`:

- `credentials.json`
- `pids/*.json`
- `logs/<id>.log` (rotação 1 MB, 1 backup)
