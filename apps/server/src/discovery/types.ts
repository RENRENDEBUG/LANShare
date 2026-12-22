import type { DeviceSource } from '@lanshare/shared';

export interface PeerAnnouncement {
  id: string;
  name: string;
  host: string;
  port: number;
  scheme: 'http' | 'https';
  source: Extract<DeviceSource, 'mdns' | 'udp'>;
}
