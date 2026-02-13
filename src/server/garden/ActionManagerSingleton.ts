/**
 * Singleton instances for garden system components
 * Ensures single instances are shared across the application
 */

import { redis } from '@devvit/web/server';
import { ActionManager } from './ActionManager';
import { GardenSystem } from './GardenSystem';
import { StateManager } from './StateManager';
import { ConflictResolver } from './ConflictResolver';

let actionManagerInstance: ActionManager | null = null;
let gardenSystemInstance: GardenSystem | null = null;
let stateManagerInstance: StateManager | null = null;
let conflictResolverInstance: ConflictResolver | null = null;

// Default post ID - in production this should be set based on context
let currentPostId = 'default-post-id';

/**
 * Sets the current post ID for the garden system
 * @param postId - The post ID to use
 */
export function setPostId(postId: string): void {
  currentPostId = postId;
  // Reset instances when post ID changes
  actionManagerInstance = null;
  gardenSystemInstance = null;
  stateManagerInstance = null;
  conflictResolverInstance = null;
}

/**
 * Gets or creates the singleton GardenSystem instance
 * @returns The GardenSystem singleton
 */
export function getGardenSystem(): GardenSystem {
  if (!gardenSystemInstance) {
    gardenSystemInstance = new GardenSystem();
  }
  return gardenSystemInstance;
}

/**
 * Gets or creates the singleton StateManager instance
 * @returns The StateManager singleton
 */
export function getStateManager(): StateManager {
  if (!stateManagerInstance) {
    stateManagerInstance = new StateManager(redis, currentPostId);
  }
  return stateManagerInstance;
}

/**
 * Gets or creates the singleton ConflictResolver instance
 * @returns The ConflictResolver singleton
 */
export function getConflictResolver(): ConflictResolver {
  if (!conflictResolverInstance) {
    conflictResolverInstance = new ConflictResolver(redis, currentPostId);
  }
  return conflictResolverInstance;
}

/**
 * Gets or creates the singleton ActionManager instance
 * @returns The ActionManager singleton
 */
export function getActionManager(): ActionManager {
  if (!actionManagerInstance) {
    const gardenSystem = getGardenSystem();
    const stateManager = getStateManager();
    const conflictResolver = getConflictResolver();
    actionManagerInstance = new ActionManager(
      gardenSystem,
      stateManager,
      conflictResolver
    );
  }
  return actionManagerInstance;
}

/**
 * Resets all singleton instances (useful for testing)
 */
export function resetSingletons(): void {
  actionManagerInstance = null;
  gardenSystemInstance = null;
  stateManagerInstance = null;
  conflictResolverInstance = null;
}
