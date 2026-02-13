/**
 * Tests for ActionManager
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { ActionManager } from './ActionManager';
import { GardenSystem } from './GardenSystem';
import { StateManager } from './StateManager';
import { ConflictResolver } from './ConflictResolver';
import type { ActionRequest, PlayerActionState } from './types';

// Mock Redis client
class MockRedis {
  private store: Map<string, string> = new Map();
  private sets: Map<string, Set<string>> = new Map();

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

    // Handle EX (expiration) option - in a real implementation this would use setTimeout
    // For testing purposes, we'll just ignore the expiration
    if (options?.ex) {
      // In production, Redis would automatically delete the key after EX seconds
      // For tests, we'll simulate this behavior if needed
    }

    return 'OK';
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async sMembers(key: string): Promise<string[]> {
    return Array.from(this.sets.get(key) || []);
  }

  async sAdd(key: string, value: string): Promise<void> {
    if (!this.sets.has(key)) {
      this.sets.set(key, new Set());
    }
    this.sets.get(key)!.add(value);
  }

  async incr(key: string): Promise<number> {
    const current = parseInt(this.store.get(key) || '0', 10);
    const next = current + 1;
    this.store.set(key, next.toString());
    return next;
  }

  clear(): void {
    this.store.clear();
    this.sets.clear();
  }
}

describe('ActionManager', () => {
  let actionManager: ActionManager;
  let gardenSystem: GardenSystem;
  let stateManager: StateManager;
  let conflictResolver: ConflictResolver;
  let mockRedis: MockRedis;

  beforeEach(() => {
    mockRedis = new MockRedis();
    gardenSystem = new GardenSystem();
    stateManager = new StateManager(mockRedis, 'test-post-id');
    conflictResolver = new ConflictResolver(mockRedis, 'test-post-id');
    actionManager = new ActionManager(
      gardenSystem,
      stateManager,
      conflictResolver
    );
  });

  describe('getPlayerActionState', () => {
    it('should return default state for new player', async () => {
      const state = await actionManager.getPlayerActionState('new_user');

      expect(state.username).toBe('new_user');
      expect(state.actionsRemaining).toBe(3);
      expect(state.totalActions).toBe(0);
      expect(state.lastReset).toBeGreaterThan(0);
    });

    it('should return existing state for known player', async () => {
      // Setup: Create a player with 1 action remaining
      const existingState: PlayerActionState = {
        username: 'existing_user',
        actionsRemaining: 1,
        lastReset: Date.now(),
        totalActions: 5,
      };
      await stateManager.updatePlayerActionState(existingState);

      const state = await actionManager.getPlayerActionState('existing_user');

      expect(state.username).toBe('existing_user');
      expect(state.actionsRemaining).toBe(1);
      expect(state.totalActions).toBe(5);
    });

    it('should reset actions if a new day has started', async () => {
      // Setup: Create a player with 0 actions from yesterday
      const yesterday = Date.now() - 25 * 60 * 60 * 1000; // 25 hours ago
      const existingState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 0,
        lastReset: yesterday,
        totalActions: 3,
      };
      await stateManager.updatePlayerActionState(existingState);

      const state = await actionManager.getPlayerActionState('test_user');

      expect(state.actionsRemaining).toBe(3);
      expect(state.lastReset).toBeGreaterThan(yesterday);
    });

    it('should not reset actions if same day', async () => {
      // Setup: Create a player with 1 action from 1 hour ago
      const oneHourAgo = Date.now() - 60 * 60 * 1000;
      const existingState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 1,
        lastReset: oneHourAgo,
        totalActions: 2,
      };
      await stateManager.updatePlayerActionState(existingState);

      const state = await actionManager.getPlayerActionState('test_user');

      expect(state.actionsRemaining).toBe(1);
      expect(state.totalActions).toBe(2);
    });
  });

  describe('processAction - validation', () => {
    it('should reject action when player has 0 actions remaining', async () => {
      // Setup: Create a player with 0 actions
      const existingState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 0,
        lastReset: Date.now(),
        totalActions: 3,
      };
      await stateManager.updatePlayerActionState(existingState);

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Daily action limit exceeded');
      expect(result.message).toContain('0 actions remaining');
    });

    it('should accept action when player has actions remaining', async () => {
      // Setup: Create a player with 2 actions and a plant to water
      const existingState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 2,
        lastReset: Date.now(),
        totalActions: 1,
      };
      await stateManager.updatePlayerActionState(existingState);

      // Setup: Plant a seed in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Sunflower',
        stage: 'Seed',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
    });

    it('should reject action with invalid coordinates (negative)', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: -1,
        y: 5,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid coordinates');
      expect(result.message).toContain('(-1, 5)');
    });

    it('should reject action with invalid coordinates (too large)', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 15,
        y: 10,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid coordinates');
      expect(result.message).toContain('(15, 10)');
    });

    it('should reject Water action in DecorationArea zone', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 5, // DecorationArea zone
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in DecorationArea');
    });

    it('should accept Water action in FlowerBed zone', async () => {
      // Setup: Plant a seed in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Rose',
        stage: 'Seedling',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0, // FlowerBed zone
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
    });

    it('should accept PlantSeed action in VegetablePatch zone', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0, // VegetablePatch zone
        y: 4,
        data: 'Sunflower',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
    });

    it('should reject Decorate action in FlowerBed zone', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 0, // FlowerBed zone
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in FlowerBed');
    });

    it('should accept Decorate action in DecorationArea zone', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
    });

    it('should accept StoneNote action in MessageGarden zone', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0, // MessageGarden zone
        y: 6,
        data: 'Hello garden!',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
    });

    it('should reject StoneNote action in FlowerBed zone', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0, // FlowerBed zone
        y: 0,
        data: 'Hello garden!',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in FlowerBed');
    });
  });

  describe('resetDailyActions', () => {
    it('should execute without errors', async () => {
      // This is a placeholder test since the full implementation
      // requires scheduler infrastructure
      await expect(actionManager.resetDailyActions()).resolves.not.toThrow();
    });
  });

  describe('action state query', () => {
    it('should return actions remaining between 0 and 3', async () => {
      const state = await actionManager.getPlayerActionState('test_user');

      expect(state.actionsRemaining).toBeGreaterThanOrEqual(0);
      expect(state.actionsRemaining).toBeLessThanOrEqual(3);
    });

    it('should handle multiple players independently', async () => {
      // Setup: Create two players with different action states
      const player1State: PlayerActionState = {
        username: 'player1',
        actionsRemaining: 1,
        lastReset: Date.now(),
        totalActions: 2,
      };
      const player2State: PlayerActionState = {
        username: 'player2',
        actionsRemaining: 3,
        lastReset: Date.now(),
        totalActions: 0,
      };

      await stateManager.updatePlayerActionState(player1State);
      await stateManager.updatePlayerActionState(player2State);

      const state1 = await actionManager.getPlayerActionState('player1');
      const state2 = await actionManager.getPlayerActionState('player2');

      expect(state1.actionsRemaining).toBe(1);
      expect(state2.actionsRemaining).toBe(3);
    });
  });

  describe('executeWater', () => {
    it('should advance plant growth stage by 1', async () => {
      // Setup: Plant a seed in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!; // FlowerBed zone
      cell.content = {
        type: 'Sunflower',
        stage: 'Seed',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      // Initialize garden state in Redis
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Seedling');
      expect(result.updatedCell?.content).toBeDefined();
      if (
        result.updatedCell?.content &&
        'stage' in result.updatedCell.content
      ) {
        expect(result.updatedCell.content.stage).toBe('Seedling');
      }
    });

    it('should reject watering empty plot', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Cannot water empty plot');
    });

    it('should reject watering mature plant', async () => {
      // Setup: Plant a mature plant in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Rose',
        stage: 'Mature',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#FF1744',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Cannot water mature plant');
    });

    it('should update player statistics after watering', async () => {
      // Setup: Plant a seed
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Daisy',
        stage: 'Seedling',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      await actionManager.processAction(request);

      const stats = await stateManager.getPlayerStats('test_user');
      expect(stats.plantsWatered).toBe(1);
      expect(stats.totalActions).toBe(1);
    });

    it('should decrement player actions remaining', async () => {
      // Setup: Plant a seed and set player actions
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Tulip',
        stage: 'Growing',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const playerState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 3,
        lastReset: Date.now(),
        totalActions: 0,
      };
      await stateManager.updatePlayerActionState(playerState);

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.actionsRemaining).toBe(2);

      const updatedState =
        await actionManager.getPlayerActionState('test_user');
      expect(updatedState.actionsRemaining).toBe(2);
    });

    it('should work in VegetablePatch zone', async () => {
      // Setup: Plant in VegetablePatch zone (y=4, x=0)
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[4]![0]!; // VegetablePatch zone
      cell.content = {
        type: 'Lavender',
        stage: 'Blooming',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#9C27B0',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 4,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Mature');
    });
  });

  describe('executePlantSeed', () => {
    it('should create new plant at Seed stage in empty plot', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0, // FlowerBed zone
        y: 0,
        data: 'Sunflower',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully planted Sunflower seed');
      expect(result.updatedCell?.content).toBeDefined();
      if (
        result.updatedCell?.content &&
        'stage' in result.updatedCell.content
      ) {
        expect(result.updatedCell.content.stage).toBe('Seed');
        expect(result.updatedCell.content.type).toBe('Sunflower');
      }
    });

    it('should reject planting in occupied plot', async () => {
      // Setup: Plant a seed in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Rose',
        stage: 'Seedling',
        plantedBy: 'other_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'Daisy',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Cannot plant in occupied plot');
    });

    it('should reject planting in DecorationArea zone', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Sunflower',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in DecorationArea');
    });

    it('should accept planting in VegetablePatch zone', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0, // VegetablePatch zone
        y: 4,
        data: 'Rose',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully planted Rose seed');
    });

    it('should reject locked plant type', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'Tulip', // Locked plant (requires 10 seeds planted)
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Plant type Tulip is locked');
    });

    it('should accept unlocked plant type for player', async () => {
      // Setup: Initialize empty garden and unlock Tulip for player
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      // Unlock Tulip for player
      await stateManager.addPlayerUnlock('test_user', 'tulip');

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'Tulip',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully planted Tulip seed');
    });

    it('should accept default unlocked plants (Sunflower, Rose, Daisy)', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      // Test Sunflower
      const request1: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'Sunflower',
        timestamp: Date.now(),
      };
      const result1 = await actionManager.processAction(request1);
      expect(result1.success).toBe(true);

      // Test Rose
      const request2: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 1,
        y: 0,
        data: 'Rose',
        timestamp: Date.now(),
      };
      const result2 = await actionManager.processAction(request2);
      expect(result2.success).toBe(true);

      // Test Daisy
      const request3: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 2,
        y: 0,
        data: 'Daisy',
        timestamp: Date.now(),
      };
      const result3 = await actionManager.processAction(request3);
      expect(result3.success).toBe(true);
    });

    it('should update player statistics after planting', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'Sunflower',
        timestamp: Date.now(),
      };

      await actionManager.processAction(request);

      const stats = await stateManager.getPlayerStats('test_user');
      expect(stats.seedsPlanted).toBe(1);
      expect(stats.totalActions).toBe(1);
    });

    it('should decrement player actions remaining', async () => {
      // Setup: Initialize empty garden and set player actions
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const playerState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 3,
        lastReset: Date.now(),
        totalActions: 0,
      };
      await stateManager.updatePlayerActionState(playerState);

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'Rose',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.actionsRemaining).toBe(2);

      const updatedState =
        await actionManager.getPlayerActionState('test_user');
      expect(updatedState.actionsRemaining).toBe(2);
    });

    it('should reject invalid plant type', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'InvalidPlant',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid plant type');
    });

    it('should reject planting without plant type', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Plant type must be specified');
    });
  });

  describe('executePrune', () => {
    it('should clear plot when pruning mature plant', async () => {
      // Setup: Plant a mature plant in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!; // FlowerBed zone
      cell.content = {
        type: 'Sunflower',
        stage: 'Mature',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#FFD700',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully pruned Sunflower');
      expect(result.message).toContain('Plot is now empty');
      expect(result.updatedCell?.content).toBeNull();
    });

    it('should reject pruning empty plot', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Cannot prune empty plot');
    });

    it('should reject pruning non-mature plant', async () => {
      // Setup: Plant a seedling in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Rose',
        stage: 'Seedling',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Cannot prune non-mature plant');
      expect(result.message).toContain('Seedling stage');
    });

    it('should reject pruning growing stage plant', async () => {
      // Setup: Plant a growing plant in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Daisy',
        stage: 'Growing',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Cannot prune non-mature plant');
    });

    it('should reject pruning blooming stage plant', async () => {
      // Setup: Plant a blooming plant in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Tulip',
        stage: 'Blooming',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#E91E63',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Cannot prune non-mature plant');
    });

    it('should work in VegetablePatch zone', async () => {
      // Setup: Plant mature plant in VegetablePatch zone (y=4, x=0)
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[4]![0]!; // VegetablePatch zone
      cell.content = {
        type: 'Lavender',
        stage: 'Mature',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#9C27B0',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 4,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully pruned Lavender');
    });

    it('should reject pruning in DecorationArea zone', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 5, // DecorationArea zone
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in DecorationArea');
    });

    it('should update player statistics after pruning', async () => {
      // Setup: Plant a mature plant
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Wildflower',
        stage: 'Mature',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#4CAF50',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      await actionManager.processAction(request);

      const stats = await stateManager.getPlayerStats('test_user');
      expect(stats.plantsPruned).toBe(1);
      expect(stats.totalActions).toBe(1);
    });

    it('should decrement player actions remaining', async () => {
      // Setup: Plant a mature plant and set player actions
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Rose',
        stage: 'Mature',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#FF1744',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const playerState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 3,
        lastReset: Date.now(),
        totalActions: 0,
      };
      await stateManager.updatePlayerActionState(playerState);

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.actionsRemaining).toBe(2);

      const updatedState =
        await actionManager.getPlayerActionState('test_user');
      expect(updatedState.actionsRemaining).toBe(2);
    });

    it('should allow planting in same plot after pruning', async () => {
      // Setup: Plant and prune a mature plant
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Sunflower',
        stage: 'Mature',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
        color: '#FFD700',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      // Prune the plant
      const pruneRequest: ActionRequest = {
        username: 'test_user',
        actionType: 'Prune',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      const pruneResult = await actionManager.processAction(pruneRequest);
      expect(pruneResult.success).toBe(true);

      // Now plant a new seed in the same plot
      const plantRequest: ActionRequest = {
        username: 'test_user',
        actionType: 'PlantSeed',
        x: 0,
        y: 0,
        data: 'Rose',
        timestamp: Date.now(),
      };

      const plantResult = await actionManager.processAction(plantRequest);
      expect(plantResult.success).toBe(true);
      expect(plantResult.message).toContain('Successfully planted Rose seed');
    });
  });

  describe('executeDecorate', () => {
    it('should place decoration in empty slot in DecorationArea', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully placed Bench');
      expect(result.updatedCell?.content).toBeDefined();
      if (
        result.updatedCell?.content &&
        'type' in result.updatedCell.content &&
        'placedBy' in result.updatedCell.content
      ) {
        expect(result.updatedCell.content.type).toBe('Bench');
        expect(result.updatedCell.content.placedBy).toBe('test_user');
      }
    });

    it('should reject decorating occupied slot', async () => {
      // Setup: Place a decoration in DecorationArea zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![5]!; // DecorationArea zone
      cell.content = {
        type: 'Bench',
        placedBy: 'other_user',
        placedAt: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5,
        y: 0,
        data: 'Birdbath',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain(
        'Cannot place decoration in occupied slot'
      );
    });

    it('should reject decorating in FlowerBed zone', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 0, // FlowerBed zone
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in FlowerBed');
    });

    it('should reject decorating in VegetablePatch zone', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 0, // VegetablePatch zone
        y: 4,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in VegetablePatch');
    });

    it('should reject locked decoration type', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Birdbath', // Locked decoration (requires 5 decorations placed)
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Decoration type Birdbath is locked');
    });

    it('should accept unlocked decoration type for player', async () => {
      // Setup: Initialize empty garden and unlock Birdbath for player
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      // Unlock Birdbath for player
      await stateManager.addPlayerUnlock('test_user', 'birdbath');

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Birdbath',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully placed Birdbath');
    });

    it('should accept default unlocked decoration (Bench)', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully placed Bench');
    });

    it('should update player statistics after decorating', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      await actionManager.processAction(request);

      const stats = await stateManager.getPlayerStats('test_user');
      expect(stats.decorationsPlaced).toBe(1);
      expect(stats.totalActions).toBe(1);
    });

    it('should decrement player actions remaining', async () => {
      // Setup: Initialize empty garden and set player actions
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const playerState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 3,
        lastReset: Date.now(),
        totalActions: 0,
      };
      await stateManager.updatePlayerActionState(playerState);

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.actionsRemaining).toBe(2);

      const updatedState =
        await actionManager.getPlayerActionState('test_user');
      expect(updatedState.actionsRemaining).toBe(2);
    });

    it('should reject invalid decoration type', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        data: 'InvalidDecoration',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid decoration type');
    });

    it('should reject decorating without decoration type', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea zone
        y: 0,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Decoration type must be specified');
    });

    it('should work in both DecorationArea zones', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      // Test DecorationArea 1 (da1) - Top-center
      const request1: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea 1
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result1 = await actionManager.processAction(request1);
      expect(result1.success).toBe(true);

      // Test DecorationArea 2 (da2) - Bottom-center
      const request2: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5, // DecorationArea 2
        y: 12,
        data: 'Bench',
        timestamp: Date.now(),
      };

      const result2 = await actionManager.processAction(request2);
      expect(result2.success).toBe(true);
    });

    it('should support all decoration types', async () => {
      // Setup: Initialize empty garden and unlock all decorations
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      await stateManager.addPlayerUnlock('test_user', 'birdbath');
      await stateManager.addPlayerUnlock('test_user', 'stone_lantern');

      // Test Bench
      const request1: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 5,
        y: 0,
        data: 'Bench',
        timestamp: Date.now(),
      };
      const result1 = await actionManager.processAction(request1);
      expect(result1.success).toBe(true);

      // Test Birdbath
      const request2: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 6,
        y: 0,
        data: 'Birdbath',
        timestamp: Date.now(),
      };
      const result2 = await actionManager.processAction(request2);
      expect(result2.success).toBe(true);

      // Test StoneLantern
      const request3: ActionRequest = {
        username: 'test_user',
        actionType: 'Decorate',
        x: 7,
        y: 0,
        data: 'StoneLantern',
        timestamp: Date.now(),
      };
      const result3 = await actionManager.processAction(request3);
      expect(result3.success).toBe(true);
    });
  });

  describe('executeStoneNote', () => {
    it('should create stone note with valid message in MessageGarden', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0, // MessageGarden zone
        y: 6,
        data: 'Hello garden!',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.message).toContain('Successfully placed stone note');
      expect(result.message).toContain('Hello garden!');
      expect(result.updatedCell?.content).toBeDefined();
      if (
        result.updatedCell?.content &&
        'message' in result.updatedCell.content
      ) {
        expect(result.updatedCell.content.message).toBe('Hello garden!');
        expect(result.updatedCell.content.author).toBe('test_user');
      }
    });

    it('should reject stone note with message too short', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: '',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('must be between 1 and 100 characters');
    });

    it('should reject stone note with message too long', async () => {
      const longMessage = 'a'.repeat(101);
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: longMessage,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('must be between 1 and 100 characters');
      expect(result.message).toContain('101');
    });

    it('should accept stone note with exactly 100 characters', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const message = 'a'.repeat(100);
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: message,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
    });

    it('should accept stone note with exactly 1 character', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: 'a',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
    });

    it('should reject stone note in FlowerBed zone', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0, // FlowerBed zone
        y: 0,
        data: 'Hello!',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('not allowed in FlowerBed');
    });

    it('should reject stone note in occupied slot', async () => {
      // Setup: Place a stone note in MessageGarden zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[6]![0]!; // MessageGarden zone
      cell.content = {
        message: 'Existing note',
        author: 'other_user',
        createdAt: Date.now(),
        commentId: 'comment_123',
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: 'New note',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain(
        'Cannot place stone note in occupied slot'
      );
    });

    it('should update player statistics after creating stone note', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: 'Test note',
        timestamp: Date.now(),
      };

      await actionManager.processAction(request);

      const stats = await stateManager.getPlayerStats('test_user');
      expect(stats.notesLeft).toBe(1);
      expect(stats.totalActions).toBe(1);
    });

    it('should decrement player actions remaining', async () => {
      // Setup: Initialize empty garden and set player actions
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const playerState: PlayerActionState = {
        username: 'test_user',
        actionsRemaining: 3,
        lastReset: Date.now(),
        totalActions: 0,
      };
      await stateManager.updatePlayerActionState(playerState);

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: 'Test note',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);
      expect(result.actionsRemaining).toBe(2);

      const updatedState =
        await actionManager.getPlayerActionState('test_user');
      expect(updatedState.actionsRemaining).toBe(2);
    });

    it('should work in both MessageGarden zones', async () => {
      // Setup: Initialize empty garden
      const grid = gardenSystem.getGrid();
      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      // Test MessageGarden 1 (mg1)
      const request1: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        data: 'Note in mg1',
        timestamp: Date.now(),
      };

      const result1 = await actionManager.processAction(request1);
      expect(result1.success).toBe(true);

      // Test MessageGarden 2 (mg2)
      const request2: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 9,
        data: 'Note in mg2',
        timestamp: Date.now(),
      };

      const result2 = await actionManager.processAction(request2);
      expect(result2.success).toBe(true);
    });

    it('should evict oldest stone note when capacity (20) is reached', async () => {
      // Setup: Fill MessageGarden zones with 20 stone notes
      const grid = gardenSystem.getGrid();
      const messageGardenZones = grid.zones.filter(
        (z) => z.type === 'MessageGarden'
      );

      let noteCount = 0;
      const oldestNoteTimestamp = Date.now() - 10000;

      for (const zone of messageGardenZones) {
        for (const zoneCell of zone.cells) {
          if (noteCount >= 20) break;

          const cell = grid.cells[zoneCell.y]![zoneCell.x]!;
          cell.content = {
            message: `Note ${noteCount}`,
            author: 'other_user',
            createdAt:
              noteCount === 0 ? oldestNoteTimestamp : Date.now() - noteCount,
            commentId: `comment_${noteCount}`,
          };
          noteCount++;
        }
        if (noteCount >= 20) break;
      }

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      // Find an empty slot in MessageGarden
      let emptyX = -1;
      let emptyY = -1;
      for (const zone of messageGardenZones) {
        for (const zoneCell of zone.cells) {
          const cell = grid.cells[zoneCell.y]![zoneCell.x]!;
          if (cell.content === null) {
            emptyX = zoneCell.x;
            emptyY = zoneCell.y;
            break;
          }
        }
        if (emptyX !== -1) break;
      }

      // Add 21st stone note
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: emptyX,
        y: emptyY,
        data: 'New note',
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(true);

      // Verify that we still have exactly 20 stone notes
      const updatedState = await stateManager.getGardenState();
      const updatedGrid = updatedState!.grid;
      let finalNoteCount = 0;
      for (const zone of messageGardenZones) {
        for (const zoneCell of zone.cells) {
          const cell = updatedGrid.cells[zoneCell.y]![zoneCell.x]!;
          if (cell.content && 'message' in cell.content) {
            finalNoteCount++;
          }
        }
      }

      expect(finalNoteCount).toBe(20);
    });

    it('should reject stone note without message', async () => {
      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'StoneNote',
        x: 0,
        y: 6,
        timestamp: Date.now(),
      };

      const result = await actionManager.processAction(request);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Stone note message must be specified');
    });
  });

  describe('Daily login tracking', () => {
    it('should track daily login when processing action', async () => {
      // Setup: Plant a seed in FlowerBed zone
      const grid = gardenSystem.getGrid();
      const cell = grid.cells[0]![0]!;
      cell.content = {
        type: 'Rose',
        stage: 'Seedling',
        plantedBy: 'test_user',
        plantedAt: Date.now(),
        lastWatered: Date.now(),
      };

      await stateManager.saveGardenState({
        grid,
        theme: {
          name: 'Spring',
          startDate: Date.now(),
          backgroundColor: '#E8F5E9',
          ambientEffects: [],
        },
        lastUpdate: Date.now(),
        version: 1,
      });

      const request: ActionRequest = {
        username: 'test_user',
        actionType: 'Water',
        x: 0,
        y: 0,
        timestamp: Date.now(),
      };

      // First action should increment daysPlayed
      await actionManager.processAction(request);
      const stats1 = await stateManager.getPlayerStats('test_user');
      expect(stats1.daysPlayed).toBe(1);

      // Second action same day should not increment daysPlayed
      await actionManager.processAction(request);
      const stats2 = await stateManager.getPlayerStats('test_user');
      expect(stats2.daysPlayed).toBe(1);
    });
  });
});
