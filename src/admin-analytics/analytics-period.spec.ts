import { BadRequestException } from '@nestjs/common';
import { analyticsPeriod } from './analytics-period';
import { AnalyticsQueryDto } from './analytics-query.dto';

describe('analytics periods', () => {
  it('defaults to the current UTC month', () => {
    const result = analyticsPeriod(
      new AnalyticsQueryDto(),
      new Date('2026-12-04T05:00:00Z'),
    );
    expect(result.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(result.end.toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });
  it.each([
    { from: '2025-02-30', to: '2025-03-01' },
    { from: '2025-03-01' },
    { from: '2025-03-02', to: '2025-03-01' },
    { from: '2024-01-01', to: '2025-01-01' },
  ])('rejects invalid range %j', (input) => {
    expect(() =>
      analyticsPeriod(Object.assign(new AnalyticsQueryDto(), input)),
    ).toThrow(BadRequestException);
  });
});
