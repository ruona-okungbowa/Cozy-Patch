import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UnlockSystem } from './UnlockSystem';
import type { StateManager } from './StateManager';
import type { PlayerStats } from './types';

describe('UnlockSystem', () => {
  let unlockSystem: UnlockSystem;
  let mockStateManager: StateManager;

  beforeEach(() => {
    // Create mock StateManager
    mockStateManager = {
      getPlayerStats: vi.fn(),
      getPlayerUnlocks: vi.fn(),
      addPlayerUnlock: vi.fn(),
    } as unknown as StateManager;

    unlockSystem = new UnlockSystem(mockStateManager);
  });

  describe('checkUnlocks', () => {
    it('should unlock default items (threshold 0) for new player', async () => {
      const stats: PlayerStats = {
        daysPlayed: 0,
        totalActions: 0,
        plantsWatered: 0,
        seedsPlanted: 0,
        plantsPruned: 0,
        decorationsPlaced: 0,
        notesLeft: 0,
      };

      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(new Set());

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      // Should unlock default items: sunflower, rose, daisy, bench
      expect(newUnlocks).toHaveLength(4);
      expect(newUnlocks).toContain('sunflower');
      expect(newUnlocks).toContain('rose');
      expect(newUnlocks).toContain('daisy');
      expect(newUnlocks).toContain('bench');

      // Should have called addPlayerUnlock for each default item
      expect(mockStateManager.addPlayerUnlock).toHaveBeenCalledTimes(4);
    });

    it('should unlock tulip when seedsPlanted reaches 10', async () => {
      const stats: PlayerStats = {
        daysPlayed: 5,
        totalActions: 15,
        plantsWatered: 5,
        seedsPlanted: 10,
        plantsPruned: 0,
        decorationsPlaced: 0,
        notesLeft: 0,
      };

      // Player already has default unlocks
      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy', 'bench'])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      expect(newUnlocks).toHaveLength(1);
      expect(newUnlocks).toContain('tulip');
      expect(mockStateManager.addPlayerUnlock).toHaveBeenCalledWith(
        'testuser',
        'tulip'
      );
    });

    it('should unlock lavender when plantsWatered reaches 20', async () => {
      const stats: PlayerStats = {
        daysPlayed: 10,
        totalActions: 30,
        plantsWatered: 20,
        seedsPlanted: 10,
        plantsPruned: 0,
        decorationsPlaced: 0,
        notesLeft: 0,
      };

      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy', 'bench', 'tulip'])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      // Should unlock both lavender (plantsWatered >= 20) and wildflower (daysPlayed >= 7)
      expect(newUnlocks).toHaveLength(2);
      expect(newUnlocks).toContain('lavender');
      expect(newUnlocks).toContain('wildflower');
    });

    it('should unlock wildflower when daysPlayed reaches 7', async () => {
      const stats: PlayerStats = {
        daysPlayed: 7,
        totalActions: 21,
        plantsWatered: 7,
        seedsPlanted: 7,
        plantsPruned: 7,
        decorationsPlaced: 0,
        notesLeft: 0,
      };

      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy', 'bench'])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      expect(newUnlocks).toHaveLength(1);
      expect(newUnlocks).toContain('wildflower');
    });

    it('should unlock birdbath when decorationsPlaced reaches 5', async () => {
      const stats: PlayerStats = {
        daysPlayed: 3,
        totalActions: 10,
        plantsWatered: 0,
        seedsPlanted: 0,
        plantsPruned: 0,
        decorationsPlaced: 5,
        notesLeft: 5,
      };

      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy', 'bench'])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      expect(newUnlocks).toHaveLength(1);
      expect(newUnlocks).toContain('birdbath');
    });

    it('should unlock stone_lantern when daysPlayed reaches 14', async () => {
      const stats: PlayerStats = {
        daysPlayed: 14,
        totalActions: 42,
        plantsWatered: 14,
        seedsPlanted: 14,
        plantsPruned: 14,
        decorationsPlaced: 0,
        notesLeft: 0,
      };

      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy', 'bench', 'wildflower'])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      // Should unlock both tulip (seedsPlanted >= 10) and stone_lantern (daysPlayed >= 14)
      expect(newUnlocks).toHaveLength(2);
      expect(newUnlocks).toContain('tulip');
      expect(newUnlocks).toContain('stone_lantern');
    });

    it('should unlock multiple items at once when thresholds are met', async () => {
      const stats: PlayerStats = {
        daysPlayed: 14,
        totalActions: 50,
        plantsWatered: 20,
        seedsPlanted: 10,
        plantsPruned: 5,
        decorationsPlaced: 5,
        notesLeft: 10,
      };

      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy', 'bench'])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      // Should unlock: tulip, lavender, wildflower, birdbath, stone_lantern
      expect(newUnlocks).toHaveLength(5);
      expect(newUnlocks).toContain('tulip');
      expect(newUnlocks).toContain('lavender');
      expect(newUnlocks).toContain('wildflower');
      expect(newUnlocks).toContain('birdbath');
      expect(newUnlocks).toContain('stone_lantern');
    });

    it('should not unlock already unlocked items', async () => {
      const stats: PlayerStats = {
        daysPlayed: 14,
        totalActions: 50,
        plantsWatered: 20,
        seedsPlanted: 10,
        plantsPruned: 5,
        decorationsPlaced: 5,
        notesLeft: 10,
      };

      // All items already unlocked
      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set([
          'sunflower',
          'rose',
          'daisy',
          'tulip',
          'lavender',
          'wildflower',
          'bench',
          'birdbath',
          'stone_lantern',
        ])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      expect(newUnlocks).toHaveLength(0);
      expect(mockStateManager.addPlayerUnlock).not.toHaveBeenCalled();
    });

    it('should return empty array when no thresholds are met', async () => {
      const stats: PlayerStats = {
        daysPlayed: 1,
        totalActions: 3,
        plantsWatered: 1,
        seedsPlanted: 1,
        plantsPruned: 1,
        decorationsPlaced: 0,
        notesLeft: 0,
      };

      vi.mocked(mockStateManager.getPlayerStats).mockResolvedValue(stats);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy', 'bench'])
      );

      const newUnlocks = await unlockSystem.checkUnlocks('testuser');

      expect(newUnlocks).toHaveLength(0);
    });
  });

  describe('getUnlockedItems', () => {
    it('should return player unlocks from state manager', async () => {
      const expectedUnlocks = new Set(['sunflower', 'rose', 'daisy', 'bench']);
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        expectedUnlocks
      );

      const unlocks = await unlockSystem.getUnlockedItems('testuser');

      expect(unlocks).toEqual(expectedUnlocks);
      expect(mockStateManager.getPlayerUnlocks).toHaveBeenCalledWith(
        'testuser'
      );
    });
  });

  describe('isUnlocked', () => {
    it('should return true for unlocked item', async () => {
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy'])
      );

      const result = await unlockSystem.isUnlocked('testuser', 'sunflower');

      expect(result).toBe(true);
    });

    it('should return false for locked item', async () => {
      vi.mocked(mockStateManager.getPlayerUnlocks).mockResolvedValue(
        new Set(['sunflower', 'rose', 'daisy'])
      );

      const result = await unlockSystem.isUnlocked('testuser', 'tulip');

      expect(result).toBe(false);
    });
  });

  describe('getUnlockDefinitions', () => {
    it('should return all unlock definitions', () => {
      const definitions = UnlockSystem.getUnlockDefinitions();

      expect(definitions).toHaveLength(9);
      expect(definitions.map((d) => d.id)).toContain('sunflower');
      expect(definitions.map((d) => d.id)).toContain('rose');
      expect(definitions.map((d) => d.id)).toContain('daisy');
      expect(definitions.map((d) => d.id)).toContain('tulip');
      expect(definitions.map((d) => d.id)).toContain('lavender');
      expect(definitions.map((d) => d.id)).toContain('wildflower');
      expect(definitions.map((d) => d.id)).toContain('bench');
      expect(definitions.map((d) => d.id)).toContain('birdbath');
      expect(definitions.map((d) => d.id)).toContain('stone_lantern');
    });
  });

  describe('getUnlockById', () => {
    it('should return unlock definition for valid ID', () => {
      const unlock = UnlockSystem.getUnlockById('tulip');

      expect(unlock).toBeDefined();
      expect(unlock?.id).toBe('tulip');
      expect(unlock?.type).toBe('plant');
      expect(unlock?.name).toBe('Tulip');
      expect(unlock?.requirement.stat).toBe('seedsPlanted');
      expect(unlock?.requirement.threshold).toBe(10);
    });

    it('should return undefined for invalid ID', () => {
      const unlock = UnlockSystem.getUnlockById('invalid_id');

      expect(unlock).toBeUndefined();
    });
  });
});
