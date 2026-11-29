# Imagem de produção do Plutus (para quem preferir Docker em vez do render.yaml).
# Banco: defina PLUTUS_DB=libsql://… + PLUTUS_DB_TOKEN (Turso), ou monte um volume em /data.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm test && npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    PLUTUS_DB=/data/plutus.db \
    PLUTUS_SECURE_COOKIES=1 \
    PLUTUS_TRUST_PROXY=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/api/health || exit 1
CMD ["node", "dist/server.mjs"]
