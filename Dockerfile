FROM node:26.14.0-bookworm-slim AS build

# Some platforms inject NODE_ENV as a build arg; force devDependencies (TypeScript, Vite) to install.
ENV NODE_ENV=development

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

RUN chown node:node /app

USER node

COPY --chown=node:node package*.json ./
COPY --chown=node:node prisma ./prisma

RUN npm ci

COPY --chown=node:node . .

RUN npx prisma generate
# Build with NODE_ENV=production so Vite emits React's production bundle.
RUN NODE_ENV=production npm run build
RUN npm prune --omit=dev

FROM node:26.14.0-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
# No outbound Prisma CLI update/telemetry checks from the production container.
ENV CHECKPOINT_DISABLE=1

COPY --from=build --chown=root:root /app/node_modules ./node_modules
COPY --from=build --chown=root:root /app/prisma ./prisma
COPY --from=build --chown=root:root /app/dist ./dist
COPY --chown=root:root package*.json ./
COPY --chown=root:root scripts/docker-start.sh ./scripts/docker-start.sh
# Reference data seeded on start. Only these two folders: legacy employee data is never in the image.
COPY --chown=root:root seed/picklists ./seed/picklists
COPY --chown=root:root seed/demo ./seed/demo

USER node

EXPOSE 8000

# Applies migrations (retrying until Postgres accepts connections), then starts the server.
CMD ["sh", "scripts/docker-start.sh"]
