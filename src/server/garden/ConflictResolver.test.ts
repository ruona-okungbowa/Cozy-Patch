/**
 * Tests for ConflictResolver
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ConflictResolver } from './ConflictResolver';
import type { ActionRequest } from './types';

// Mock Redis client
class MockRedis {
  private store: Map<string, string> = new Map();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) || null;
  }

  async set(
    key: string,
    value: string,
    options?: { nx?: boolean; ex?: number }
  ): Promise<string | null> {
    // Handle NX (only set if not exists) option
    if (options?.nx && this.store.has(key)) {
      return null;
    }

    this.store.set(key, value);
    return 'OK';
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

describe('ConflictResolver', () => {
  let conflictResolver: ConflictResolver;
  let mockRedis: MockRedis;

  beforeEach(() => {
    mockRedis = new MockRedis();
    conflictResolver = new ConflictResolver(mockRedis, 'test-post-id');
  });

  describe('acquirePlotLock', () => {
    it('should acquire lock for unlocked plot', async () => {
      const acquired = await conflictResolver.acquirePlotLock(5, 10);
      expect(acquired).toBe(true);
    });

    it('should fail to acquire lock for already locked plot', async () => {
      // First acquisition should succeed
      const firstAcquire = await conflictResolver.acquirePlotLock(5, 10);
      expect(firstAcquire).toBe(true);

      // Second acquisition should fail
      const secondAcquire = await conflictResolver.acquirePlotLock(5, 10);
      expect(secondAcquire).toBe(false);
    });

    it('should allow acquiring locks for different plots', async () => {
      const lock1 = await conflictResolver.acquirePlotLock(0, 0);
      const lock2 = await conflictResolver.acquirePlotLock(1, 1);
      const lock3 = await conflictResolver.acquirePlotLock(5, 10);

      expect(lock1).toBe(true);
      expect(lock2).toBe(true);
      expect(lock3).toBe(true);
    });
  });

  describe('releasePlotLock', () => {
    it('should release lock and allow reacquisition', async () => {
      // Acquire lock
      const acquired = await conflictResolver.acquirePlotLock(5, 10);
      expect(acquired).toBe(true);

      // Release lock
      await conflictResolver.releasePlotLock(5, 10);

      // Should be able to acquire again
      const reacquired = await conflictResolver.acquirePlotLock(5, 10);
      expect(reacquired).toBe(true);
    });

    it('should not throw error when releasing unlocked plot', async () => {
      await expect(
        conflictResolver.releasePlotLock(5, 10)
      ).resolves.not.toThrow();
    });
  });

  describe('resolveConflict', () => {
    it('should return single action when no conflict', () => {
      const action: ActionRequest = {
        username: 'user1',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const resolution = conflictResolver.resolveConflict([action]);

      expect(resolution.winningAction).toBe(action);
      expect(resolution.rejectedActions).toHaveLength(0);
      expect(resolution.reason).toContain('No conflict');
    });

    it('should resolve conflict by timestamp (earlier wins)', () => {
      const action1: ActionRequest = {
        username: 'user1',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 2000,
      };

      const action2: ActionRequest = {
        username: 'user2',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        timestamp: 1000, // Earlier timestamp
      };

      const action3: ActionRequest = {
        username: 'user3',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 3000,
      };

      const resolution = conflictResolver.resolveConflict([
        action1,
        action2,
        action3,
      ]);

      expect(resolution.winningAction).toBe(action2);
      expect(resolution.rejectedActions).toHaveLength(2);
      expect(resolution.rejectedActions).toContain(action1);
      expect(resolution.rejectedActions).toContain(action3);
    });

    it('should resolve conflict by username when timestamps are identical', () => {
      const action1: ActionRequest = {
        username: 'charlie',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const action2: ActionRequest = {
        username: 'alice', // Alphabetically first
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const action3: ActionRequest = {
        username: 'bob',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const resolution = conflictResolver.resolveConflict([
        action1,
        action2,
        action3,
      ]);

      expect(resolution.winningAction).toBe(action2);
      expect(resolution.winningAction.username).toBe('alice');
      expect(resolution.rejectedActions).toHaveLength(2);
    });

    it('should handle mixed timestamps and usernames correctly', () => {
      const action1: ActionRequest = {
        username: 'user_z',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const action2: ActionRequest = {
        username: 'user_a',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const action3: ActionRequest = {
        username: 'user_early',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 500, // Earliest timestamp
      };

      const action4: ActionRequest = {
        username: 'user_late',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: 2000,
      };

      const resolution = conflictResolver.resolveConflict([
        action1,
        action2,
        action3,
        action4,
      ]);

      // action3 should win (earliest timestamp)
      expect(resolution.winningAction).toBe(action3);
      expect(resolution.rejectedActions).toHaveLength(3);
    });

    it('should throw error for empty actions array', () => {
      expect(() => conflictResolver.resolveConflict([])).toThrow(
        'Cannot resolve conflict with empty actions array'
      );
    });

    it('should preserve action order in rejected actions', () => {
      const action1: ActionRequest = {
        username: 'user1',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const action2: ActionRequest = {
        username: 'user2',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        timestamp: 2000,
      };

      const action3: ActionRequest = {
        username: 'user3',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 3000,
      };

      const resolution = conflictResolver.resolveConflict([
        action1,
        action2,
        action3,
      ]);

      expect(resolution.winningAction).toBe(action1);
      expect(resolution.rejectedActions[0]).toBe(action2);
      expect(resolution.rejectedActions[1]).toBe(action3);
    });

    it('should handle case-sensitive username sorting', () => {
      const action1: ActionRequest = {
        username: 'User_B',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const action2: ActionRequest = {
        username: 'user_a',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        timestamp: 1000,
      };

      const resolution = conflictResolver.resolveConflict([action1, action2]);

      // localeCompare sorts 'User_B' before 'user_a' (uppercase comes first in default locale)
      // But the actual behavior depends on locale - we just verify consistent sorting
      expect(resolution.winningAction).toBeDefined();
      expect(resolution.rejectedActions).toHaveLength(1);

      // Verify the sorting is consistent
      const sorted = [action1, action2].sort((a, b) =>
        a.username.localeCompare(b.username)
      );
      expect(resolution.winningAction).toBe(sorted[0]);
    });
  });

  describe('integration with locks', () => {
    it('should prevent concurrent actions on same plot', async () => {
      // Simulate two players trying to act on the same plot
      const lock1 = await conflictResolver.acquirePlotLock(5, 10);
      expect(lock1).toBe(true);

      // Second player should fail to acquire lock
      const lock2 = await conflictResolver.acquirePlotLock(5, 10);
      expect(lock2).toBe(false);

      // After first player releases, second can acquire
      await conflictResolver.releasePlotLock(5, 10);
      const lock3 = await conflictResolver.acquirePlotLock(5, 10);
      expect(lock3).toBe(true);
    });
  });
});
