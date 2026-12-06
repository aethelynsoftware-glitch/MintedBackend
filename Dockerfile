FROM node:24.14.0-alpine3.22 AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS build-dependencies
RUN npm ci

FROM build-dependencies AS build
COPY . .
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build?schema=public npm run db:generate
RUN npm run build

FROM build AS migration
USER node
CMD ["npm", "run", "db:migrate:deploy"]

FROM base AS runtime-dependencies
ENV NODE_ENV=production
# npm may install Prisma's optional peer CLI even when its direct dev dependency is omitted.
RUN npm ci --omit=dev --ignore-scripts \
    && rm -rf node_modules/prisma node_modules/.bin/prisma
RUN if [ -x node_modules/.bin/prisma ]; then echo "Prisma CLI must not be in production dependencies" >&2; exit 1; fi

# Explicit Render target: includes the Prisma CLI and migration history.
FROM build AS paas
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["sh", "scripts/start-paas.sh"]

FROM node:24.14.0-alpine3.22 AS production
ENV NODE_ENV=production
WORKDIR /app
COPY --from=runtime-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/generated ./generated
USER node
EXPOSE 3000
CMD ["node", "dist/src/main.js"]
