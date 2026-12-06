#!/bin/sh
set -eu
npm run db:migrate:deploy
npm run db:seed:prod
exec npm run start:prod
