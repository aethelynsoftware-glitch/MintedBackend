import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service';

const mailPayload = z.object({
  orderNumber: z.string(),
  customerEmail: z.string().email(),
  customerName: z.string(),
  trackingCode: z.string().optional(),
  total: z.string().optional(),
});

@Injectable()
export class OutboxDispatcherService {
  constructor(private readonly prisma: PrismaService) {}

  async dispatchBatch(limit = 10): Promise<{ sent: number; failed: number }> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new Error('Invalid batch limit');
    const mock =
      process.env.MAIL_TRANSPORT === 'mock' &&
      process.env.NODE_ENV !== 'production';
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT ?? '465');
    const from = process.env.MAIL_FROM;
    if (
      !mock &&
      (!host ||
        !from ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535 ||
        !process.env.SMTP_USER ||
        !process.env.SMTP_PASSWORD)
    )
      throw new ServiceUnavailableException('Correo no configurado');
    const transport = mock
      ? nodemailer.createTransport({ jsonTransport: true })
      : nodemailer.createTransport({
          host,
          port,
          secure: true,
          auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASSWORD,
          },
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 10000,
        });
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<
            Array<{ id: string; template: string; payload: unknown }>
          >`
          SELECT id::text AS id, template, payload FROM mail_outbox
          WHERE processed_at IS NULL ORDER BY created_at, id
          FOR UPDATE SKIP LOCKED LIMIT ${limit}::int
        `;
          let sent = 0,
            failed = 0;
          for (const row of rows) {
            try {
              const payload = mailPayload.parse(row.payload);
              if (
                row.template !== 'order_confirmation' &&
                row.template !== 'order_shipped'
              )
                throw new Error('Unknown template');
              if (row.template === 'order_shipped' && !payload.trackingCode)
                throw new Error('Missing tracking');
              await transport.sendMail({
                from: from ?? 'minted@example.test',
                to: payload.customerEmail,
                subject:
                  row.template === 'order_shipped'
                    ? `Pedido ${payload.orderNumber} enviado`
                    : `Pedido ${payload.orderNumber} confirmado`,
                text:
                  row.template === 'order_shipped'
                    ? `Hola ${payload.customerName}, tu pedido ${payload.orderNumber} fue enviado. Seguimiento: ${payload.trackingCode}`
                    : `Hola ${payload.customerName}, tu pedido ${payload.orderNumber} fue confirmado. Total: ${payload.total ?? ''}`,
                messageId: `<minted-${row.id}@minted.local>`,
              });
              await tx.mailOutbox.update({
                where: { id: row.id },
                data: { processedAt: new Date() },
              });
              sent++;
            } catch {
              failed++;
            }
          }
          return { sent, failed };
        },
        { timeout: 120000 },
      );
    } finally {
      transport.close();
    }
  }
}
