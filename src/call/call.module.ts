import { Module } from '@nestjs/common';
import { SipModule } from '../sip/sip.module.js';
import { CallController } from './call.controller.js';
import { AudioService } from './audio.service.js';
import { CallService } from './call.service.js';

@Module({
  imports: [SipModule],
  controllers: [CallController],
  providers: [CallService, AudioService],
})
export class CallModule {}
