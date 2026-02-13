/**
 * Unit tests for StateManager
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { StateManager } from './StateManager';
import type {
  GardenState,
  Cell,
  PlayerActionState,
  SeasonalTheme,
  StateDelta,
  WSUpdate,
} from './types';

// Mock Redis client
class MockRedis {
  private store: Map<string, string> = new Map();
  private sets: Map<string, Set<string>> = new Map();
  private counters: Map<string, number> = new Map();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) || null;
  }

  async set(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async keys(pattern: string): Promise<string[]> {
    // Simple pattern matching for testing (supports * wildcard)
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
    return Array.from(this.store.keys()).filter((key) => regex.test(key));
  }

  async sMembers(key: string): Promise<string[]> {
    const set = this.sets.get(key);
    return set ? Array.from(set) : [];
  }

  async sAdd(key: string, value: string): Promise<void> {
    if (!this.sets.has(key)) {
      this.sets.set(key, new Set());
    }
    this.sets.get(key)!.add(value);
  }

  async incr(key: string): Promise<number> {
    const current = this.counters.get(key) || 0;
    const next = current + 1;
    this.counters.set(key, next);
    return next;
  }

  async publish(channel: string, message: string): Promise<void> {
    // Mock publish - just log for testing
    console.log(`Published to ${channel}:`, message);
  }

  clear(): void {
    this.store.clear();
    this.sets.clear();
    this.counters.clear();
  }
}

describe('StateManager', () => {
  let redis: MockRedis;
  let stateManager: StateManager;
  const postId = 'test-post-123';

  beforeEach(() => {
    redis = new MockRedis();
    stateManager = new StateManager(redis, postId);
  });

  describe('getGardenState and saveGardenState', () => {
    it('should return null when no state exists', async () => {
      const state = await stateManager.getGardenState();
      expect(state).toBeNull();
    });

    it('should save and retrieve garden state', async () => {
      const mockState: GardenState = {
        grid: {
          cells: [],
          zones: [],
          lastModified: Date.now(),
        },
        theme: {
          name: 'Spring Meadow',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: ['butterflies'],
        },
        lastUpdate: Date.now(),
        version: 1,
      };

      await stateManager.saveGardenState(mockState);
      const retrieved = await stateManager.getGardenState();

      expect(retrieved).toEqual(mockState);
    });
  });

  describe('updateCell', () => {
    it('should update a cell and increment version', async () => {
      // Setup initial state with a 10x10 grid
      const cells: Cell[][] = [];
      for (let y = 0; y < 10; y++) {
        cells[y] = [];
        for (let x = 0; x < 10; x++) {
          cells[y]![x] = {
            x,
            y,
            zoneId: 'fb1',
            content: null,
          };
        }
      }

      const initialState: GardenState = {
        grid: {
          cells,
          zones: [],
          lastModified: Date.now(),
        },
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      };

      await stateManager.saveGardenState(initialState);

      // Update a cell
      const plant = {
        type: 'Sunflower' as const,
        stage: 'Seed' as const,
        plantedBy: 'testuser',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.updateCell(5, 5, plant);

      // Verify state was updated
      const updatedState = await stateManager.getGardenState();
      expect(updatedState).not.toBeNull();
      expect(updatedState!.grid.cells[5]![5]!.content).toEqual(plant);
      expect(updatedState!.version).toBe(2);

      // Verify individual cell was saved
      const cell = await stateManager.getCell(5, 5);
      expect(cell).not.toBeNull();
      expect(cell!.content).toEqual(plant);
    });

    it('should throw error when state not initialized', async () => {
      await expect(stateManager.updateCell(0, 0, null)).rejects.toThrow(
        'Garden state not initialized'
      );
    });
  });

  describe('getPlayerStats and incrementStat', () => {
    it('should return default stats for new player', async () => {
      const stats = await stateManager.getPlayerStats('newuser');

      expect(stats).toEqual({
        daysPlayed: 0,
        totalActions: 0,
        plantsWatered: 0,
        seedsPlanted: 0,
        plantsPruned: 0,
        decorationsPlaced: 0,
        notesLeft: 0,
      });
    });

    it('should increment specific stat', async () => {
      const username = 'testuser';

      await stateManager.incrementStat(username, 'plantsWatered');
      await stateManager.incrementStat(username, 'plantsWatered');
      await stateManager.incrementStat(username, 'seedsPlanted');

      const stats = await stateManager.getPlayerStats(username);

      expect(stats.plantsWatered).toBe(2);
      expect(stats.seedsPlanted).toBe(1);
      expect(stats.totalActions).toBe(0); // Not incremented
    });

    it('should persist stats across calls', async () => {
      const username = 'testuser';

      await stateManager.incrementStat(username, 'totalActions');
      const stats1 = await stateManager.getPlayerStats(username);
      expect(stats1.totalActions).toBe(1);

      await stateManager.incrementStat(username, 'totalActions');
      const stats2 = await stateManager.getPlayerStats(username);
      expect(stats2.totalActions).toBe(2);
    });
  });

  describe('trackDailyLogin', () => {
    it('should increment daysPlayed on first login', async () => {
      const username = 'newuser';

      await stateManager.trackDailyLogin(username);
      const stats = await stateManager.getPlayerStats(username);

      expect(stats.daysPlayed).toBe(1);
    });

    it('should not increment daysPlayed on same day', async () => {
      const username = 'testuser';

      // First login
      await stateManager.trackDailyLogin(username);
      const stats1 = await stateManager.getPlayerStats(username);
      expect(stats1.daysPlayed).toBe(1);

      // Second login same day
      await stateManager.trackDailyLogin(username);
      const stats2 = await stateManager.getPlayerStats(username);
      expect(stats2.daysPlayed).toBe(1); // Should not increment
    });

    it('should store last login date in correct format', async () => {
      const username = 'testuser';
      await stateManager.trackDailyLogin(username);

      // Verify the key exists and has correct format (YYYY-MM-DD)
      const key = `player:${postId}:${username}:lastLogin`;
      const lastLogin = await redis.get(key);

      expect(lastLogin).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  describe('getPlayerActionState and updatePlayerActionState', () => {
    it('should return default action state for new player', async () => {
      const state = await stateManager.getPlayerActionState('newuser');

      expect(state.username).toBe('newuser');
      expect(state.actionsRemaining).toBe(3);
      expect(state.totalActions).toBe(0);
      expect(state.lastReset).toBeGreaterThan(0);
    });

    it('should update and retrieve action state', async () => {
      const actionState: PlayerActionState = {
        username: 'testuser',
        actionsRemaining: 1,
        lastReset: Date.now(),
        totalActions: 5,
      };

      await stateManager.updatePlayerActionState(actionState);
      const retrieved = await stateManager.getPlayerActionState('testuser');

      expect(retrieved).toEqual(actionState);
    });
  });

  describe('setTheme and getTheme', () => {
    it('should return null when no theme exists', async () => {
      const theme = await stateManager.getTheme();
      expect(theme).toBeNull();
    });

    it('should save and retrieve theme', async () => {
      const theme: SeasonalTheme = {
        name: 'Summer Garden',
        startDate: Date.now(),
        backgroundColor: '#FFF9C4',
        ambientEffects: ['fireflies', 'bees'],
      };

      await stateManager.setTheme(theme);
      const retrieved = await stateManager.getTheme();

      expect(retrieved).toEqual(theme);
    });
  });

  describe('getPlayerUnlocks and addPlayerUnlock', () => {
    it('should return empty set for new player', async () => {
      const unlocks = await stateManager.getPlayerUnlocks('newuser');
      expect(unlocks.size).toBe(0);
    });

    it('should add and retrieve unlocks', async () => {
      const username = 'testuser';

      await stateManager.addPlayerUnlock(username, 'sunflower');
      await stateManager.addPlayerUnlock(username, 'rose');
      await stateManager.addPlayerUnlock(username, 'bench');

      const unlocks = await stateManager.getPlayerUnlocks(username);

      expect(unlocks.size).toBe(3);
      expect(unlocks.has('sunflower')).toBe(true);
      expect(unlocks.has('rose')).toBe(true);
      expect(unlocks.has('bench')).toBe(true);
    });

    it('should not duplicate unlocks', async () => {
      const username = 'testuser';

      await stateManager.addPlayerUnlock(username, 'sunflower');
      await stateManager.addPlayerUnlock(username, 'sunflower');

      const unlocks = await stateManager.getPlayerUnlocks(username);

      expect(unlocks.size).toBe(1);
    });
  });

  describe('incrementVersion', () => {
    it('should increment version counter', async () => {
      const v1 = await stateManager.incrementVersion();
      expect(v1).toBe(1);

      const v2 = await stateManager.incrementVersion();
      expect(v2).toBe(2);

      const v3 = await stateManager.incrementVersion();
      expect(v3).toBe(3);
    });
  });

  describe('Redis key schema', () => {
    it('should use correct key format for garden state', async () => {
      const mockState: GardenState = {
        grid: { cells: [], zones: [], lastModified: Date.now() },
        theme: {
          name: 'Test',
          startDate: Date.now(),
          backgroundColor: '#FFF',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      };

      await stateManager.saveGardenState(mockState);

      // Verify key format: garden:{postId}:state
      const key = `garden:${postId}:state`;
      const stored = await redis.get(key);
      expect(stored).not.toBeNull();
    });

    it('should use correct key format for player stats', async () => {
      const username = 'testuser';
      await stateManager.incrementStat(username, 'totalActions');

      // Verify key format: player:{postId}:{username}:stats
      const key = `player:${postId}:${username}:stats`;
      const stored = await redis.get(key);
      expect(stored).not.toBeNull();
    });

    it('should use correct key format for player actions', async () => {
      const username = 'testuser';
      const state: PlayerActionState = {
        username,
        actionsRemaining: 2,
        lastReset: Date.now(),
        totalActions: 1,
      };

      await stateManager.updatePlayerActionState(state);

      // Verify key format: player:{postId}:{username}:actions
      const key = `player:${postId}:${username}:actions`;
      const stored = await redis.get(key);
      expect(stored).not.toBeNull();
    });

    it('should use correct key format for theme', async () => {
      const theme: SeasonalTheme = {
        name: 'Test Theme',
        startDate: Date.now(),
        backgroundColor: '#FFF',
        ambientEffects: [],
      };

      await stateManager.setTheme(theme);

      // Verify key format: theme:{postId}:current
      const key = `theme:${postId}:current`;
      const stored = await redis.get(key);
      expect(stored).not.toBeNull();
    });

    it('should use correct key format for unlocks', async () => {
      const username = 'testuser';
      await stateManager.addPlayerUnlock(username, 'sunflower');

      // Verify key format: player:{postId}:{username}:unlocks
      const unlocks = await stateManager.getPlayerUnlocks(username);
      expect(unlocks.has('sunflower')).toBe(true);
    });
  });

  describe('WebSocket connection management', () => {
    it('should register a WebSocket connection', () => {
      const connectionId = 'conn-123';
      const callback = vi.fn();

      stateManager.registerConnection(connectionId, callback);

      const connections = stateManager.getActiveConnections();
      expect(connections.length).toBe(1);
      expect(connections[0]!.id).toBe(connectionId);
      expect(connections[0]!.postId).toBe(postId);
    });

    it('should remove a WebSocket connection', () => {
      const connectionId = 'conn-123';
      const callback = vi.fn();

      stateManager.registerConnection(connectionId, callback);
      expect(stateManager.getActiveConnections().length).toBe(1);

      stateManager.removeConnection(connectionId);
      expect(stateManager.getActiveConnections().length).toBe(0);
    });

    it('should update connection ping time', () => {
      const connectionId = 'conn-123';
      const callback = vi.fn();

      stateManager.registerConnection(connectionId, callback);
      const initialConnection = stateManager.getActiveConnections()[0]!;
      const initialPing = initialConnection.lastPing;

      // Wait a bit and update ping
      setTimeout(() => {
        stateManager.updateConnectionPing(connectionId);
        const updatedConnection = stateManager.getActiveConnections()[0]!;
        expect(updatedConnection.lastPing).toBeGreaterThan(initialPing);
      }, 10);
    });

    it('should clean up stale connections', () => {
      const connectionId1 = 'conn-1';
      const connectionId2 = 'conn-2';
      const callback = vi.fn();

      stateManager.registerConnection(connectionId1, callback);
      stateManager.registerConnection(connectionId2, callback);

      // Manually set one connection as stale (older than 60 seconds)
      const connections = stateManager.getActiveConnections();
      const staleConnection = connections.find((c) => c.id === connectionId1);
      if (staleConnection) {
        staleConnection.lastPing = Date.now() - 70000; // 70 seconds ago
      }

      stateManager.cleanupStaleConnections();

      const remainingConnections = stateManager.getActiveConnections();
      expect(remainingConnections.length).toBe(1);
      expect(remainingConnections[0]!.id).toBe(connectionId2);
    });
  });

  describe('broadcastUpdate', () => {
    it('should broadcast state delta to all connected clients', async () => {
      const callback1 = vi.fn();
      const callback2 = vi.fn();

      stateManager.registerConnection('conn-1', callback1);
      stateManager.registerConnection('conn-2', callback2);

      const delta: StateDelta = {
        cells: [
          {
            x: 5,
            y: 5,
            content: {
              type: 'Sunflower',
              stage: 'Seed',
              plantedBy: 'testuser',
              plantedAt: Date.now(),
              lastWatered: Date.now(),
            },
          },
        ],
        version: 2,
      };

      await stateManager.broadcastUpdate(delta);

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(callback1).toHaveBeenCalled();
      expect(callback2).toHaveBeenCalled();

      const update1 = callback1.mock.calls[0]![0] as WSUpdate;
      expect(update1.type).toBe('state_delta');
      expect(update1.data).toEqual(delta);
      expect(update1.timestamp).toBeGreaterThan(0);
    });

    it('should handle broadcast errors gracefully', async () => {
      const goodCallback = vi.fn();
      const badCallback = vi.fn(() => {
        throw new Error('Connection failed');
      });

      stateManager.registerConnection('conn-good', goodCallback);
      stateManager.registerConnection('conn-bad', badCallback);

      const delta: StateDelta = {
        cells: [],
        version: 1,
      };

      await stateManager.broadcastUpdate(delta);

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Good connection should still receive update
      expect(goodCallback).toHaveBeenCalled();

      // Bad connection should be removed
      const connections = stateManager.getActiveConnections();
      expect(connections.length).toBe(1);
      expect(connections[0]!.id).toBe('conn-good');
    });

    it('should queue and process multiple updates', async () => {
      const callback = vi.fn();
      stateManager.registerConnection('conn-1', callback);

      const delta1: StateDelta = { cells: [], version: 1 };
      const delta2: StateDelta = { cells: [], version: 2 };
      const delta3: StateDelta = { cells: [], version: 3 };

      // Queue multiple updates rapidly
      await stateManager.broadcastUpdate(delta1);
      await stateManager.broadcastUpdate(delta2);
      await stateManager.broadcastUpdate(delta3);

      // Wait for all updates to process
      await new Promise((resolve) => setTimeout(resolve, 500));

      // All updates should be broadcast
      expect(callback).toHaveBeenCalledTimes(3);
    });

    it('should send updates within 1 second', async () => {
      const callback = vi.fn();
      stateManager.registerConnection('conn-1', callback);

      const delta: StateDelta = { cells: [], version: 1 };
      const startTime = Date.now();

      await stateManager.broadcastUpdate(delta);

      // Wait for broadcast
      await new Promise((resolve) => setTimeout(resolve, 200));

      const endTime = Date.now();
      const elapsed = endTime - startTime;

      expect(callback).toHaveBeenCalled();
      expect(elapsed).toBeLessThan(1000); // Within 1 second
    });
  });

  describe('getStateForPolling', () => {
    it('should return current garden state for polling fallback', async () => {
      const mockState: GardenState = {
        grid: {
          cells: [],
          zones: [],
          lastModified: Date.now(),
        },
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      };

      await stateManager.saveGardenState(mockState);

      const polledState = await stateManager.getStateForPolling();
      expect(polledState).toEqual(mockState);
    });

    it('should return null when no state exists', async () => {
      const polledState = await stateManager.getStateForPolling();
      expect(polledState).toBeNull();
    });
  });

  describe('resetDailyActions', () => {
    it('should reset all player action counts to 3', async () => {
      // Create multiple players with different action states
      const player1: PlayerActionState = {
        username: 'player1',
        actionsRemaining: 0,
        lastReset: Date.now() - 86400000, // Yesterday
        totalActions: 10,
      };
      const player2: PlayerActionState = {
        username: 'player2',
        actionsRemaining: 1,
        lastReset: Date.now() - 86400000,
        totalActions: 5,
      };

      await stateManager.updatePlayerActionState(player1);
      await stateManager.updatePlayerActionState(player2);

      // Reset daily actions
      await stateManager.resetDailyActions();

      // Verify all players have 3 actions
      const updatedPlayer1 = await stateManager.getPlayerActionState('player1');
      const updatedPlayer2 = await stateManager.getPlayerActionState('player2');

      expect(updatedPlayer1.actionsRemaining).toBe(3);
      expect(updatedPlayer2.actionsRemaining).toBe(3);
      expect(updatedPlayer1.totalActions).toBe(10); // Should not change
      expect(updatedPlayer2.totalActions).toBe(5); // Should not change
    });

    it('should update lastReset timestamp', async () => {
      const player: PlayerActionState = {
        username: 'testplayer',
        actionsRemaining: 0,
        lastReset: Date.now() - 86400000,
        totalActions: 3,
      };

      await stateManager.updatePlayerActionState(player);

      const beforeReset = Date.now();
      await stateManager.resetDailyActions();
      const afterReset = Date.now();

      const updated = await stateManager.getPlayerActionState('testplayer');
      expect(updated.lastReset).toBeGreaterThanOrEqual(beforeReset);
      expect(updated.lastReset).toBeLessThanOrEqual(afterReset);
    });

    it('should handle empty player list gracefully', async () => {
      // Should not throw when no players exist
      await expect(stateManager.resetDailyActions()).resolves.not.toThrow();
    });
  });

  describe('generateWeeklySummary', () => {
    it('should generate summary with total actions and most active player', async () => {
      // Create players with different action counts
      await stateManager.incrementStat('player1', 'totalActions');
      await stateManager.incrementStat('player1', 'totalActions');
      await stateManager.incrementStat('player1', 'totalActions');
      await stateManager.incrementStat('player2', 'totalActions');
      await stateManager.incrementStat('player2', 'totalActions');

      const summary = await stateManager.generateWeeklySummary();

      expect(summary.totalActions).toBe(5);
      expect(summary.mostActivePlayer).toBe('player1');
      expect(summary.period.start).toBeLessThan(summary.period.end);
      expect(summary.notableChanges).toBeInstanceOf(Array);
    });

    it('should include notable changes in summary', async () => {
      // Setup garden state with some content
      const cells: Cell[][] = [];
      for (let y = 0; y < 10; y++) {
        cells[y] = [];
        for (let x = 0; x < 10; x++) {
          cells[y]![x] = {
            x,
            y,
            zoneId: 'fb1',
            content: null,
          };
        }
      }

      // Add some plants
      cells[0]![0]!.content = {
        type: 'Sunflower',
        stage: 'Mature',
        plantedBy: 'player1',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#FFD700',
      };

      const state: GardenState = {
        grid: { cells, zones: [], lastModified: Date.now() },
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      };

      await stateManager.saveGardenState(state);

      const summary = await stateManager.generateWeeklySummary();

      expect(summary.notableChanges.length).toBeGreaterThan(0);
      expect(summary.notableChanges.some((c) => c.includes('plant'))).toBe(
        true
      );
    });

    it('should store summary in Redis', async () => {
      const summary = await stateManager.generateWeeklySummary();

      // Verify summary was stored
      const retrieved = await stateManager.getLastWeeklySummary();
      expect(retrieved).not.toBeNull();
      expect(retrieved!.totalActions).toBe(summary.totalActions);
    });
  });

  describe('generateMonthlySummary', () => {
    it('should generate summary with top 3 most active players', async () => {
      // Create players with different action counts
      await stateManager.incrementStat('player1', 'totalActions');
      await stateManager.incrementStat('player1', 'totalActions');
      await stateManager.incrementStat('player1', 'totalActions');
      await stateManager.incrementStat('player2', 'totalActions');
      await stateManager.incrementStat('player2', 'totalActions');
      await stateManager.incrementStat('player3', 'totalActions');
      await stateManager.incrementStat('player4', 'totalActions');

      const summary = await stateManager.generateMonthlySummary();

      expect(summary.totalActions).toBe(7);
      expect(summary.mostActivePlayers.length).toBeLessThanOrEqual(3);
      expect(summary.mostActivePlayers[0]).toBe('player1');
      expect(summary.period.start).toBeLessThan(summary.period.end);
    });

    it('should include milestones in summary', async () => {
      // Setup garden state with enough content to trigger milestones
      const cells: Cell[][] = [];
      for (let y = 0; y < 10; y++) {
        cells[y] = [];
        for (let x = 0; x < 10; x++) {
          cells[y]![x] = {
            x,
            y,
            zoneId: 'fb1',
            content: null,
          };
        }
      }

      // Add 50+ plants to trigger milestone
      for (let i = 0; i < 50; i++) {
        const x = i % 10;
        const y = Math.floor(i / 10);
        cells[y]![x]!.content = {
          type: 'Sunflower',
          stage: 'Mature',
          plantedBy: 'player1',
          plantedAt: Date.now(),
          lastWatered: Date.now(),
          color: '#FFD700',
        };
      }

      const state: GardenState = {
        grid: { cells, zones: [], lastModified: Date.now() },
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      };

      await stateManager.saveGardenState(state);

      const summary = await stateManager.generateMonthlySummary();

      expect(summary.milestones.length).toBeGreaterThan(0);
      expect(summary.milestones.some((m) => m.includes('50+'))).toBe(true);
    });

    it('should include current theme in summary', async () => {
      const theme: SeasonalTheme = {
        name: 'Summer Garden',
        startDate: Date.now(),
        backgroundColor: '#FFF9C4',
        ambientEffects: ['fireflies'],
      };

      await stateManager.setTheme(theme);

      const summary = await stateManager.generateMonthlySummary();

      expect(summary.currentTheme).toBe('Summer Garden');
    });

    it('should store summary in Redis', async () => {
      const summary = await stateManager.generateMonthlySummary();

      // Verify summary was stored
      const retrieved = await stateManager.getLastMonthlySummary();
      expect(retrieved).not.toBeNull();
      expect(retrieved!.totalActions).toBe(summary.totalActions);
    });
  });

  describe('getLastWeeklySummary', () => {
    it('should return null when no summary exists', async () => {
      const summary = await stateManager.getLastWeeklySummary();
      expect(summary).toBeNull();
    });

    it('should retrieve stored weekly summary', async () => {
      await stateManager.generateWeeklySummary();
      const summary = await stateManager.getLastWeeklySummary();

      expect(summary).not.toBeNull();
      expect(summary!.totalActions).toBeGreaterThanOrEqual(0);
      expect(summary!.notableChanges).toBeInstanceOf(Array);
    });
  });

  describe('getLastMonthlySummary', () => {
    it('should return null when no summary exists', async () => {
      const summary = await stateManager.getLastMonthlySummary();
      expect(summary).toBeNull();
    });

    it('should retrieve stored monthly summary', async () => {
      await stateManager.generateMonthlySummary();
      const summary = await stateManager.getLastMonthlySummary();

      expect(summary).not.toBeNull();
      expect(summary!.totalActions).toBeGreaterThanOrEqual(0);
      expect(summary!.milestones).toBeInstanceOf(Array);
      expect(summary!.mostActivePlayers).toBeInstanceOf(Array);
    });
  });
});
