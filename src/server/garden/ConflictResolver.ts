/**
 * ConflictResolver - Handles concurrent action conflicts using distributed locks
 *
 * Responsibilities:
 * - Acquire and release plot locks using Redis
 * - Resolve conflicts when multiple players act on the same plot
 * - Ensure atomic updates to garden plots
 */

import type { ActionRequest } from './types';

export interface ConflictResolution {
  winningAction: ActionRequest;
  rejectedActions: ActionRequest[];
  reason: string;
}

export class ConflictResolver {
  private redis: any; // Redis client from Devvit context
  private postId: string;
  private readonly LOCK_TTL = 5; // 5 seconds TTL to prevent deadlocks

  constructor(redis: any, postId: string) {
    this.redis = redis;
    this.postId = postId;
  }

  /**
   * Acquire a distributed lock for a specific plot
   * Uses Redis SET with NX (only set if not exists) and EX (expiration)
   *
   * @param x - X coordinate of the plot
   * @param y - Y coordinate of the plot
   * @returns true if lock was acquired, false otherwise
   */
  async acquirePlotLock(x: number, y: number): Promise<boolean> {
    const lockKey = `lock:cell:${this.postId}:${x}:${y}`;
    const lockValue = `${Date.now()}`; // Use timestamp as lock value

    // SET key value NX EX seconds
    // NX: Only set if key doesn't exist
    // EX: Set expiration time in seconds
    const result = await this.redis.set(lockKey, lockValue, {
      nx: true,
      ex: this.LOCK_TTL,
    });

    // Redis returns 'OK' if the lock was acquired, null otherwise
    return result === 'OK';
  }

  /**
   * Release a distributed lock for a specific plot
   *
   * @param x - X coordinate of the plot
   * @param y - Y coordinate of the plot
   */
  async releasePlotLock(x: number, y: number): Promise<void> {
    const lockKey = `lock:cell:${this.postId}:${x}:${y}`;
    await this.redis.del(lockKey);
  }

  /**
   * Resolve conflicts between multiple actions on the same plot
   *
   * Algorithm:
   * 1. Sort actions by timestamp (ascending)
   * 2. For actions with identical timestamps, sort by username (alphabetically)
   * 3. First action in sorted list wins
   * 4. All other actions are rejected
   *
   * @param actions - Array of conflicting actions
   * @returns ConflictResolution with winning and rejected actions
   */
  resolveConflict(actions: ActionRequest[]): ConflictResolution {
    if (actions.length === 0) {
      throw new Error('Cannot resolve conflict with empty actions array');
    }

    if (actions.length === 1) {
      return {
        winningAction: actions[0],
        rejectedActions: [],
        reason: 'No conflict - single action',
      };
    }

    // Sort actions by timestamp, then by username
    const sortedActions = [...actions].sort((a, b) => {
      // First, compare timestamps
      if (a.timestamp !== b.timestamp) {
        return a.timestamp - b.timestamp;
      }

      // If timestamps are identical, compare usernames alphabetically
      return a.username.localeCompare(b.username);
    });

    const winningAction = sortedActions[0];
    const rejectedActions = sortedActions.slice(1);

    return {
      winningAction,
      rejectedActions,
      reason: `Conflict resolved: ${rejectedActions.length} action(s) rejected due to concurrent modification`,
    };
  }
}
