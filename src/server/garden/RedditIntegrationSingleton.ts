/**
 * Singleton instance of RedditIntegration
 * Ensures a single instance is shared across the application
 */

import { RedditIntegration } from './RedditIntegration';
import { getActionManager, getStateManager } from './ActionManagerSingleton';

let redditIntegrationInstance: RedditIntegration | null = null;

/**
 * Gets or creates the singleton RedditIntegration instance
 * @returns The RedditIntegration singleton
 */
export function getRedditIntegration(): RedditIntegration {
  if (!redditIntegrationInstance) {
    const actionManager = getActionManager();
    const stateManager = getStateManager();
    redditIntegrationInstance = new RedditIntegration(
      actionManager,
      stateManager
    );
  }
  return redditIntegrationInstance;
}

/**
 * Resets the singleton instance (useful for testing)
 */
export function resetRedditIntegration(): void {
  redditIntegrationInstance = null;
}
