import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiKeyGuard } from '../  common/api-key.guard.js';
import { SipService } from './sip.service.js';
import { ConnectSipDto } from './dto/connect-sip.dto.js';
import { SipStatusResponseDto } from './dto/sip-status-response.dto.js';

@ApiTags('sip')
@ApiSecurity('api-key')
@ApiUnauthorizedResponse({ description: 'Missing or invalid x-api-key header' })
@UseGuards(ApiKeyGuard)
@Controller('sip')
export class SipController {
  constructor(private readonly sip: SipService) {}

  @Post('connect')
  @ApiOperation({ summary: 'Connect and register with the SIP server' })
  @ApiOkResponse({
    description: 'Registration result',
    type: SipStatusResponseDto,
  })
  @ApiBadRequestResponse({ description: 'Invalid SIP connection details' })
  @ApiBadGatewayResponse({ description: 'SIP registration failed' })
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
  @ApiOperation({ summary: 'Get current SIP registration status' })
  @ApiOkResponse({ type: SipStatusResponseDto })
  status() {
    return this.sip.getStatus();
  }

  @Post('disconnect')
  @ApiOperation({ summary: 'Disconnect from the SIP server' })
  @ApiOkResponse({ type: SipStatusResponseDto })
  async disconnect() {
    await this.sip.disconnect();
    return this.sip.getStatus();
  }
}
