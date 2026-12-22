import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  type LucideIcon,
} from 'lucide-react';
import { fileCategory, type FileVisualCategory } from '../utils/format';

const STYLES: Record<FileVisualCategory, { icon: LucideIcon; className: string }> = {
  image: { icon: FileImage, className: 'border-transparent bg-gradient-to-br from-brand to-accent text-white shadow-button' },
  video: { icon: FileVideo, className: 'border-violet-400/25 bg-violet-500/15 text-violet-500' },
  audio: { icon: FileAudio, className: 'border-emerald-400/25 bg-emerald-500/15 text-emerald-500' },
  pdf: { icon: FileText, className: 'border-rose-400/25 bg-rose-500/15 text-rose-500' },
  archive: { icon: FileArchive, className: 'border-amber-400/25 bg-amber-500/15 text-amber-500' },
  document: { icon: FileText, className: 'border-sky-400/25 bg-sky-500/15 text-sky-500' },
  code: { icon: FileCode2, className: 'border-indigo-400/25 bg-indigo-500/15 text-indigo-400' },
  other: { icon: File, className: 'border-line bg-elevated text-muted' },
};

const SIZES = {
  sm: { box: 'h-9 w-9 rounded-lg', icon: 16 },
  md: { box: 'h-11 w-11 rounded-xl', icon: 20 },
  lg: { box: 'h-14 w-14 rounded-2xl', icon: 25 },
  xl: { box: 'h-[72px] w-[72px] rounded-[20px]', icon: 34 },
} as const;

export function FileTypeIcon({
  fileName,
  mime = '',
  size = 'md',
  className = '',
}: {
  fileName: string;
  mime?: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const category = fileCategory(fileName, mime);
  const style = STYLES[category];
  const dims = SIZES[size];
  const Icon = style.icon;
  return (
    <div
      className={`flex shrink-0 items-center justify-center border ${dims.box} ${style.className} ${className}`}
      aria-hidden="true"
    >
      <Icon size={dims.icon} strokeWidth={2} />
    </div>
  );
}
