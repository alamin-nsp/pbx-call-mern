import { IsString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SetRedirectDto {
  @ApiProperty({
    description: 'Bangladeshi mobile number to redirect incoming calls to',
    example: '01712345678',
    pattern: '^(?:\\+?88)?01[3-9]\\d{8}$',
  })
  @IsString()
  @Matches(/^(?:\+?88)?01[3-9]\d{8}$/, {
    message: 'invalid Bangladeshi mobile number',
  })
  number: string;
}
