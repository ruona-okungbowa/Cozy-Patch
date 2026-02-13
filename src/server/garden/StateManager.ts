/**
 * StateManager - Manages garden state persistence with Redis
 *
 * Responsibilities:
 * - Persist and retrieve garden state from Redis
 * - Manage player statistics and action states
 * - Handle theme configuration
 * - Broadcast state updates to connected clients
 */

import type {
  GardenState,
  Cell,
  PlayerStats,
  PlayerActionState,
  SeasonalTheme,
  StateDelta,
  WSConnection,
  WSUpdate,
  WeeklySummary,
  MonthlySummary,
  WeeklyChallenge,
  ChallengeProgress,
  ActionType,
  ChallengeType,
} from './types';

export class StateManager {
  private redis: any; // Redis client from Devvit context
  private postId: string;
  private connections: Map<string, WSConnection>;
  private broadcastCallbacks: Map<string, (update: WSUpdate) => void>;
  private updateQueue: StateDelta[];
  private isProcessingQueue: boolean;

  constructor(redis: any, postId: string) {
    this.redis = redis;
    this.postId = postId;
    this.connections = new Map();
    this.broadcastCallbacks = new Map();
    this.updateQueue = [];
    this.isProcessingQueue = false;
  }

  /**
   * Retrieve the complete garden state from Redis
   */
  async getGardenState(): Promise<GardenState | null> {
    const key = `garden:${this.postId}:state`;
    const stateJson = await this.redis.get(key);

    if (!stateJson) {
      return null;
    }

    return JSON.parse(stateJson) as GardenState;
  }

  /**
   * Persist the complete garden state to Redis
   */
  async saveGardenState(state: GardenState): Promise<void> {
    const key = `garden:${this.postId}:state`;
    await this.redis.set(key, JSON.stringify(state));
  }

  /**
   * Update a single cell in the garden
   */
  async updateCell(
    x: number,
    y: number,
    content: Cell['content']
  ): Promise<void> {
    // Get current state
    const state = await this.getGardenState();
    if (!state) {
      throw new Error('Garden state not initialized');
    }

    // Update cell
    const row = state.grid.cells[y];
    if (!row) {
      throw new Error(`Invalid row index: ${y}`);
    }
    const cell = row[x];
    if (!cell) {
      throw new Error(`Invalid cell index: ${x}, ${y}`);
    }

    cell.content = content;
    state.lastUpdate = Date.now();
    state.version += 1;

    // Save updated state
    await this.saveGardenState(state);

    // Also save individual cell for quick access
    const cellKey = `garden:${this.postId}:cell:${x}:${y}`;
    await this.redis.set(cellKey, JSON.stringify(cell));
  }

  /**
   * Get a single cell from the garden
   */
  async getCell(x: number, y: number): Promise<Cell | null> {
    const cellKey = `garden:${this.postId}:cell:${x}:${y}`;
    const cellJson = await this.redis.get(cellKey);

    if (!cellJson) {
      return null;
    }

    return JSON.parse(cellJson) as Cell;
  }

  /**
   * Get player statistics
   */
  async getPlayerStats(username: string): Promise<PlayerStats> {
    const key = `player:${this.postId}:${username}:stats`;
    const statsJson = await this.redis.get(key);

    if (!statsJson) {
      // Return default stats for new player
      return {
        daysPlayed: 0,
        totalActions: 0,
        plantsWatered: 0,
        seedsPlanted: 0,
        plantsPruned: 0,
        decorationsPlaced: 0,
        notesLeft: 0,
      };
    }

    return JSON.parse(statsJson) as PlayerStats;
  }

  /**
   * Increment a specific player statistic
   */
  async incrementStat(
    username: string,
    stat: keyof PlayerStats
  ): Promise<void> {
    const stats = await this.getPlayerStats(username);
    stats[stat] = (stats[stat] as number) + 1;

    const key = `player:${this.postId}:${username}:stats`;
    await this.redis.set(key, JSON.stringify(stats));
  }

