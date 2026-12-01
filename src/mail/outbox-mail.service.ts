import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { MailService, OrderConfirmationMail } from './mail.service';

/**
 * Stores the confirmation message in PostgreSQL. A future worker can read
 * unprocessed rows and hand them to Resend/SendGrid. No personal data is
 * written to logs; only the non-sensitive order number is logged.
 */
@Injectable()
export class OutboxMailService extends MailService {
  private readonly logger = new Logger(OutboxMailService.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async enqueueOrderConfirmation(mail: OrderConfirmationMail): Promise<void> {
    const payload: Prisma.InputJsonValue = {
      orderId: mail.orderId,
      orderNumber: mail.orderNumber,
      customerName: mail.customerName,
      customerEmail: mail.customerEmail,
      total: mail.total,
      items: mail.items.map((item) => ({
        productName: item.productName,
        size: item.size,
        color: item.color,
        quantity: item.quantity,
        totalPrice: item.totalPrice,
      })),
    };

    await this.prisma.mailOutbox.create({
      data: {
        orderId: mail.orderId,
        template: 'order_confirmation',
        payload,
      },
    });

    this.logger.log(`Order confirmation queued: ${mail.orderNumber}`);
  }
}
