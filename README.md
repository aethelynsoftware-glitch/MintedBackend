# MINTED Backend

Backend API for the MINTED e-commerce platform, built with NestJS and
TypeScript. PostgreSQL runs locally through Docker Compose.

## Requirements

- Node.js 22.12 or newer, or 24 or newer
- npm
- Docker with the Compose plugin

## Local setup

```bash
npm install
cp .env.example .env
docker compose up -d
npm run db:migrate -- --name init
```

Check that PostgreSQL is healthy:

```bash
docker compose ps
```

Start the API in watch mode:

```bash
npm run start:dev
```

The API listens on port `3000` by default. Set `PORT` in the shell to use a
different port.

## Build, lint, and tests

```bash
npm run build
npm run lint
npm test
npm run test:e2e
```

## Database

The Compose service exposes PostgreSQL only on `127.0.0.1:5432` by default and
stores data in the named `postgres_data` volume. Local connection defaults are
configured in `.env.example`; change them as needed for local development.
Do not use these development credentials in a deployed environment.

The Prisma schema is in `prisma/schema.prisma`. Use `npm run db:generate` after
changing it, and `npm run db:migrate -- --name <migration-name>` to create and
apply a local migration.