  /**
   * Get player action state
   */
  async getPlayerActionState(username: string): Promise<PlayerActionState> {
    const key = `player:${this.postId}:${username}:actions`;
    const stateJson = await this.redis.get(key);

    if (!stateJson) {
      // Return default state for new player
      return {
        username,
        actionsRemaining: 3,
        lastReset: Date.now(),
        totalActions: 0,
      };
    }

    return JSON.parse(stateJson) as PlayerActionState;
  }

  /**
   * Update player action state
   */
  async updatePlayerActionState(state: PlayerActionState): Promise<void> {
    const key = `player:${this.postId}:${state.username}:actions`;
    await this.redis.set(key, JSON.stringify(state));
  }

  /**
   * Set the current theme
   */
  async setTheme(theme: SeasonalTheme): Promise<void> {
    const key = `theme:${this.postId}:current`;
    await this.redis.set(key, JSON.stringify(theme));
  }

  /**
   * Get the current theme
   */
  async getTheme(): Promise<SeasonalTheme | null> {
    const key = `theme:${this.postId}:current`;
    const themeJson = await this.redis.get(key);

    if (!themeJson) {
      return null;
    }

    return JSON.parse(themeJson) as SeasonalTheme;
  }

  /**
   * Broadcast state update to all connected clients
   * Sends updates within 1 second by queuing and processing asynchronously
   */
  async broadcastUpdate(delta: StateDelta): Promise<void> {
    // Add to queue
    this.updateQueue.push(delta);

    // Process queue if not already processing
    if (!this.isProcessingQueue) {
      this.processUpdateQueue();
    }
  }

