FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000
ENV DB_PATH=/app/data/umkm.sqlite

COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
    && mkdir -p /app/data \
    && chown node:node /app/data

COPY --from=build /app/dist ./dist

USER node
EXPOSE 4000

CMD ["node", "dist/index.js"]