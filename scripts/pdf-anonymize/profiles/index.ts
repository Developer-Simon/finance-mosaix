import type { Line } from '../types.ts';
import { comdirect } from './comdirect.ts';
import type { Profile } from './types.ts';

export type { Profile } from './types.ts';

export const PROFILES: readonly Profile[] = [comdirect];

export function findProfile(lines: Line[]): Profile | undefined {
  return PROFILES.find((profile) => profile.detect(lines));
}
