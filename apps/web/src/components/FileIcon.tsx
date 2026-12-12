import { Archive, File, FileAudio, FileText, FileVideo, Image as ImageIcon } from 'lucide-react';
import { fileKind } from '@/lib/format';
import { cx } from './ui';

const TONES: Record<ReturnType<typeof fileKind>, string> = {
  image: 'bg-[#fff1e6] text-[#d46b08] dark:bg-[#2e2014] dark:text-[#f0a35b]',
  video: 'bg-[#f0eaff] text-[#6e44d9] dark:bg-[#231b3a] dark:text-[#ab8cff]',
  audio: 'bg-[#e8f8f1] text-[#16875a] dark:bg-[#12271e] dark:text-[#4fd39b]',
  pdf: 'bg-[#ffecec] text-[#c43c3c] dark:bg-[#311818] dark:text-[#f07b7b]',
  archive: 'bg-[#f1f1ef] text-[#6b6b70] dark:bg-[#26262a] dark:text-[#a8a8b0]',
  doc: 'bg-[#e8f2ff] text-[#0a6ad9] dark:bg-[#14253d] dark:text-[#6fb0ff]',
  file: 'bg-[#f1f1ef] text-[#6b6b70] dark:bg-[#26262a] dark:text-[#a8a8b0]',
};

export function FileIcon({ name, mime, className }: { name: string; mime: string; className?: string }) {
  const kind = fileKind(name, mime);
  const Icon = { image: ImageIcon, video: FileVideo, audio: FileAudio, pdf: FileText, archive: Archive, doc: FileText, file: File }[kind];
  return (
    <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-xl', TONES[kind], className)}>
      <Icon className="size-[18px]" strokeWidth={1.8} />
    </span>
  );
}
