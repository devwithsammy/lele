'use client';

import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconButton, cx } from './ui';

export function LeleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cx('size-7', className)} aria-hidden>
      <rect width="64" height="64" rx="16" fill="var(--color-accent)" />
      <path d="M20 38c0-8 5.5-14 12-14s12 6 12 14" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <path d="M26 38c0-4 2.7-7 6-7s6 3 6 7" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity=".7" />
      <circle cx="32" cy="40" r="3.5" fill="#fff" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <div className="flex items-center gap-2.5">
      <LeleMark />
      <span className="text-[17px] font-semibold tracking-tight">Lele</span>
    </div>
  );
}

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), []);
  const flip = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('lele.theme', next ? 'dark' : 'light');
    } catch {
      /* ignore */
    }
  };
  return (
    <IconButton label={dark ? 'Use light theme' : 'Use dark theme'} onClick={flip}>
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </IconButton>
  );
}
