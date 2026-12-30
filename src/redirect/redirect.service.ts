import { BadRequestException, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IncomingCall, IncomingHandler } from '../sip/incoming-call.js';
import { SipService } from '../sip/sip.service.js';
import { AudioService } from '../call/audio.service.js';

interface Setting {
  number: string;
  musicName: string;
  audio: { alaw: Buffer; ulaw: Buffer };
}

@Injectable()
export class RedirectService implements OnModuleInit, IncomingHandler {
  private setting: Setting | null = null;
  private active = 0;

  constructor(
    private readonly sip: SipService,
    private readonly audio: AudioService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.sip.setIncomingHandler(this);
  }

  async set(number: string, file: Express.Multer.File) {
    if (!file)
      throw new BadRequestException('music file is required (field: music)');
    const audio = await this.audio.toG711(file, 1);
    const digits = number.replace(/\D/g, '').replace(/^88/, '');
    const body =
      this.config.get('DIAL_NUMBER_FORMAT') === 'intl' ? `88${digits}` : digits;
    this.setting = {
      number: `${this.config.get('DIAL_PREFIX') ?? ''}${body}`,
      musicName: file.originalname,
      audio,
    };
    return this.get();
  }

  get() {
    if (!this.setting) return { enabled: false };
    const { number, musicName } = this.setting;
    return { enabled: true, number, musicName, activeCalls: this.active };
  }

  clear() {
    this.setting = null;
    return this.get();
  }

  canAccept() {
    return (
      !!this.setting &&
      this.active < Number(this.config.get('CALL_MAX_CONCURRENT') ?? 3)
    );
  }

  handle(inc: IncomingCall) {
    const s = this.setting!;
    let out: { hangup: () => void } | undefined;
    let over = false;

    this.active++;
    inc.onEnd(() => {
      over = true;
      this.active--;
      out?.hangup();
    });
    inc.answer();
    inc.playMusic(s.audio);

    this.sip
      .makeCall({
        number: s.number,
        audio: s.audio,
        codec: inc.pt,
        ringSeconds: Number(this.config.get('RING_SECONDS') ?? 30),
        onStatus: (status) => {
          if (
            ['COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED', 'CANCELLED'].includes(
              status,
            )
          ) {
            inc.hangup();
          }
        },
        onMedia: (media) => {
          inc.stopMusic();
          media.onRtp((p) => inc.send(p));
          inc.onRtp((p) => media.send(p));
        },
      })
      .then((handle) => {
        out = handle;
        if (over) handle.hangup();
      })
      .catch(() => inc.hangup());
  }
}
