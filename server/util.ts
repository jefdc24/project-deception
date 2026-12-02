import { randomInt, randomBytes } from 'node:crypto';

export const TIME_SCALE = Math.max(0.001, Number(process.env.TIME_SCALE || 1));
/** Scale a duration in ms (used by automated tests to fast-forward games). */
export const dur = (ms: number) => Math.max(5, Math.round(ms * TIME_SCALE));

export const rint = (maxExclusive: number) => (maxExclusive <= 1 ? 0 : randomInt(maxExclusive));
export const pick = <T>(arr: readonly T[]): T => arr[rint(arr.length)];
export function shuffle<T>(arr: readonly T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rint(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export const token = () => randomBytes(24).toString('hex');
/** 4-digit rejoin PIN (crypto RNG); brute force is capped by a per-seat lockout. */
export const pin = () => String(randomInt(10000)).padStart(4, '0');
export const uid = () => randomBytes(6).toString('hex');

export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export function roomCode(): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += ROOM_ALPHABET[rint(ROOM_ALPHABET.length)];
  return s;
}

/** Plurality winner; returns null on a tie or no entries. */
export function plurality<T extends string | number>(values: T[]): T | null {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  let best: T | null = null;
  let bestN = 0;
  let tie = false;
  for (const [v, n] of counts) {
    if (n > bestN) {
      best = v;
      bestN = n;
      tie = false;
    } else if (n === bestN) tie = true;
  }
  return tie ? null : best;
}

/** Visually confusable characters folded to a Latin skeleton (Cyrillic/Greek lookalikes, digit/letter swaps). */
const CONFUSABLE: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ԛ: 'q', ԝ: 'w', һ: 'h',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y', ω: 'w',
  '0': 'o', '1': 'l', '3': 'e', '5': 's', '8': 'b', i: 'l', '|': 'l',
};
/**
 * Identity key for a codename: two names with the same key LOOK the same on screen.
 * Used to stop impersonation ("Аlpha" with a Cyrillic А, "AIpha" with a capital i, "Alpha." …).
 */
export function nameKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // strip accents
    .toLowerCase()
    .replace(/rn/g, 'm')
    .split('')
    .map((ch) => CONFUSABLE[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9]/g, '');
}

export function cleanName(raw: unknown): string {
  const s = String(raw ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} _.\-']/gu, '') // also drops zero-width & control characters
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14);
  return s;
}
