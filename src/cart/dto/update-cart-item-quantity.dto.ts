import { Type } from 'class-transformer';
import { IsInt, Min, Validate } from 'class-validator';
import { CartLineQuantityConstraint } from './cart-quantity.validator';

export class UpdateCartItemQuantityDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Validate(CartLineQuantityConstraint)
  quantity!: number;
}
