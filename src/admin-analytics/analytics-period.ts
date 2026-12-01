import { BadRequestException } from '@nestjs/common';
import type { AnalyticsQueryDto } from './analytics-query.dto';

function parseDate(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() < 2000 ||
    date.getUTCFullYear() > 9998 ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new BadRequestException('Fecha inválida');
  return date;
}
export function analyticsPeriod(
  query: AnalyticsQueryDto,
  now = new Date(),
): { start: Date; end: Date } {
  if ((query.from === undefined) !== (query.to === undefined))
    throw new BadRequestException('from y to deben proporcionarse juntos');
  const start = query.from
    ? parseDate(query.from)
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const last = query.to
    ? parseDate(query.to)
    : new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
  const end = new Date(last.getTime() + 86400000);
  if (end <= start || end.getTime() - start.getTime() > 366 * 86400000)
    throw new BadRequestException('Periodo inválido o superior a 366 días');
  return { start, end };
}
