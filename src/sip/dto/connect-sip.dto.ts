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

export class ConnectSipDto {
  @IsString()
  @Matches(/^[A-Za-z0-9.-]{1,253}$/, {
    message: 'server must be an IP address or hostname',
  })
  server: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_.+-]{1,32}$/, {
    message: 'extension contains invalid characters',
  })
  extension: string;

  @IsString()
  @IsNotEmpty()
  password: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;
}
