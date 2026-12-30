import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SipStatusResponseDto {
  @ApiProperty({
    enum: ['DISCONNECTED', 'REGISTERING', 'REGISTERED', 'FAILED'],
    example: 'REGISTERED',
  })
  state: string;

  @ApiProperty({ example: true })
  registered: boolean;

  @ApiPropertyOptional({ example: '192.168.1.10' })
  server?: string;

  @ApiPropertyOptional({ example: 5060 })
  port?: number;

  @ApiPropertyOptional({ example: '1001' })
  extension?: string;

  @ApiPropertyOptional({ description: 'Local IP used for SIP/RTP' })
  localIp?: string;

  @ApiProperty({ example: 0 })
  activeCalls: number;

  @ApiPropertyOptional({ description: 'Last registration error' })
  lastError?: string;
}
