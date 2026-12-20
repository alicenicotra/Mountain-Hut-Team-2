# Stage 1: Build stage (installs the dependencies)
FROM node:24-alpine AS builder

WORKDIR /app

COPY package*.json ./
# No install scripts (SonarQube): argon2 ships a prebuilt binary for Alpine (musl),
# so nothing needs to be compiled
RUN npm ci --ignore-scripts

# Stage 2: Minimal runtime image
FROM node:24-alpine AS runner

WORKDIR /app
RUN mkdir -p /app/data && chown -R node:node /app

USER node

# Copy dependencies built from stage 1
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package*.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node drizzle.config.ts ./
COPY --chown=root:root --chmod=0555 docker-entrypoint.sh ./

EXPOSE 3000

ENV PORT=3000
ENV NODE_ENV=production

ENTRYPOINT ["/bin/sh", "./docker-entrypoint.sh"]
