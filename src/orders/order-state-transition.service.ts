import { ConflictException, Injectable } from '@nestjs/common';
import { FulfillmentStatus, PaymentStatus } from '../../generated/prisma/enums';

export interface OrderState {
  fulfillmentStatus: FulfillmentStatus;
  paymentStatus: PaymentStatus;
}

function stateKey(state: OrderState): string {
  return `${state.fulfillmentStatus}/${state.paymentStatus}`;
}

const validStates = new Set([
  'PENDING/PENDING',
  'PROCESSING/PAID',
  'SHIPPED/PAID',
  'DELIVERED/PAID',
  'CANCELLED/PENDING',
  'CANCELLED/FAILED',
  'CANCELLED/REFUNDED',
  'CANCELLED/REFUND_PENDING',
]);

const allowedTransitions = new Map<string, ReadonlySet<string>>([
  [
    'PENDING/PENDING',
    new Set(['PROCESSING/PAID', 'CANCELLED/PENDING', 'CANCELLED/FAILED']),
  ],
  ['CANCELLED/PENDING', new Set(['CANCELLED/REFUND_PENDING'])],
  ['CANCELLED/FAILED', new Set(['CANCELLED/REFUND_PENDING'])],
  ['PROCESSING/PAID', new Set(['SHIPPED/PAID', 'CANCELLED/REFUND_PENDING'])],
  ['SHIPPED/PAID', new Set(['DELIVERED/PAID', 'CANCELLED/REFUND_PENDING'])],
  ['CANCELLED/REFUND_PENDING', new Set(['CANCELLED/REFUNDED'])],
]);

@Injectable()
export class OrderStateTransitionService {
  assertTransition(current: OrderState, next: OrderState): void {
    const nextKey = stateKey(next);

    if (!validStates.has(nextKey)) {
      throw new ConflictException(`Invalid order state: ${nextKey}`);
    }

    if (!allowedTransitions.get(stateKey(current))?.has(nextKey)) {
      throw new ConflictException(
        `Invalid order transition: ${stateKey(current)} -> ${nextKey}`,
      );
    }
  }
}
