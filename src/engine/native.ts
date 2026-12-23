import type { Style } from './style.ts';

/** Style in die JSON-Form der .NET-Fassung bringen: Mengen als Listen, `parts` heißt dort `sounds`. */
export function toNative(s: Style): object {
  const { parts, ...rest } = s;
  return JSON.parse(JSON.stringify({ ...rest, sounds: parts }, (_k, v) => (v instanceof Set ? [...v] : v)));
}
