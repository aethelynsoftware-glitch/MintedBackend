import { IsString, Matches, MaxLength } from 'class-validator';

export class ProductIdentifierDto {
  @IsString()
  @MaxLength(180)
  @Matches(
    /^(?:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[a-z0-9]+(?:-[a-z0-9]+)*)$/,
  )
  slugOrId!: string;
}
