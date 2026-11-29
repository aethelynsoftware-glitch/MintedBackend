import { IsUUID } from 'class-validator';

export class CartItemIdDto {
  @IsUUID('4')
  itemId!: string;
}
