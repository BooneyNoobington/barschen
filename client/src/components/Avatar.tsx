import { useState } from 'react';
import { avatarUrl } from '../lib/api.ts';
import { IconRobot } from './Icons.tsx';

const COLORS = ['#ff5d8f', '#ff9f1c', '#2ec4b6', '#7b61ff', '#3a86ff', '#e85d04', '#06d6a0', '#ef476f', '#8338ec', '#118ab2'];

function hash(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h;
}

export function initials(name: string): string {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean);
  const chars = parts.length > 1 ? [parts[0]![0], parts[1]![0]] : [...(parts[0] ?? '?')].slice(0, 2);
  return chars.join('').toUpperCase();
}

export function Avatar({
  userId,
  version,
  name,
  bot = false,
  size = 40,
  className = '',
}: {
  userId: number | null;
  version: number;
  name: string;
  bot?: boolean;
  size?: number;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);
  const url = bot ? null : avatarUrl(userId, version);
  const style = { width: size, height: size, fontSize: size * 0.4 };
  if (url && !broken) {
    return <img className={`avatar ${className}`} src={url} alt="" style={style} onError={() => setBroken(true)} draggable={false} />;
  }
  const color = COLORS[hash(name) % COLORS.length];
  return (
    <span className={`avatar avatar-fallback ${bot ? 'avatar-bot' : ''} ${className}`} style={{ ...style, background: bot ? undefined : color }} aria-hidden="true">
      {bot ? <IconRobot size={size * 0.6} /> : initials(name)}
    </span>
  );
}
