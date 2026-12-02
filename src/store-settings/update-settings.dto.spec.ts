import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSettingsDto } from './update-settings.dto';

describe('store settings validation', () => {
  it.each([
    { freeShippingThreshold: '-1' },
    { standardShippingRate: '1.001' },
    { currency: 'EUR' },
    { supportEmail: 'bad-email' },
    { enableDiscounts: 'true' },
  ])('rejects invalid input %j', async (input) => {
    expect(
      (await validate(plainToInstance(UpdateSettingsDto, input))).length,
    ).toBeGreaterThan(0);
  });
  it('accepts exact decimal strings and numeric amounts', async () => {
    const dto = plainToInstance(UpdateSettingsDto, {
      freeShippingThreshold: '20.25',
      standardShippingRate: 3.5,
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.standardShippingRate).toBe('3.5');
  });
});
