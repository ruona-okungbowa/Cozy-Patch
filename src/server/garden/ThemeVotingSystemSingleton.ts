/**
 * Singleton wrapper for ThemeVotingSystem
 * Ensures a single instance per post ID
 */

import { ThemeVotingSystem } from './ThemeVotingSystem';

const instances = new Map<string, ThemeVotingSystem>();

export function getThemeVotingSystem(
  redis: any,
  postId: string
): ThemeVotingSystem {
  const key = postId;
  if (!instances.has(key)) {
    instances.set(key, new ThemeVotingSystem(redis, postId));
  }
  return instances.get(key)!;
}

export function clearThemeVotingSystemInstances(): void {
  instances.clear();
}
