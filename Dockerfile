# Dabba Hisaab runs as one small Node process: Express API + built React app + SQLite.
FROM node:22-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8787

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 8787

# SQLite lives in /app/data by default. Mount a persistent volume here if the
# hosting platform has an ephemeral filesystem and you want data to survive
# restarts/redeploys.
CMD ["npm", "start"]
