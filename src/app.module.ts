import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { SipModule } from './sip/sip.module.js';
import { CallModule } from './call/call.module.js';
import { RedirectModule } from './redirect/redirect.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    SipModule,
    CallModule,
    RedirectModule,
  ],
})
export class AppModule {}
