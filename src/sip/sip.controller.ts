import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../  common/api-key.guard.js';
import { SipService } from './sip.service.js';
import { ConnectSipDto } from './dto/connect-sip.dto.js';

@UseGuards(ApiKeyGuard)
@Controller('sip')
export class SipController {
  constructor(private readonly sip: SipService) {}

  @Post('connect')
  async connect(@Body() dto: ConnectSipDto) {
    try {
      await this.sip.connect({
        server: dto.server,
        port: dto.port ?? 5060,
        extension: dto.extension,
        password: dto.password,
      });
    } catch (e) {
      throw new BadGatewayException((e as Error).message);
    }
    return this.sip.getStatus();
  }

  @Get('status')
  status() {
    return this.sip.getStatus();
  }

  @Post('disconnect')
  async disconnect() {
    await this.sip.disconnect();
    return this.sip.getStatus();
  }
}