  /**
   * Process queued updates and broadcast to all connected clients
   */
  private async processUpdateQueue(): Promise<void> {
    if (this.isProcessingQueue || this.updateQueue.length === 0) {
      return;
    }

    this.isProcessingQueue = true;

    try {
      while (this.updateQueue.length > 0) {
        const delta = this.updateQueue.shift();
        if (!delta) continue;

        const update: WSUpdate = {
          type: 'state_delta',
          data: delta,
          timestamp: Date.now(),
        };

        // Broadcast to all connected clients via callbacks
        for (const [
          connectionId,
          callback,
        ] of this.broadcastCallbacks.entries()) {
          try {
            callback(update);
          } catch (error) {
            console.error(
              `Failed to broadcast to connection ${connectionId}:`,
              error
            );
            // Remove failed connection
            this.removeConnection(connectionId);
          }
        }

        // Also publish to Redis pub/sub for multi-instance support
        await this.publishUpdate(update);

        // Small delay to batch rapid updates (within 1 second requirement)
        if (this.updateQueue.length > 0) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    } finally {
      this.isProcessingQueue = false;
    }
  }

  /**
   * Publish update to Redis pub/sub channel for multi-instance broadcasting
   */
  private async publishUpdate(update: WSUpdate): Promise<void> {
    try {
      const channel = `garden:${this.postId}:updates`;
      await this.redis.publish(channel, JSON.stringify(update));
    } catch (error) {
      console.error('Failed to publish update to Redis:', error);
    }
  }

  /**
   * Register a WebSocket connection
   */
  registerConnection(
    connectionId: string,
    callback: (update: WSUpdate) => void
  ): void {
    const connection: WSConnection = {
      id: connectionId,
      postId: this.postId,
      connectedAt: Date.now(),
      lastPing: Date.now(),
    };

    this.connections.set(connectionId, connection);
    this.broadcastCallbacks.set(connectionId, callback);

    console.log(`WebSocket connection registered: ${connectionId}`);
  }

  /**
   * Remove a WebSocket connection
   */
  removeConnection(connectionId: string): void {
    this.connections.delete(connectionId);
    this.broadcastCallbacks.delete(connectionId);

    console.log(`WebSocket connection removed: ${connectionId}`);
  }

  /**
   * Update last ping time for a connection
   */
  updateConnectionPing(connectionId: string): void {
    const connection = this.connections.get(connectionId);
    if (connection) {
      connection.lastPing = Date.now();
    }
  }

  /**
   * Get all active connections
   */
  getActiveConnections(): WSConnection[] {
    return Array.from(this.connections.values());
  }

  /**
   * Clean up stale connections (no ping in last 60 seconds)
   */
  cleanupStaleConnections(): void {
    const now = Date.now();
    const staleThreshold = 60000; // 60 seconds

    for (const [connectionId, connection] of this.connections.entries()) {
      if (now - connection.lastPing > staleThreshold) {
        this.removeConnection(connectionId);
      }
    }
  }

  /**
   * Get the current garden state for polling fallback
   * This supports clients that can't use WebSocket
   */
  async getStateForPolling(): Promise<GardenState | null> {
    return this.getGardenState();
  }

  /**
   * Subscribe to Redis pub/sub updates (for multi-instance support)
   */
  async subscribeToUpdates(
    callback: (update: WSUpdate) => void
  ): Promise<void> {
    try {
      const channel = `garden:${this.postId}:updates`;
      // Note: Actual Redis pub/sub subscription would be implemented here
      // This is a placeholder for the Devvit Redis client implementation
      console.log(`Subscribed to updates channel: ${channel}`);
    } catch (error) {
      console.error('Failed to subscribe to Redis updates:', error);
    }
  }

  /**
   * Get player unlocks
   */
  async getPlayerUnlocks(username: string): Promise<Set<string>> {
    const key = `player:${this.postId}:${username}:unlocks`;
    const unlocks = await this.redis.sMembers(key);
    return new Set(unlocks);
  }

  /**
   * Add an unlock for a player
   */
  async addPlayerUnlock(username: string, unlockId: string): Promise<void> {
    const key = `player:${this.postId}:${username}:unlocks`;
    await this.redis.sAdd(key, unlockId);
  }

  /**
   * Increment the state version counter
   */
  async incrementVersion(): Promise<number> {
    const key = `garden:${this.postId}:version`;
    return await this.redis.incr(key);
  }
  /**
   * Track daily login and increment daysPlayed if it's a new day
   * Should be called when a player performs their first action of the day
   */
  async trackDailyLogin(username: string): Promise<void> {
    const key = `player:${this.postId}:${username}:lastLogin`;
    const lastLoginStr = await this.redis.get(key);

    const now = Date.now();
    const today = this.getDateString(now);

    if (!lastLoginStr) {
      // First time login
      await this.redis.set(key, today);
      await this.incrementStat(username, 'daysPlayed');
      return;
    }

    const lastLoginDate = lastLoginStr;

    // Check if it's a new day
    if (lastLoginDate !== today) {
      await this.redis.set(key, today);
      await this.incrementStat(username, 'daysPlayed');
    }
  }

  /**
   * Get date string in YYYY-MM-DD format for UTC timezone
   */
  private getDateString(timestamp: number): string {
    const date = new Date(timestamp);
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Reset all player action counts to 3
   * Should be called daily at 00:00 UTC
   */
  async resetDailyActions(): Promise<void> {
    try {
      // Get all player action keys
      const pattern = `player:${this.postId}:*:actions`;
      const keys = await this.redis.keys(pattern);

      const now = Date.now();

      // Reset each player's action count
      for (const key of keys) {
        const stateJson = await this.redis.get(key);
        if (stateJson) {
          const state = JSON.parse(stateJson) as PlayerActionState;
          state.actionsRemaining = 3;
          state.lastReset = now;
          await this.redis.set(key, JSON.stringify(state));
        }
      }

      console.log(
        `Daily reset completed for ${keys.length} players at ${new Date(now).toISOString()}`
      );
    } catch (error) {
      console.error('Error during daily reset:', error);
      throw error;
    }
  }

  /**
   * Generate weekly summary data
   * Should be called every 7 days
   */
  async generateWeeklySummary(): Promise<WeeklySummary> {
    try {
      const now = Date.now();
      const weekAgo = now - 7 * 24 * 60 * 60 * 1000;

      // Get all player stats
      const statsPattern = `player:${this.postId}:*:stats`;
      const statsKeys = await this.redis.keys(statsPattern);

      let totalActions = 0;
      const playerActions: { username: string; actions: number }[] = [];

      for (const key of statsKeys) {
        const statsJson = await this.redis.get(key);
        if (statsJson) {
          const stats = JSON.parse(statsJson) as PlayerStats;
          const username = key.split(':')[2]; // Extract username from key
          totalActions += stats.totalActions;
          playerActions.push({ username, actions: stats.totalActions });
        }
      }

      // Sort by actions to find most active players
      playerActions.sort((a, b) => b.actions - a.actions);
      const mostActivePlayer = playerActions[0]?.username || 'None';

      // Get current garden state for notable changes
      const state = await this.getGardenState();
      const notableChanges = this.analyzeNotableChanges(state);

      const summary: WeeklySummary = {
        period: {
          start: weekAgo,
          end: now,
        },
        totalActions,
        mostActivePlayer,
        notableChanges,
        timestamp: now,
      };

      // Store summary in Redis
      const summaryKey = `garden:${this.postId}:summary:weekly:${this.getDateString(now)}`;
      await this.redis.set(summaryKey, JSON.stringify(summary));

      console.log(
        `Weekly summary generated for period ${new Date(weekAgo).toISOString()} to ${new Date(now).toISOString()}`
      );

      return summary;
    } catch (error) {
      console.error('Error generating weekly summary:', error);
      throw error;
    }
  }

  /**
   * Generate monthly summary data
   * Should be called at the end of each month
   */
  async generateMonthlySummary(): Promise<MonthlySummary> {
    try {
      const now = Date.now();
      const date = new Date(now);
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth();

      // Get first day of current month
      const monthStart = new Date(Date.UTC(year, month, 1)).getTime();

      // Get all player stats
      const statsPattern = `player:${this.postId}:*:stats`;
      const statsKeys = await this.redis.keys(statsPattern);

      let totalActions = 0;
      const playerActions: { username: string; actions: number }[] = [];

      for (const key of statsKeys) {
        const statsJson = await this.redis.get(key);
        if (statsJson) {
          const stats = JSON.parse(statsJson) as PlayerStats;
          const username = key.split(':')[2]; // Extract username from key
          totalActions += stats.totalActions;
          playerActions.push({ username, actions: stats.totalActions });
        }
      }

      // Sort by actions to find most active players (top 3)
      playerActions.sort((a, b) => b.actions - a.actions);
      const mostActivePlayers = playerActions
        .slice(0, 3)
        .map((p) => p.username);

      // Get current garden state and theme
      const state = await this.getGardenState();
      const theme = await this.getTheme();
      const milestones = this.analyzeMilestones(state);

      const summary: MonthlySummary = {
        period: {
          start: monthStart,
          end: now,
        },
        totalActions,
        mostActivePlayers,
        milestones,
        currentTheme: theme?.name || 'Default',
        timestamp: now,
      };

      // Store summary in Redis
      const summaryKey = `garden:${this.postId}:summary:monthly:${year}-${String(month + 1).padStart(2, '0')}`;
      await this.redis.set(summaryKey, JSON.stringify(summary));

      console.log(
        `Monthly summary generated for ${year}-${String(month + 1).padStart(2, '0')}`
      );

      return summary;
    } catch (error) {
      console.error('Error generating monthly summary:', error);
      throw error;
    }
  }

  /**
   * Analyze notable changes in the garden for weekly summary
   */
  private analyzeNotableChanges(state: GardenState | null): string[] {
    if (!state) {
      return ['Garden is still being initialized'];
    }

    const changes: string[] = [];

    // Count plants by stage
    let maturePlants = 0;
    let bloomingPlants = 0;
    let totalPlants = 0;
    let decorations = 0;
    let stoneNotes = 0;

    for (const row of state.grid.cells) {
      for (const cell of row) {
        if (cell.content) {
          if ('stage' in cell.content) {
            totalPlants++;
            if (cell.content.stage === 'Mature') {
              maturePlants++;
            } else if (cell.content.stage === 'Blooming') {
              bloomingPlants++;
            }
          } else if ('type' in cell.content && 'placedBy' in cell.content) {
            decorations++;
          } else if ('message' in cell.content) {
            stoneNotes++;
          }
        }
      }
    }

    if (totalPlants > 0) {
      changes.push(`${totalPlants} plants growing in the garden`);
    }
    if (maturePlants > 0) {
      changes.push(`${maturePlants} plants reached maturity`);
    }
    if (bloomingPlants > 0) {
      changes.push(`${bloomingPlants} plants are blooming`);
    }
    if (decorations > 0) {
      changes.push(`${decorations} decorations placed`);
    }
    if (stoneNotes > 0) {
      changes.push(`${stoneNotes} stone notes left by community`);
    }

    if (changes.length === 0) {
      changes.push('Garden is peaceful and waiting for activity');
    }

    return changes;
  }

  /**
   * Analyze milestones achieved for monthly summary
   */
  private analyzeMilestones(state: GardenState | null): string[] {
    if (!state) {
      return [];
    }

    const milestones: string[] = [];

    // Count total content
    let totalPlants = 0;
    let maturePlants = 0;
    let decorations = 0;
    let stoneNotes = 0;

    for (const row of state.grid.cells) {
      for (const cell of row) {
        if (cell.content) {
          if ('stage' in cell.content) {
            totalPlants++;
            if (cell.content.stage === 'Mature') {
              maturePlants++;
            }
          } else if ('type' in cell.content && 'placedBy' in cell.content) {
            decorations++;
          } else if ('message' in cell.content) {
            stoneNotes++;
          }
        }
      }
    }

    // Define milestone thresholds
    if (totalPlants >= 50) {
      milestones.push('🌱 50+ plants in the garden');
    }
    if (maturePlants >= 20) {
      milestones.push('🌸 20+ mature plants');
    }
    if (decorations >= 10) {
      milestones.push('🎨 10+ decorations placed');
    }
    if (stoneNotes >= 30) {
      milestones.push('💬 30+ stone notes from community');
    }

    // Check if garden is full
    const totalContent = totalPlants + decorations + stoneNotes;
    if (totalContent >= 100) {
      milestones.push('🎉 Garden is thriving with 100+ items');
    }

    return milestones;
  }

  /**
   * Get the last weekly summary
   */
  async getLastWeeklySummary(): Promise<WeeklySummary | null> {
    try {
      const now = Date.now();
      const dateStr = this.getDateString(now);
      const summaryKey = `garden:${this.postId}:summary:weekly:${dateStr}`;
      const summaryJson = await this.redis.get(summaryKey);

      if (!summaryJson) {
        return null;
      }

      return JSON.parse(summaryJson) as WeeklySummary;
    } catch (error) {
      console.error('Error getting last weekly summary:', error);
      return null;
    }
  }

  /**
   * Get the last monthly summary
   */
  async getLastMonthlySummary(): Promise<MonthlySummary | null> {
    try {
      const now = Date.now();
      const date = new Date(now);
      const year = date.getUTCFullYear();
      const month = String(date.getUTCMonth() + 1).padStart(2, '0');
      const summaryKey = `garden:${this.postId}:summary:monthly:${year}-${month}`;
      const summaryJson = await this.redis.get(summaryKey);

      if (!summaryJson) {
        return null;
      }

      return JSON.parse(summaryJson) as MonthlySummary;
    } catch (error) {
      console.error('Error getting last monthly summary:', error);
      return null;
    }
  }

  /**
   * Create a new weekly challenge
   * Called every 7 days to start a new challenge
   */
  async createWeeklyChallenge(): Promise<WeeklyChallenge> {
    const now = Date.now();
    const startDate = now;
    const endDate = now + 7 * 24 * 60 * 60 * 1000; // 7 days from now

    // Define available challenge types with their configurations
    const challengeDefinitions: Array<{
      type: ChallengeType;
      name: string;
      description: string;
      goal: number;
      reward: { unlockIds: string[]; description: string };
    }> = [
      {
        type: 'water_plants',
        name: 'Hydration Station',
        description: 'Water 50 plants as a community',
        goal: 50,
        reward: {
          unlockIds: [],
          description: 'Community achievement badge',
        },
      },
      {
        type: 'plant_seeds',
        name: 'Seed Planting Spree',
        description: 'Plant 30 seeds as a community',
        goal: 30,
        reward: {
          unlockIds: [],
          description: 'Community achievement badge',
        },
      },
      {
        type: 'prune_plants',
        name: 'Garden Cleanup',
        description: 'Prune 20 mature plants as a community',
        goal: 20,
        reward: {
          unlockIds: [],
          description: 'Community achievement badge',
        },
      },
      {
        type: 'place_decorations',
        name: 'Decoration Day',
        description: 'Place 15 decorations as a community',
        goal: 15,
        reward: {
          unlockIds: [],
          description: 'Community achievement badge',
        },
      },
      {
        type: 'leave_notes',
        name: 'Message Marathon',
        description: 'Leave 40 stone notes as a community',
        goal: 40,
        reward: {
          unlockIds: [],
          description: 'Community achievement badge',
        },
      },
      {
        type: 'community_actions',
        name: 'Community Collaboration',
        description: 'Complete 100 total actions as a community',
        goal: 100,
        reward: {
          unlockIds: [],
          description: 'Special community achievement',
        },
      },
    ];

    // Select a random challenge type
    const randomIndex = Math.floor(Math.random() * challengeDefinitions.length);
    const selectedDefinition = challengeDefinitions[randomIndex]!; // Non-null assertion since array is never empty

    const challenge: WeeklyChallenge = {
      id: `challenge_${now}`,
      type: selectedDefinition.type,
      name: selectedDefinition.name,
      description: selectedDefinition.description,
      goal: selectedDefinition.goal,
      reward: selectedDefinition.reward,
      startDate,
      endDate,
      isActive: true,
    };

    // Store the challenge in Redis
    const challengeKey = `garden:${this.postId}:challenge:current`;
    await this.redis.set(challengeKey, JSON.stringify(challenge));

    // Initialize community progress
    const progressKey = `garden:${this.postId}:challenge:${challenge.id}:progress`;
    await this.redis.set(progressKey, '0');

    return challenge;
  }

  /**
   * Get the current active weekly challenge
   */
  async getCurrentChallenge(): Promise<WeeklyChallenge | null> {
    try {
      const challengeKey = `garden:${this.postId}:challenge:current`;
      const challengeJson = await this.redis.get(challengeKey);

      if (!challengeJson) {
        return null;
      }

      const challenge = JSON.parse(challengeJson) as WeeklyChallenge;

      // Check if challenge has expired
      if (challenge.endDate < Date.now()) {
        challenge.isActive = false;
      }

      return challenge;
    } catch (error) {
      console.error('Error getting current challenge:', error);
      return null;
    }
  }

  /**
   * Track player progress on the current challenge
   * Called after each action to update challenge progress
   */
  async trackChallengeProgress(
    username: string,
    actionType: ActionType
  ): Promise<void> {
    try {
      const challenge = await this.getCurrentChallenge();
      if (!challenge || !challenge.isActive) {
        return;
      }

      // Check if this action type contributes to the challenge
      let shouldIncrement = false;
      switch (challenge.type) {
        case 'water_plants':
          shouldIncrement = actionType === 'Water';
          break;
        case 'plant_seeds':
          shouldIncrement = actionType === 'PlantSeed';
          break;
        case 'prune_plants':
          shouldIncrement = actionType === 'Prune';
          break;
        case 'place_decorations':
          shouldIncrement = actionType === 'Decorate';
          break;
        case 'leave_notes':
          shouldIncrement = actionType === 'StoneNote';
          break;
        case 'community_actions':
          shouldIncrement = true; // All actions count
          break;
      }

      if (!shouldIncrement) {
        return;
      }

      // Increment community progress
      const progressKey = `garden:${this.postId}:challenge:${challenge.id}:progress`;
      const newProgress = await this.redis.incr(progressKey);

      // Track individual player progress
      const playerProgressKey = `garden:${this.postId}:challenge:${challenge.id}:player:${username}`;
      await this.redis.incr(playerProgressKey);

      // Check if challenge is completed
      if (newProgress >= challenge.goal) {
        await this.completeChallengeForCommunity(challenge);
      }
    } catch (error) {
      console.error('Error tracking challenge progress:', error);
    }
  }

  /**
   * Get player's progress on the current challenge
   */
  async getPlayerChallengeProgress(
    username: string
  ): Promise<ChallengeProgress | null> {
    try {
      const challenge = await this.getCurrentChallenge();
      if (!challenge) {
        return null;
      }

      const playerProgressKey = `garden:${this.postId}:challenge:${challenge.id}:player:${username}`;
      const progressStr = await this.redis.get(playerProgressKey);
      const progress = progressStr ? parseInt(progressStr, 10) : 0;

      const completedKey = `garden:${this.postId}:challenge:${challenge.id}:completed`;
      const completedStr = await this.redis.get(completedKey);
      const completed = completedStr === 'true';

      const rewardClaimedKey = `garden:${this.postId}:challenge:${challenge.id}:player:${username}:claimed`;
      const rewardClaimedStr = await this.redis.get(rewardClaimedKey);
      const rewardClaimed = rewardClaimedStr === 'true';

      return {
        challengeId: challenge.id,
        username,
        progress,
        completed,
        rewardClaimed,
      };
    } catch (error) {
      console.error('Error getting player challenge progress:', error);
      return null;
    }
  }

  /**
   * Get community progress on the current challenge
   */
  async getCommunityChallengeProgress(): Promise<number> {
    try {
      const challenge = await this.getCurrentChallenge();
      if (!challenge) {
        return 0;
      }

      const progressKey = `garden:${this.postId}:challenge:${challenge.id}:progress`;
      const progressStr = await this.redis.get(progressKey);
      return progressStr ? parseInt(progressStr, 10) : 0;
    } catch (error) {
      console.error('Error getting community challenge progress:', error);
      return 0;
    }
  }

  /**
   * Complete the challenge for the entire community
   * Called when the community reaches the goal
   */
  private async completeChallengeForCommunity(
    challenge: WeeklyChallenge
  ): Promise<void> {
    try {
      const completedKey = `garden:${this.postId}:challenge:${challenge.id}:completed`;
      const alreadyCompleted = await this.redis.get(completedKey);

      if (alreadyCompleted === 'true') {
        return; // Already completed
      }

      // Mark as completed
      await this.redis.set(completedKey, 'true');

      // Store completion timestamp
      const completedAtKey = `garden:${this.postId}:challenge:${challenge.id}:completedAt`;
      await this.redis.set(completedAtKey, Date.now().toString());

      console.log(
        `Challenge ${challenge.id} completed by community! Reward: ${challenge.reward.description}`
      );
    } catch (error) {
      console.error('Error completing challenge for community:', error);
    }
  }

  /**
   * Claim rewards for a completed challenge
   * Called by individual players to claim their rewards
   */
  async claimChallengeReward(username: string): Promise<boolean> {
    try {
      const challenge = await this.getCurrentChallenge();
      if (!challenge) {
        return false;
      }

      const completedKey = `garden:${this.postId}:challenge:${challenge.id}:completed`;
      const completed = await this.redis.get(completedKey);

      if (completed !== 'true') {
        return false; // Challenge not completed yet
      }

      const rewardClaimedKey = `garden:${this.postId}:challenge:${challenge.id}:player:${username}:claimed`;
      const alreadyClaimed = await this.redis.get(rewardClaimedKey);

      if (alreadyClaimed === 'true') {
        return false; // Already claimed
      }

      // Mark reward as claimed
      await this.redis.set(rewardClaimedKey, 'true');

      // Grant unlocks if any
      for (const unlockId of challenge.reward.unlockIds) {
        await this.addPlayerUnlock(username, unlockId);
      }

      return true;
    } catch (error) {
      console.error('Error claiming challenge reward:', error);
      return false;
    }
  }

  /**
   * Check if a new challenge should be created
   * Called by scheduler to check if current challenge has ended
   */
  async shouldCreateNewChallenge(): Promise<boolean> {
    const challenge = await this.getCurrentChallenge();

    if (!challenge) {
      return true; // No challenge exists, create one
    }

    // Check if current challenge has ended
    return challenge.endDate < Date.now();
  }
}
