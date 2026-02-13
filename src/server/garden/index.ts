/**
 * Garden System - Core modules for Collaborative Garden
 */

export * from './types';
export { GardenSystem } from './GardenSystem';
export { PlantSystem } from './PlantSystem';
export { StateManager } from './StateManager';
export { ActionManager } from './ActionManager';
export { ConflictResolver } from './ConflictResolver';
export { UnlockSystem } from './UnlockSystem';
export { RedditIntegration } from './RedditIntegration';
export type { RedditContext, StoneNoteCommand } from './RedditIntegration';
export { ThemeVotingSystem, THEME_OPTIONS } from './ThemeVotingSystem';
export {
  getActionManager,
  getGardenSystem,
  getStateManager,
  getConflictResolver,
  setPostId,
  resetSingletons,
} from './ActionManagerSingleton';
export {
  getRedditIntegration,
  resetRedditIntegration,
} from './RedditIntegrationSingleton';
export {
  getThemeVotingSystem,
  clearThemeVotingSystemInstances,
} from './ThemeVotingSystemSingleton';
