import { Module } from '@nestjs/common';
import { SipController } from './sip.controller.js';
import { SipService } from './sip.service.js';

@Module({
  controllers: [SipController],
  providers: [SipService],
  exports: [SipService],
})
export class SipModule {}
