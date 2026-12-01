import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrderHistoryQueryDto } from './order-history-query.dto';

describe('order history pagination', () => {
  it('uses bounded defaults and accepts numeric query values', async () => {
    const defaults = plainToInstance(OrderHistoryQueryDto, {});
    expect(defaults).toMatchObject({ page: 1, limit: 20 });
    const values = plainToInstance(OrderHistoryQueryDto, {
      page: '2',
      limit: '5',
    });
    expect(await validate(values)).toHaveLength(0);
    expect(values).toMatchObject({ page: 2, limit: 5 });
  });

  it.each([
    { page: '0' },
    { page: '1.5' },
    { limit: '101' },
    { limit: '-1' },
    { page: 'NaN' },
  ])('rejects invalid pagination %j', async (query) => {
    expect(
      (await validate(plainToInstance(OrderHistoryQueryDto, query))).length,
    ).toBeGreaterThan(0);
  });
});
