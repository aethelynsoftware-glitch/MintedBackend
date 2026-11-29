import { Type } from 'class-transformer';
import { IsInt, IsUUID, Min, Validate } from 'class-validator';
import { CartLineQuantityConstraint } from './cart-quantity.validator';

export class AddCartItemDto {
  @IsUUID('4')
  variantId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Validate(CartLineQuantityConstraint)
  quantity!: number;
}
