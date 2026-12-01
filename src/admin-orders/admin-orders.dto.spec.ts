import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminOrdersQueryDto, UpdateOrderStatusDto } from './admin-orders.dto';
describe('admin order validation', () => {
  it.each([{ page: '0' }, { limit: '101' }, { status: 'UNKNOWN' }])(
    'rejects invalid query %j',
    async (query) => {
      expect(
        (await validate(plainToInstance(AdminOrdersQueryDto, query))).length,
      ).toBeGreaterThan(0);
    },
  );
  it('rejects an unknown status', async () => {
    expect(
      (
        await validate(
          plainToInstance(UpdateOrderStatusDto, { status: 'PAID' }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });
});
