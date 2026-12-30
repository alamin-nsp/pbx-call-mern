import { randomInt } from 'crypto';
import * as dgram from 'dgram';
import {
  extractUri,
  Hdr,
  header,
  newBranch,
  newTag,
  parseSdp,
  rtpPacket,
  serialize,
  SipMessage,
} from './sip.util.js';

export interface IncomingHandler {
  canAccept(): boolean;
  handle(call: IncomingCall): void;
}

interface Deps {
  localIp: string;
  localPort: number;
  extension: string;
  send: (buf: Buffer, port: number, host: string) => void;
  onClosed: () => void;
}

export class IncomingCall {
  private readonly toTag = newTag();
  private okTimer?: NodeJS.Timeout;
  private musicTimer?: NodeJS.Timeout;
  private ended = false;
  private endListeners: (() => void)[] = [];

  constructor(
    private req: SipMessage,
    private rinfo: { address: string; port: number },
    private remoteRtp: { ip: string; port: number },
    readonly pt: number,
    private readonly rtp: { sock: dgram.Socket; port: number },
    private readonly deps: Deps,
  ) {}

  onEnd(cb: () => void) {
    this.endListeners.push(cb);
  }

  answer() {
    this.sendOk();
    let tries = 0;
    // ACK না আসা পর্যন্ত 200 OK আবার পাঠানো
    this.okTimer = setInterval(() => {
      if (++tries > 30) return this.hangup();
      this.sendOk();
    }, 1000);
  }

  ack() {
    clearInterval(this.okTimer);
  }

  reinvite(req: SipMessage, rinfo: { address: string; port: number }) {
    this.req = req;
    this.rinfo = rinfo;
    const sdp = parseSdp(req.body);
    if (sdp) this.remoteRtp = { ip: sdp.ip, port: sdp.port };
    this.sendOk();
  }

  playMusic(audio: { alaw: Buffer; ulaw: Buffer }) {
    const data = this.pt === 8 ? audio.alaw : audio.ulaw;
    let seq = randomInt(0, 65535);
    let ts = randomInt(0, 2 ** 31);
    const ssrc = randomInt(1, 2 ** 31);
    let offset = 0;
    let next = Date.now();

    const tick = () => {
      if (this.ended) return;
      if (offset + 160 > data.length) offset = 0; // লুপ
      this.send(
        rtpPacket(
          seq++,
          ts,
          ssrc,
          this.pt,
          false,
          data.subarray(offset, offset + 160),
        ),
      );
      ts = (ts + 160) >>> 0;
      offset += 160;
      next += 20;
      this.musicTimer = setTimeout(tick, Math.max(0, next - Date.now()));
    };
    tick();
  }

  stopMusic() {
    clearTimeout(this.musicTimer);
  }

  send(packet: Buffer) {
    if (!this.ended)
      this.rtp.sock.send(packet, this.remoteRtp.port, this.remoteRtp.ip);
  }

  onRtp(cb: (packet: Buffer) => void) {
    this.rtp.sock.on('message', cb);
  }

  hangup() {
    if (this.ended) return;
    const target =
      extractUri(header(this.req, 'contact')) ??
      extractUri(header(this.req, 'from'));
    const headers: Hdr[] = [
      [
        'Via',
        `SIP/2.0/UDP ${this.deps.localIp}:${this.deps.localPort};branch=${newBranch()};rport`,
      ],
      ['Max-Forwards', '70'],
      ...(this.req.headers.get('record-route') ?? []).map((r): Hdr => [
        'Route',
        r,
      ]),
      ['From', this.localTo()],
      ['To', header(this.req, 'from') ?? ''],
      ['Call-ID', header(this.req, 'call-id') ?? ''],
      ['CSeq', '1 BYE'],
    ];
    this.deps.send(
      serialize(`BYE ${target} SIP/2.0`, headers),
      this.rinfo.port,
      this.rinfo.address,
    );
    this.close();
  }

  close() {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.okTimer);
    this.stopMusic();
    this.rtp.sock.close();
    this.deps.onClosed();
    this.endListeners.forEach((cb) => cb());
  }

  private localTo() {
    const to = header(this.req, 'to') ?? '';
    return /;tag=/i.test(to) ? to : `${to};tag=${this.toTag}`;
  }

  private sendOk() {
    const { localIp, localPort, extension } = this.deps;
    const sdp = [
      'v=0',
      `o=- 1 1 IN IP4 ${localIp}`,
      's=Call',
      `c=IN IP4 ${localIp}`,
      't=0 0',
      `m=audio ${this.rtp.port} RTP/AVP ${this.pt}`,
      `a=rtpmap:${this.pt} ${this.pt === 8 ? 'PCMA' : 'PCMU'}/8000`,
      'a=ptime:20',
      'a=sendrecv',
      '',
    ].join('\r\n');
    const headers: Hdr[] = [
      ...(this.req.headers.get('via') ?? []).map((v): Hdr => ['Via', v]),
      ...(this.req.headers.get('record-route') ?? []).map((r): Hdr => [
        'Record-Route',
        r,
      ]),
      ['From', header(this.req, 'from') ?? ''],
      ['To', this.localTo()],
      ['Call-ID', header(this.req, 'call-id') ?? ''],
      ['CSeq', header(this.req, 'cseq') ?? ''],
      ['Contact', `<sip:${extension}@${localIp}:${localPort}>`],
      ['Content-Type', 'application/sdp'],
    ];
    this.deps.send(
      serialize('SIP/2.0 200 OK', headers, sdp),
      this.rinfo.port,
      this.rinfo.address,
    );
  }
}
