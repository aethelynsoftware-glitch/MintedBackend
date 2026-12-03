import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export const API_PAYMENT_METHODS = [
  'credit_card',
  'paypal',
  'transfer',
  'qr_banco_economico',
] as const;

export type ApiPaymentMethod = (typeof API_PAYMENT_METHODS)[number];

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function uppercaseString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim().toUpperCase() : value;
}

export class ShippingAddressDto {
  @Transform(trimString)
  @IsString()
  @Length(1, 201)
  fullName!: string;

  @Transform(trimString)
  @IsOptional()
  @IsEmail()
  @MaxLength(320)
  email?: string;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @Length(1, 32)
  phone?: string;

  @Transform(trimString)
  @IsString()
  @Length(1, 255)
  addressLine1!: string;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @Length(1, 255)
  addressLine2?: string;

  @Transform(trimString)
  @IsString()
  @Length(1, 120)
  city!: string;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @Length(1, 120)
  state?: string;

  @Transform(trimString)
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]{1,31}$/)
  postalCode!: string;

  @Transform(uppercaseString)
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  country!: string;
}

export class CreateOrderDto {
  @IsObject()
  @ValidateNested()
  @Type(() => ShippingAddressDto)
  shippingAddress!: ShippingAddressDto;

  @IsIn(API_PAYMENT_METHODS)
  paymentMethod!: ApiPaymentMethod;

  @Transform(trimString)
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  notes?: string;
}
