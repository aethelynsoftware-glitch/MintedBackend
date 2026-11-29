import {
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { validateEnvironment } from '../../config/env.validation';

@ValidatorConstraint({ name: 'cartLineQuantity', async: false })
export class CartLineQuantityConstraint implements ValidatorConstraintInterface {
  validate(quantity: unknown): boolean {
    if (typeof quantity !== 'number') {
      return true;
    }
    return quantity <= validateEnvironment(process.env).CART_MAX_LINE_QUANTITY;
  }

  defaultMessage(): string {
    return `quantity must be at most ${validateEnvironment(process.env).CART_MAX_LINE_QUANTITY}`;
  }
}
