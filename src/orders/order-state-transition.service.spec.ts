import { ConflictException } from '@nestjs/common';
import { FulfillmentStatus, PaymentStatus } from '../../generated/prisma/enums';
import { OrderStateTransitionService } from './order-state-transition.service';

describe('OrderStateTransitionService', () => {
  const service = new OrderStateTransitionService();

  it('allows payment success to move a pending order into processing', () => {
    expect(() =>
      service.assertTransition(
        {
          fulfillmentStatus: FulfillmentStatus.PENDING,
          paymentStatus: PaymentStatus.PENDING,
        },
        {
          fulfillmentStatus: FulfillmentStatus.PROCESSING,
          paymentStatus: PaymentStatus.PAID,
        },
      ),
    ).not.toThrow();
  });

  it('rejects PENDING/FAILED as an invalid state pair', () => {
    expect(() =>
      service.assertTransition(
        {
          fulfillmentStatus: FulfillmentStatus.PENDING,
          paymentStatus: PaymentStatus.PENDING,
        },
        {
          fulfillmentStatus: FulfillmentStatus.PENDING,
          paymentStatus: PaymentStatus.FAILED,
        },
      ),
    ).toThrow(ConflictException);
  });

  it('allows payment failure to cancel a pending order', () => {
    expect(() =>
      service.assertTransition(
        {
          fulfillmentStatus: FulfillmentStatus.PENDING,
          paymentStatus: PaymentStatus.PENDING,
        },
        {
          fulfillmentStatus: FulfillmentStatus.CANCELLED,
          paymentStatus: PaymentStatus.FAILED,
        },
      ),
    ).not.toThrow();
  });

  it('rejects skipping the shipped state', () => {
    expect(() =>
      service.assertTransition(
        {
          fulfillmentStatus: FulfillmentStatus.PROCESSING,
          paymentStatus: PaymentStatus.PAID,
        },
        {
          fulfillmentStatus: FulfillmentStatus.DELIVERED,
          paymentStatus: PaymentStatus.PAID,
        },
      ),
    ).toThrow(ConflictException);
  });
});
