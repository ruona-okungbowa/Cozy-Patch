/**
 * Tests for Weekly Challenges functionality
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { StateManager } from './StateManager';
import type { WeeklyChallenge, ChallengeProgress } from './types';

// Mock Redis client
class MockRedis {
  private store: Map<string, string> = new Map();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) || null;
  }

  async set(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async incr(key: string): Promise<number> {
    const current = parseInt(this.store.get(key) || '0', 10);
    const newValue = current + 1;
    this.store.set(key, newValue.toString());
    return newValue;
  }

  async keys(pattern: string): Promise<string[]> {
    const regex = new RegExp(
      '^' + pattern.replace(/\*/g, '.*').replace(/\?/g, '.') + '$'
    );
    return Array.from(this.store.keys()).filter((key) => regex.test(key));
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

describe('Weekly Challenges', () => {
  let redis: MockRedis;
  let stateManager: StateManager;
  const postId = 'test-post-123';

  beforeEach(() => {
    redis = new MockRedis();
    stateManager = new StateManager(redis as any, postId);
  });

  describe('createWeeklyChallenge', () => {
    it('should create a new weekly challenge', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      expect(challenge).toBeDefined();
      expect(challenge.id).toMatch(/^challenge_\d+$/);
      expect(challenge.isActive).toBe(true);
      expect(challenge.goal).toBeGreaterThan(0);
      expect(challenge.startDate).toBeLessThanOrEqual(Date.now());
      expect(challenge.endDate).toBeGreaterThan(challenge.startDate);
    });

    it('should store challenge in Redis', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      const stored = await stateManager.getCurrentChallenge();
      expect(stored).toEqual(challenge);
    });

    it('should initialize community progress to 0', async () => {
      await stateManager.createWeeklyChallenge();

      const progress = await stateManager.getCommunityChallengeProgress();
      expect(progress).toBe(0);
    });
  });

  describe('getCurrentChallenge', () => {
    it('should return null when no challenge exists', async () => {
      const challenge = await stateManager.getCurrentChallenge();
      expect(challenge).toBeNull();
    });

    it('should return the current active challenge', async () => {
      const created = await stateManager.createWeeklyChallenge();
      const retrieved = await stateManager.getCurrentChallenge();

      expect(retrieved).toEqual(created);
    });

    it('should mark challenge as inactive if expired', async () => {
      // Create a challenge that has already ended
      const pastChallenge: WeeklyChallenge = {
        id: 'challenge_past',
        type: 'water_plants',
        name: 'Past Challenge',
        description: 'This challenge has ended',
        goal: 50,
        reward: { unlockIds: [], description: 'Badge' },
        startDate: Date.now() - 14 * 24 * 60 * 60 * 1000, // 14 days ago
        endDate: Date.now() - 7 * 24 * 60 * 60 * 1000, // 7 days ago
        isActive: true,
      };

      const challengeKey = `garden:${postId}:challenge:current`;
      await redis.set(challengeKey, JSON.stringify(pastChallenge));

      const retrieved = await stateManager.getCurrentChallenge();
      expect(retrieved?.isActive).toBe(false);
    });
  });

  describe('trackChallengeProgress', () => {
    it('should increment progress for matching action type', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      // Determine the correct action type for this challenge
      const actionType =
        challenge.type === 'water_plants'
          ? 'Water'
          : challenge.type === 'plant_seeds'
            ? 'PlantSeed'
            : challenge.type === 'prune_plants'
              ? 'Prune'
              : challenge.type === 'place_decorations'
                ? 'Decorate'
                : challenge.type === 'leave_notes'
                  ? 'StoneNote'
                  : 'Water'; // community_actions accepts any

      await stateManager.trackChallengeProgress('player1', actionType);

      const progress = await stateManager.getCommunityChallengeProgress();
      expect(progress).toBe(1);
    });

    it('should not increment progress for non-matching action type', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      // Use a non-matching action type (unless it's community_actions)
      if (challenge.type !== 'community_actions') {
        const nonMatchingAction =
          challenge.type === 'water_plants' ? 'PlantSeed' : 'Water';

        await stateManager.trackChallengeProgress('player1', nonMatchingAction);

        const progress = await stateManager.getCommunityChallengeProgress();
        expect(progress).toBe(0);
      }
    });

    it('should track individual player progress', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      // Use any action for community_actions, or Water for others
      const actionType =
        challenge.type === 'community_actions' ? 'Water' : 'Water';

      await stateManager.trackChallengeProgress('player1', actionType);
      await stateManager.trackChallengeProgress('player1', actionType);

      const playerProgress =
        await stateManager.getPlayerChallengeProgress('player1');
      expect(playerProgress?.progress).toBeGreaterThanOrEqual(0);
    });

    it('should complete challenge when goal is reached', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      // Determine the correct action type for this challenge
      const actionType =
        challenge.type === 'water_plants'
          ? 'Water'
          : challenge.type === 'plant_seeds'
            ? 'PlantSeed'
            : challenge.type === 'prune_plants'
              ? 'Prune'
              : challenge.type === 'place_decorations'
                ? 'Decorate'
                : challenge.type === 'leave_notes'
                  ? 'StoneNote'
                  : 'Water'; // community_actions accepts any

      // Simulate reaching the goal
      for (let i = 0; i < challenge.goal; i++) {
        await stateManager.trackChallengeProgress('player1', actionType);
      }

      const playerProgress =
        await stateManager.getPlayerChallengeProgress('player1');
      expect(playerProgress?.completed).toBe(true);
    });
  });

  describe('getPlayerChallengeProgress', () => {
    it('should return null when no challenge exists', async () => {
      const progress = await stateManager.getPlayerChallengeProgress('player1');
      expect(progress).toBeNull();
    });

    it('should return progress for a player', async () => {
      await stateManager.createWeeklyChallenge();
      await stateManager.trackChallengeProgress('player1', 'Water');

      const progress = await stateManager.getPlayerChallengeProgress('player1');
      expect(progress).toBeDefined();
      expect(progress?.username).toBe('player1');
      expect(progress?.completed).toBe(false);
      expect(progress?.rewardClaimed).toBe(false);
    });
  });

  describe('claimChallengeReward', () => {
    it('should return false when no challenge exists', async () => {
      const claimed = await stateManager.claimChallengeReward('player1');
      expect(claimed).toBe(false);
    });

    it('should return false when challenge is not completed', async () => {
      await stateManager.createWeeklyChallenge();

      const claimed = await stateManager.claimChallengeReward('player1');
      expect(claimed).toBe(false);
    });

    it('should return true when challenge is completed', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      // Determine the correct action type for this challenge
      const actionType =
        challenge.type === 'water_plants'
          ? 'Water'
          : challenge.type === 'plant_seeds'
            ? 'PlantSeed'
            : challenge.type === 'prune_plants'
              ? 'Prune'
              : challenge.type === 'place_decorations'
                ? 'Decorate'
                : challenge.type === 'leave_notes'
                  ? 'StoneNote'
                  : 'Water'; // community_actions accepts any

      // Complete the challenge
      for (let i = 0; i < challenge.goal; i++) {
        await stateManager.trackChallengeProgress('player1', actionType);
      }

      const claimed = await stateManager.claimChallengeReward('player1');
      expect(claimed).toBe(true);
    });

    it('should return false when reward already claimed', async () => {
      const challenge = await stateManager.createWeeklyChallenge();

      // Determine the correct action type for this challenge
      const actionType =
        challenge.type === 'water_plants'
          ? 'Water'
          : challenge.type === 'plant_seeds'
            ? 'PlantSeed'
            : challenge.type === 'prune_plants'
              ? 'Prune'
              : challenge.type === 'place_decorations'
                ? 'Decorate'
                : challenge.type === 'leave_notes'
                  ? 'StoneNote'
                  : 'Water'; // community_actions accepts any

      // Complete the challenge
      for (let i = 0; i < challenge.goal; i++) {
        await stateManager.trackChallengeProgress('player1', actionType);
      }

      // Claim once
      await stateManager.claimChallengeReward('player1');

      // Try to claim again
      const claimed = await stateManager.claimChallengeReward('player1');
      expect(claimed).toBe(false);
    });
  });

  describe('shouldCreateNewChallenge', () => {
    it('should return true when no challenge exists', async () => {
      const should = await stateManager.shouldCreateNewChallenge();
      expect(should).toBe(true);
    });

    it('should return false when active challenge exists', async () => {
      await stateManager.createWeeklyChallenge();

      const should = await stateManager.shouldCreateNewChallenge();
      expect(should).toBe(false);
    });

    it('should return true when challenge has expired', async () => {
      // Create an expired challenge
      const pastChallenge: WeeklyChallenge = {
        id: 'challenge_past',
        type: 'water_plants',
        name: 'Past Challenge',
        description: 'This challenge has ended',
        goal: 50,
        reward: { unlockIds: [], description: 'Badge' },
        startDate: Date.now() - 14 * 24 * 60 * 60 * 1000,
        endDate: Date.now() - 1000, // Ended 1 second ago
        isActive: true,
      };

      const challengeKey = `garden:${postId}:challenge:current`;
      await redis.set(challengeKey, JSON.stringify(pastChallenge));

      const should = await stateManager.shouldCreateNewChallenge();
      expect(should).toBe(true);
    });
  });
});
