import type { UnlockDefinition } from './types';
import type { StateManager } from './StateManager';

/**
 * UnlockSystem manages player progression and content unlocks
 *
 * Responsibilities:
 * - Define unlock milestones and thresholds
 * - Check player stats against unlock requirements
 * - Persist unlock state to Redis via StateManager
 * - Validate unlock status before actions
 */
export class UnlockSystem {
  private stateManager: StateManager;

  /**
   * Unlock definitions with milestone thresholds
   * Requirements: 12.1
   */
  private static readonly UNLOCKS: UnlockDefinition[] = [
    // Starting plants (unlocked by default)
    {
      id: 'sunflower',
      type: 'plant',
      name: 'Sunflower',
      requirement: { stat: 'totalActions', threshold: 0 },
    },
    {
      id: 'rose',
      type: 'plant',
      name: 'Rose',
      requirement: { stat: 'totalActions', threshold: 0 },
    },
    {
      id: 'daisy',
      type: 'plant',
      name: 'Daisy',
      requirement: { stat: 'totalActions', threshold: 0 },
    },
    // Progression plants
    {
      id: 'tulip',
      type: 'plant',
      name: 'Tulip',
      requirement: { stat: 'seedsPlanted', threshold: 10 },
    },
    {
      id: 'lavender',
      type: 'plant',
      name: 'Lavender',
      requirement: { stat: 'plantsWatered', threshold: 20 },
    },
    {
      id: 'wildflower',
      type: 'plant',
      name: 'Wildflower',
      requirement: { stat: 'daysPlayed', threshold: 7 },
    },
    // Starting decoration (unlocked by default)
    {
      id: 'bench',
      type: 'decoration',
      name: 'Bench',
      requirement: { stat: 'totalActions', threshold: 0 },
    },
    // Progression decorations
    {
      id: 'birdbath',
      type: 'decoration',
      name: 'Birdbath',
      requirement: { stat: 'decorationsPlaced', threshold: 5 },
    },
    {
      id: 'stone_lantern',
      type: 'decoration',
      name: 'Stone Lantern',
      requirement: { stat: 'daysPlayed', threshold: 14 },
    },
  ];

  constructor(stateManager: StateManager) {
    this.stateManager = stateManager;
  }

  /**
   * Check for newly unlocked content based on player statistics
   * Requirements: 12.2
   *
   * @param username - Reddit username
   * @returns Array of newly unlocked item IDs
   */
  async checkUnlocks(username: string): Promise<string[]> {
    const stats = await this.stateManager.getPlayerStats(username);
    const currentUnlocks = await this.stateManager.getPlayerUnlocks(username);
    const newlyUnlocked: string[] = [];

    for (const unlock of UnlockSystem.UNLOCKS) {
      // Skip if already unlocked
      if (currentUnlocks.has(unlock.id)) {
        continue;
      }

      // Check if milestone threshold is met
      const statValue = stats[unlock.requirement.stat];
      if (statValue >= unlock.requirement.threshold) {
        // Unlock immediately (Requirement 12.2)
        await this.stateManager.addPlayerUnlock(username, unlock.id);
        newlyUnlocked.push(unlock.id);
      }
    }

    return newlyUnlocked;
  }

  /**
   * Get all unlocked items for a player
   * Requirements: 12.3, 12.5
   *
   * @param username - Reddit username
   * @returns Set of unlocked item IDs
   */
  async getUnlockedItems(username: string): Promise<Set<string>> {
    return await this.stateManager.getPlayerUnlocks(username);
  }

  /**
   * Check if a specific item is unlocked for a player
   * Requirements: 12.4
   *
   * @param username - Reddit username
   * @param itemId - Item ID to check
   * @returns True if unlocked, false otherwise
   */
  async isUnlocked(username: string, itemId: string): Promise<boolean> {
    // First, ensure default unlocks are initialized for this player
    await this.ensureDefaultUnlocks(username);

    const unlocks = await this.stateManager.getPlayerUnlocks(username);
    return unlocks.has(itemId);
  }

  /**
   * Ensure default unlocks (threshold 0) are initialized for a player
   * This is called automatically when checking unlock status
   *
   * @param username - Reddit username
   */
  private async ensureDefaultUnlocks(username: string): Promise<void> {
    const unlocks = await this.stateManager.getPlayerUnlocks(username);

    // Always check and add missing default unlocks
    const defaultUnlocks = UnlockSystem.UNLOCKS.filter(
      (u) => u.requirement.threshold === 0
    );

    for (const unlock of defaultUnlocks) {
      if (!unlocks.has(unlock.id)) {
        await this.stateManager.addPlayerUnlock(username, unlock.id);
      }
    }
  }

  /**
   * Get all unlock definitions
   *
   * @returns Array of all unlock definitions
   */
  static getUnlockDefinitions(): UnlockDefinition[] {
    return [...UnlockSystem.UNLOCKS];
  }

  /**
   * Get unlock definition by ID
   *
   * @param unlockId - Unlock ID
   * @returns Unlock definition or undefined
   */
  static getUnlockById(unlockId: string): UnlockDefinition | undefined {
    return UnlockSystem.UNLOCKS.find((u) => u.id === unlockId);
  }
}
