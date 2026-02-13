/**
 * Tests for ThemeVotingSystem
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ThemeVotingSystem, THEME_OPTIONS } from './ThemeVotingSystem';

// Mock Redis client
class MockRedis {
  private store: Map<string, string> = new Map();
  private hashes: Map<string, Map<string, string>> = new Map();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) || null;
  }

  async set(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async hset(key: string, field: string, value: string): Promise<void> {
    if (!this.hashes.has(key)) {
      this.hashes.set(key, new Map());
    }
    this.hashes.get(key)!.set(field, value);
  }

  async hget(key: string, field: string): Promise<string | null> {
    return this.hashes.get(key)?.get(field) || null;
  }

  async hincrby(key: string, field: string, increment: number): Promise<void> {
    if (!this.hashes.has(key)) {
      this.hashes.set(key, new Map());
    }
    const hash = this.hashes.get(key)!;
    const current = parseInt(hash.get(field) || '0', 10);
    hash.set(field, String(current + increment));
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    const hash = this.hashes.get(key);
    if (!hash) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [field, value] of hash.entries()) {
      result[field] = value;
    }
    return result;
  }

  clear(): void {
    this.store.clear();
    this.hashes.clear();
  }
}

describe('ThemeVotingSystem', () => {
  let redis: MockRedis;
  let system: ThemeVotingSystem;
  const postId = 'test_post_123';

  beforeEach(() => {
    redis = new MockRedis();
    system = new ThemeVotingSystem(redis, postId);
  });

  describe('THEME_OPTIONS', () => {
    it('should have exactly 6 theme options', () => {
      expect(THEME_OPTIONS).toHaveLength(6);
    });

    it('should have all required theme properties', () => {
      for (const theme of THEME_OPTIONS) {
        expect(theme).toHaveProperty('id');
        expect(theme).toHaveProperty('name');
        expect(theme).toHaveProperty('description');
        expect(theme).toHaveProperty('backgroundColor');
        expect(theme).toHaveProperty('ambientEffects');
        expect(Array.isArray(theme.ambientEffects)).toBe(true);
      }
    });
  });

  describe('startVotingPeriod', () => {
    it('should create a voting period with 3 random options', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);

      expect(votingPeriod.month).toBe(month);
      expect(votingPeriod.options).toHaveLength(3);
      expect(votingPeriod.isActive).toBe(true);
    });

    it('should set correct start and end dates', async () => {
      const month = '2026-03'; // March 2026 has 31 days
      const votingPeriod = await system.startVotingPeriod(month);

      // Start date should be March 30, 2026 at 00:00 UTC
      const expectedStart = Date.UTC(2026, 2, 30, 0, 0, 0);
      expect(votingPeriod.startDate).toBe(expectedStart);

      // End date should be March 31, 2026 at 23:59:59 UTC
      const expectedEnd = Date.UTC(2026, 2, 31, 23, 59, 59);
      expect(votingPeriod.endDate).toBe(expectedEnd);
    });

    it('should initialize vote counts to 0 for all options', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);

      for (const option of votingPeriod.options) {
        const count = await system.getVoteCount(month, option.id);
        expect(count).toBe(0);
      }
    });

    it('should persist voting period to Redis', async () => {
      const month = '2026-03';
      await system.startVotingPeriod(month);

      const retrieved = await system.getVotingPeriod(month);
      expect(retrieved).not.toBeNull();
      expect(retrieved?.month).toBe(month);
    });
  });

  describe('vote', () => {
    it('should record a player vote', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const themeId = votingPeriod.options[0]?.id;

      if (!themeId) {
        throw new Error('Theme option not found');
      }

      // Mock current time to be within voting period
      const now = votingPeriod.startDate + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(now);

      await system.vote('user1', themeId, month);

      const count = await system.getVoteCount(month, themeId);
      expect(count).toBe(1);
    });

    it('should allow player to change their vote', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const theme1 = votingPeriod.options[0]?.id;
      const theme2 = votingPeriod.options[1]?.id;

      if (!theme1 || !theme2) {
        throw new Error('Theme options not found');
      }

      const now = votingPeriod.startDate + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(now);

      // First vote
      await system.vote('user1', theme1, month);
      expect(await system.getVoteCount(month, theme1)).toBe(1);
      expect(await system.getVoteCount(month, theme2)).toBe(0);

      // Change vote
      await system.vote('user1', theme2, month);
      expect(await system.getVoteCount(month, theme1)).toBe(0);
      expect(await system.getVoteCount(month, theme2)).toBe(1);
    });

    it('should reject vote for invalid theme option', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);

      const now = votingPeriod.startDate + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(now);

      await expect(
        system.vote('user1', 'invalid_theme_id', month)
      ).rejects.toThrow('Invalid theme option');
    });

    it('should reject vote outside voting period', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const themeId = votingPeriod.options[0]?.id;

      if (!themeId) {
        throw new Error('Theme option not found');
      }

      // Mock time before voting starts
      const beforeStart = votingPeriod.startDate - 1000;
      vi.spyOn(Date, 'now').mockReturnValue(beforeStart);

      await expect(system.vote('user1', themeId, month)).rejects.toThrow(
        'Voting period is not currently open'
      );
    });

    it('should reject vote when voting period is inactive', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const themeId = votingPeriod.options[0]?.id;

      if (!themeId) {
        throw new Error('Theme option not found');
      }

      // Close voting
      await system.closeVoting(month);

      const now = votingPeriod.startDate + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(now);

      await expect(system.vote('user1', themeId, month)).rejects.toThrow(
        'Voting period is not active'
      );
    });
  });

  describe('getVotingPeriod', () => {
    it('should return null for non-existent voting period', async () => {
      const result = await system.getVotingPeriod('2026-03');
      expect(result).toBeNull();
    });

    it('should return voting period after creation', async () => {
      const month = '2026-03';
      await system.startVotingPeriod(month);

      const result = await system.getVotingPeriod(month);
      expect(result).not.toBeNull();
      expect(result?.month).toBe(month);
    });
  });

  describe('getVoteCount', () => {
    it('should return 0 for theme with no votes', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const themeId = votingPeriod.options[0]?.id;

      if (!themeId) {
        throw new Error('Theme option not found');
      }

      const count = await system.getVoteCount(month, themeId);
      expect(count).toBe(0);
    });

    it('should return correct vote count', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const themeId = votingPeriod.options[0]?.id;

      if (!themeId) {
        throw new Error('Theme option not found');
      }

      const now = votingPeriod.startDate + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(now);

      await system.vote('user1', themeId, month);
      await system.vote('user2', themeId, month);
      await system.vote('user3', themeId, month);

      const count = await system.getVoteCount(month, themeId);
      expect(count).toBe(3);
    });
  });

  describe('closeVoting', () => {
    it('should mark voting period as inactive', async () => {
      const month = '2026-03';
      await system.startVotingPeriod(month);

      await system.closeVoting(month);

      const votingPeriod = await system.getVotingPeriod(month);
      expect(votingPeriod?.isActive).toBe(false);
    });

    it('should return theme with most votes', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const theme1 = votingPeriod.options[0]?.id;
      const theme2 = votingPeriod.options[1]?.id;

      if (!theme1 || !theme2) {
        throw new Error('Theme options not found');
      }

      const now = votingPeriod.startDate + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(now);

      // Cast votes
      await system.vote('user1', theme1, month);
      await system.vote('user2', theme1, month);
      await system.vote('user3', theme2, month);

      const winner = await system.closeVoting(month);
      expect(winner.id).toBe(theme1);
    });

    it('should break ties alphabetically by theme ID', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);
      const theme1 = votingPeriod.options[0]?.id;
      const theme2 = votingPeriod.options[1]?.id;

      if (!theme1 || !theme2) {
        throw new Error('Theme options not found');
      }

      const now = votingPeriod.startDate + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(now);

      // Cast equal votes
      await system.vote('user1', theme1, month);
      await system.vote('user2', theme2, month);

      const winner = await system.closeVoting(month);
      const expectedWinner = [theme1, theme2].sort()[0];
      expect(winner.id).toBe(expectedWinner);
    });

    it('should select first option alphabetically when no votes cast', async () => {
      const month = '2026-03';
      const votingPeriod = await system.startVotingPeriod(month);

      const winner = await system.closeVoting(month);

      const sortedOptions = [...votingPeriod.options].sort((a, b) =>
        a.id.localeCompare(b.id)
      );
      const firstOption = sortedOptions[0];
      if (!firstOption) {
        throw new Error('No options found');
      }
      expect(winner.id).toBe(firstOption.id);
    });
  });

  describe('static helper methods', () => {
    it('getMonthString should format date correctly', () => {
      const date = new Date(Date.UTC(2026, 2, 15)); // March 15, 2026
      const monthString = ThemeVotingSystem.getMonthString(date);
      expect(monthString).toBe('2026-03');
    });

    it('getMonthString should handle timestamp', () => {
      const timestamp = Date.UTC(2026, 11, 25); // December 25, 2026
      const monthString = ThemeVotingSystem.getMonthString(timestamp);
      expect(monthString).toBe('2026-12');
    });

    it('shouldStartVoting should return true on second-to-last day', () => {
      // March 30, 2026 (second-to-last day of March)
      const timestamp = Date.UTC(2026, 2, 30, 12, 0, 0);
      expect(ThemeVotingSystem.shouldStartVoting(timestamp)).toBe(true);
    });

    it('shouldStartVoting should return false on other days', () => {
      // March 29, 2026
      const timestamp = Date.UTC(2026, 2, 29, 12, 0, 0);
      expect(ThemeVotingSystem.shouldStartVoting(timestamp)).toBe(false);
    });

    it('shouldApplyTheme should return true on first day of month', () => {
      // April 1, 2026
      const timestamp = Date.UTC(2026, 3, 1, 0, 0, 0);
      expect(ThemeVotingSystem.shouldApplyTheme(timestamp)).toBe(true);
    });

    it('shouldApplyTheme should return false on other days', () => {
      // April 2, 2026
      const timestamp = Date.UTC(2026, 3, 2, 0, 0, 0);
      expect(ThemeVotingSystem.shouldApplyTheme(timestamp)).toBe(false);
    });
  });

  describe('applyTheme', () => {
    it('should convert ThemeOption to SeasonalTheme and persist', async () => {
      const themeOption = THEME_OPTIONS[0];
      if (!themeOption) {
        throw new Error('Theme option not found');
      }
      const mockStateManager = {
        setTheme: vi.fn(),
      };

      await system.applyTheme(themeOption, mockStateManager);

      expect(mockStateManager.setTheme).toHaveBeenCalledWith(
        expect.objectContaining({
          name: themeOption.name,
          backgroundColor: themeOption.backgroundColor,
          ambientEffects: themeOption.ambientEffects,
          startDate: expect.any(Number),
        })
      );
    });
  });

  describe('getDailyActivityTheme', () => {
    it('should return a daily activity theme for current date', () => {
      const theme = ThemeVotingSystem.getDailyActivityTheme();

      expect(theme).toHaveProperty('type');
      expect(theme).toHaveProperty('name');
      expect(theme).toHaveProperty('description');
      expect(theme).toHaveProperty('suggestedAction');
      expect(theme).toHaveProperty('date');
      expect(theme.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('should return a daily activity theme for specific date', () => {
      const date = new Date(Date.UTC(2026, 0, 1)); // January 1, 2026
      const theme = ThemeVotingSystem.getDailyActivityTheme(date);

      expect(theme.date).toBe('2026-01-01');
      expect(theme).toHaveProperty('type');
      expect(theme).toHaveProperty('name');
    });

    it('should rotate through themes based on day of year', () => {
      // Test that consecutive days have different themes (most of the time)
      const date1 = new Date(Date.UTC(2026, 0, 1));
      const date2 = new Date(Date.UTC(2026, 0, 2));
      const date3 = new Date(Date.UTC(2026, 0, 3));

      const theme1 = ThemeVotingSystem.getDailyActivityTheme(date1);
      const theme2 = ThemeVotingSystem.getDailyActivityTheme(date2);
      const theme3 = ThemeVotingSystem.getDailyActivityTheme(date3);

      // At least one should be different (unless we have only 1 theme, which we don't)
      const allSame =
        theme1.type === theme2.type && theme2.type === theme3.type;
      expect(allSame).toBe(false);
    });

    it('should return same theme for same date', () => {
      const date = new Date(Date.UTC(2026, 5, 15)); // June 15, 2026
      const theme1 = ThemeVotingSystem.getDailyActivityTheme(date);
      const theme2 = ThemeVotingSystem.getDailyActivityTheme(date);

      expect(theme1.type).toBe(theme2.type);
      expect(theme1.name).toBe(theme2.name);
      expect(theme1.date).toBe(theme2.date);
    });

    it('should handle timestamp input', () => {
      const timestamp = Date.UTC(2026, 11, 25); // December 25, 2026
      const theme = ThemeVotingSystem.getDailyActivityTheme(timestamp);

      expect(theme.date).toBe('2026-12-25');
    });

    it('should have valid action types', () => {
      const validActions = [
        'Water',
        'PlantSeed',
        'Prune',
        'Decorate',
        'StoneNote',
        null,
      ];

      // Test several dates to cover different themes
      for (let i = 0; i < 10; i++) {
        const date = new Date(Date.UTC(2026, 0, i + 1));
        const theme = ThemeVotingSystem.getDailyActivityTheme(date);
        expect(validActions).toContain(theme.suggestedAction);
      }
    });

    it('should cycle through all theme types over time', () => {
      const seenTypes = new Set<string>();

      // Check 30 days to ensure we see variety
      for (let i = 0; i < 30; i++) {
        const date = new Date(Date.UTC(2026, 0, i + 1));
        const theme = ThemeVotingSystem.getDailyActivityTheme(date);
        seenTypes.add(theme.type);
      }

      // Should see at least 4 different theme types in 30 days
      expect(seenTypes.size).toBeGreaterThanOrEqual(4);
    });
  });

  describe('getDailyActivityThemeType', () => {
    it('should return just the theme type', () => {
      const themeType = ThemeVotingSystem.getDailyActivityThemeType();

      const validTypes = [
        'WateringDay',
        'PlantingDay',
        'PruningDay',
        'DecorationDay',
        'MessageDay',
        'FreeDay',
      ];
      expect(validTypes).toContain(themeType);
    });

    it('should match the type from getDailyActivityTheme', () => {
      const date = new Date(Date.UTC(2026, 3, 15));
      const theme = ThemeVotingSystem.getDailyActivityTheme(date);
      const themeType = ThemeVotingSystem.getDailyActivityThemeType(date);

      expect(themeType).toBe(theme.type);
    });
  });
});
