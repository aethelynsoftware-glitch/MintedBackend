export interface OrderConfirmationItem {
  productName: string;
  size: string;
  color: string;
  quantity: number;
  totalPrice: string;
}

export interface OrderConfirmationMail {
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  total: string;
  items: OrderConfirmationItem[];
}

/**
 * Transactional mail port. Implementations must not run inside the order
 * transaction and must never make order creation fail.
 */
export abstract class MailService {
  abstract enqueueOrderConfirmation(mail: OrderConfirmationMail): Promise<void>;
}
