import { Laptop, Monitor, Server, Smartphone, Tablet } from 'lucide-react';
import type { DeviceInfo } from '@lanshare/shared';

function AppleGlyph({ size, className }: { size: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M16.37 12.62c.02 2.5 2.19 3.33 2.22 3.34-.02.06-.35 1.2-1.15 2.37-.7.99-1.42 1.98-2.56 2.01-1.12.02-1.48-.66-2.76-.66-1.28 0-1.68.64-2.74.68-1.1.04-1.93-1.09-2.64-2.08-1.45-2.1-2.56-5.93-1.07-8.52.74-1.29 2.06-2.1 3.49-2.12 1.08-.02 2.1.73 2.76.73.66 0 1.9-.9 3.2-.77.54.02 2.07.22 3.05 1.64-.08.05-1.82 1.06-1.8 3.18ZM14.39 5.93c.58-.7.97-1.68.86-2.65-.84.03-1.86.56-2.46 1.26-.54.62-1.01 1.62-.88 2.57.94.07 1.9-.48 2.48-1.18Z" />
    </svg>
  );
}

export function DeviceGlyph({ device, size = 28, className = '' }: { device: DeviceInfo; size?: number; className?: string }) {
  const os = (device.os ?? '').toLowerCase();
  const isApple = device.kind === 'node' ? false : os.includes('ios') || os.includes('ipad') || os.includes('mac');
  if (isApple) return <AppleGlyph size={size} className={className} />;
  if (device.kind === 'node') return <Server size={size} className={className} strokeWidth={1.9} />;
  switch (device.deviceType) {
    case 'laptop':
      return <Laptop size={size} className={className} strokeWidth={1.9} />;
    case 'phone':
      return <Smartphone size={size} className={className} strokeWidth={1.9} />;
    case 'tablet':
      return <Tablet size={size} className={className} strokeWidth={1.9} />;
    case 'desktop':
    case 'unknown':
    default:
      return <Monitor size={size} className={className} strokeWidth={1.9} />;
  }
}
