import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ConnectSipDto {
  @ApiProperty({
    description: 'SIP server IP address or hostname',
    example: '192.168.1.10',
    pattern: '^[A-Za-z0-9.-]{1,253}$',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9.-]{1,253}$/, {
    message: 'server must be an IP address or hostname',
  })
  server: string;

  @ApiProperty({
    description: 'SIP extension / username',
    example: '1001',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_.+-]{1,32}$/, {
    message: 'extension contains invalid characters',
  })
  extension: string;

  @ApiProperty({
    description: 'SIP password',
    example: 'secret',
  })
  @IsString()
  @IsNotEmpty()
  password: string;

  @ApiPropertyOptional({
    description: 'SIP server port',
    minimum: 1,
    maximum: 65535,
    default: 5060,
    example: 5060,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;
}
