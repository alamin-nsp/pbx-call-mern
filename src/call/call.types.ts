import { SipCallStatus } from '../sip/sip.service.js';

export type CallStatus = SipCallStatus;

export interface CallRecord {
  id: string;
  number: string;
  audioName: string;
  repeat: number;
  status: CallStatus;
  reason?: string;
  createdAt: string;
  answeredAt?: string;
  endedAt?: string;
  durationSec?: number;
}
