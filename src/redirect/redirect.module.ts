import { Module } from '@nestjs/common';
import { SipModule } from '../sip/sip.module.js';
import { RedirectController } from './redirect.controller.js';
import { RedirectService } from './redirect.service.js';
import { AudioService } from '../call/audio.service.js';

@Module({
  imports: [SipModule],
  controllers: [RedirectController],
  providers: [RedirectService, AudioService],
})
export class RedirectModule {}
