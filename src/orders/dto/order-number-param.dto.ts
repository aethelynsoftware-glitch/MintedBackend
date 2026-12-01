import { Matches } from 'class-validator';
import { ORDER_NUMBER_PATTERN } from '../order-number';

export class OrderNumberParamDto {
  @Matches(ORDER_NUMBER_PATTERN)
  orderNumber!: string;
}
