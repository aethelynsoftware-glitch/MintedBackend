import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { StockDto, VariantDto } from './admin-products.dto';
describe('admin inventory validation', () => {
  it.each([-1, 1.5, 2147483648])(
    'rejects invalid stock %s',
    async (stockQuantity) => {
      expect(
        (await validate(plainToInstance(StockDto, { stockQuantity }))).length,
      ).toBeGreaterThan(0);
    },
  );
  it('rejects invalid color and size', async () => {
    const dto = plainToInstance(VariantDto, {
      sku: 'x',
      size: '??',
      colorName: 'Black',
      colorHex: 'red',
      stockQuantity: 1,
    });
    expect((await validate(dto)).length).toBeGreaterThanOrEqual(2);
  });
});
