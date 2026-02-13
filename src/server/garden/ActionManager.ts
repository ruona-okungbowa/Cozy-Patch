/**
 * ActionManager - Validates and processes player actions
 *
 * Responsibilities:
 * - Validate player actions against preconditions
 * - Track daily action limits (3 per player per day)
 * - Process actions and update garden state
 * - Provide action state queries
 */

import type {
  ActionRequest,
  ActionResult,
  PlayerActionState,
  ActionType,
  Plant,
  Decoration,
  DecorationType,
  StoneNote,
  ErrorResponse,
} from './types';
import { GardenSystem } from './GardenSystem';
import { StateManager } from './StateManager';
import { PlantSystem } from './PlantSystem';
import { ConflictResolver } from './ConflictResolver';
import { UnlockSystem } from './UnlockSystem';

/**
 * Validation result for action preconditions
 */
interface ValidationResult {
  valid: boolean;
  error?: string;
  errorCode?: string;
  errorDetails?: Record<string, unknown>;
}

/**
 * Error codes for action validation and processing
 */
export enum ErrorCode {
  // Action limit errors
  DAILY_LIMIT_EXCEEDED = 'DAILY_LIMIT_EXCEEDED',

  // Coordinate errors
  INVALID_COORDINATES = 'INVALID_COORDINATES',

  // Action type errors
  INVALID_ACTION_TYPE = 'INVALID_ACTION_TYPE',
  INVALID_ZONE_FOR_ACTION = 'INVALID_ZONE_FOR_ACTION',

  // Plot state errors
  PLOT_OCCUPIED = 'PLOT_OCCUPIED',
  PLOT_EMPTY = 'PLOT_EMPTY',
  PLOT_LOCKED = 'PLOT_LOCKED',

  // Plant errors
  PLANT_MATURE = 'PLANT_MATURE',
  PLANT_NOT_MATURE = 'PLANT_NOT_MATURE',
  INVALID_PLANT_TYPE = 'INVALID_PLANT_TYPE',
  PLANT_TYPE_LOCKED = 'PLANT_TYPE_LOCKED',

  // Decoration errors
  INVALID_DECORATION_TYPE = 'INVALID_DECORATION_TYPE',
  DECORATION_TYPE_LOCKED = 'DECORATION_TYPE_LOCKED',

  // Stone note errors
  MESSAGE_MISSING = 'MESSAGE_MISSING',
  MESSAGE_TOO_SHORT = 'MESSAGE_TOO_SHORT',
  MESSAGE_TOO_LONG = 'MESSAGE_TOO_LONG',

  // System errors
  SYSTEM_ERROR = 'SYSTEM_ERROR',
  REDIS_UNAVAILABLE = 'REDIS_UNAVAILABLE',
  STATE_NOT_INITIALIZED = 'STATE_NOT_INITIALIZED',
}

export class ActionManager {
  private gardenSystem: GardenSystem;
  private stateManager: StateManager;
  private plantSystem: PlantSystem;
  private conflictResolver: ConflictResolver;
  private unlockSystem: UnlockSystem;
  private isReadOnlyMode: boolean = false;

  constructor(
    gardenSystem: GardenSystem,
    stateManager: StateManager,
    conflictResolver: ConflictResolver
  ) {
    this.gardenSystem = gardenSystem;
    this.stateManager = stateManager;
    this.plantSystem = new PlantSystem();
    this.conflictResolver = conflictResolver;
    this.unlockSystem = new UnlockSystem(stateManager);
  }

  /**
   * Create a standardized error response
   */
  private createErrorResponse(
    code: string,
    message: string,
    details?: Record<string, unknown>
  ): ActionResult {
    return {
      success: false,
      message,
      error: {
        code,
        message,
        details,
      },
    };
  }

  /**
   * Log system errors with full context
   */
  private logError(
    context: string,
    error: unknown,
    details?: Record<string, unknown>
  ): void {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : undefined;

    console.error(`[ActionManager Error] ${context}`, {
      message: errorMessage,
      stack: errorStack,
      details,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Main entry point for processing player actions
   * @param request - The action request from the player
   * @returns ActionResult indicating success or failure
   */
  async processAction(request: ActionRequest): Promise<ActionResult> {
    // Check if system is in read-only mode
    if (this.isReadOnlyMode) {
      return this.createErrorResponse(
        ErrorCode.REDIS_UNAVAILABLE,
        'System is currently in read-only mode due to database unavailability. Please try again later.',
        { readOnlyMode: true }
      );
    }

    // Acquire plot lock before processing
    let lockAcquired = false;
    try {
      lockAcquired = await this.conflictResolver.acquirePlotLock(
        request.x,
        request.y
      );
    } catch (error) {
      this.logError('Failed to acquire plot lock', error, {
        username: request.username,
        actionType: request.actionType,
        coordinates: { x: request.x, y: request.y },
      });

      // If Redis is unavailable, enter read-only mode
      this.isReadOnlyMode = true;
      return this.createErrorResponse(
        ErrorCode.REDIS_UNAVAILABLE,
        'Unable to process action due to database unavailability. System entering read-only mode.',
        { error: error instanceof Error ? error.message : String(error) }
      );
    }

    if (!lockAcquired) {
      return this.createErrorResponse(
        ErrorCode.PLOT_LOCKED,
        `Plot at (${request.x}, ${request.y}) is currently locked by another action. Please try again.`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    try {
      // Validate the action
      const validation = await this.validateAction(request);
      if (!validation.valid) {
        return this.createErrorResponse(
          validation.errorCode || ErrorCode.SYSTEM_ERROR,
          validation.error || 'Action validation failed',
          validation.errorDetails
        );
      }

      // Track daily login (increments daysPlayed if it's a new day)
      try {
        await this.stateManager.trackDailyLogin(request.username);
      } catch (error) {
        this.logError('Failed to track daily login', error, {
          username: request.username,
        });
        // Non-critical error, continue processing
      }

      // Route to action-specific handler
      let result: ActionResult;
      try {
        switch (request.actionType) {
          case 'Water':
            result = await this.executeWater(request);
            break;
          case 'PlantSeed':
            result = await this.executePlantSeed(request);
            break;
          case 'Prune':
            result = await this.executePrune(request);
            break;
          case 'Decorate':
            result = await this.executeDecorate(request);
            break;
          case 'StoneNote':
            result = await this.executeStoneNote(request);
            break;
          default:
            result = this.createErrorResponse(
              ErrorCode.INVALID_ACTION_TYPE,
              `Unknown action type: ${request.actionType}`,
              { actionType: request.actionType }
            );
        }
      } catch (error) {
        this.logError('Action execution failed', error, {
          username: request.username,
          actionType: request.actionType,
          coordinates: { x: request.x, y: request.y },
        });

        return this.createErrorResponse(
          ErrorCode.SYSTEM_ERROR,
          'An unexpected error occurred while processing your action. Please try again.',
          { error: error instanceof Error ? error.message : String(error) }
        );
      }

      // Check for newly unlocked content after successful action
      if (result.success) {
        try {
          const newUnlocks = await this.unlockSystem.checkUnlocks(
            request.username
          );
          if (newUnlocks.length > 0) {
            // Append unlock notification to the result message
            const unlockNames = newUnlocks
              .map((id) => {
                const def = UnlockSystem.getUnlockById(id);
                return def ? def.name : id;
              })
              .join(', ');
            result.message += ` 🎉 New unlocks: ${unlockNames}!`;
          }
        } catch (error) {
          this.logError('Failed to check unlocks', error, {
            username: request.username,
          });
          // Non-critical error, don't fail the action
        }

        // Track challenge progress after successful action
        try {
          await this.stateManager.trackChallengeProgress(
            request.username,
            request.actionType
          );
        } catch (error) {
          this.logError('Failed to track challenge progress', error, {
            username: request.username,
            actionType: request.actionType,
          });
          // Non-critical error, don't fail the action
        }
      }

      return result;
    } catch (error) {
      this.logError('Unexpected error in processAction', error, {
        username: request.username,
        actionType: request.actionType,
        coordinates: { x: request.x, y: request.y },
      });

      return this.createErrorResponse(
        ErrorCode.SYSTEM_ERROR,
        'An unexpected system error occurred. Please try again later.',
        { error: error instanceof Error ? error.message : String(error) }
      );
    } finally {
      // Always release the lock, even if an error occurred
      if (lockAcquired) {
        try {
          await this.conflictResolver.releasePlotLock(request.x, request.y);
        } catch (error) {
          this.logError('Failed to release plot lock', error, {
            coordinates: { x: request.x, y: request.y },
          });
          // Can't do much here, lock will expire automatically
        }
      }
    }
  }

  /**
   * Get the current action state for a player
   * @param username - Reddit username of the player
   * @returns PlayerActionState with remaining actions
   */
  async getPlayerActionState(username: string): Promise<PlayerActionState> {
    const state = await this.stateManager.getPlayerActionState(username);

    // Check if daily reset is needed
    const now = Date.now();
    const lastResetDate = new Date(state.lastReset);
    const currentDate = new Date(now);

    // Check if we've crossed midnight UTC
    if (this.shouldResetActions(lastResetDate, currentDate)) {
      state.actionsRemaining = 3;
      state.lastReset = now;
      await this.stateManager.updatePlayerActionState(state);
    }

    return state;
  }

  /**
   * Validate an action request against all preconditions
   * @param request - The action request to validate
   * @returns ValidationResult indicating if the action is valid
   */
  private async validateAction(
    request: ActionRequest
  ): Promise<ValidationResult> {
    // 1. Check player has actions remaining
    const playerState = await this.getPlayerActionState(request.username);
    if (playerState.actionsRemaining <= 0) {
      return {
        valid: false,
        error:
          'Daily action limit exceeded. You have 0 actions remaining. Actions reset at midnight UTC.',
        errorCode: ErrorCode.DAILY_LIMIT_EXCEEDED,
        errorDetails: {
          actionsRemaining: 0,
          lastReset: playerState.lastReset,
          username: request.username,
        },
      };
    }

    // 2. Check coordinates are valid (0-14 for both x and y)
    if (request.x < 0 || request.x >= 10 || request.y < 0 || request.y >= 10) {
      return {
        valid: false,
        error: `Invalid coordinates: (${request.x}, ${request.y}). Coordinates must be between 0 and 14.`,
        errorCode: ErrorCode.INVALID_COORDINATES,
        errorDetails: {
          coordinates: { x: request.x, y: request.y },
          validRange: { min: 0, max: 14 },
        },
      };
    }

    // 3. Check action type is valid
    const validActionTypes: ActionType[] = [
      'Water',
      'PlantSeed',
      'Prune',
      'Decorate',
      'StoneNote',
    ];
    if (!validActionTypes.includes(request.actionType)) {
      return {
        valid: false,
        error: `Invalid action type: ${request.actionType}. Valid types are: ${validActionTypes.join(', ')}.`,
        errorCode: ErrorCode.INVALID_ACTION_TYPE,
        errorDetails: {
          actionType: request.actionType,
          validActionTypes,
        },
      };
    }

    // 4. Check action type is valid for the zone
    if (
      !this.gardenSystem.isValidPlot(request.x, request.y, request.actionType)
    ) {
      const cell = this.gardenSystem.getCell(request.x, request.y);
      const zone = cell ? this.gardenSystem.getZone(cell.zoneId) : null;
      const zoneType = zone ? zone.type : 'unknown';

      return {
        valid: false,
        error: `Action type ${request.actionType} is not allowed in ${zoneType} zone at (${request.x}, ${request.y}). Please select a valid zone for this action.`,
        errorCode: ErrorCode.INVALID_ZONE_FOR_ACTION,
        errorDetails: {
          actionType: request.actionType,
          zoneType,
          coordinates: { x: request.x, y: request.y },
        },
      };
    }

    return { valid: true };
  }

  /**
   * Reset daily actions for all players (called by scheduler at midnight UTC)
   */
  async resetDailyActions(): Promise<void> {
    // This will be implemented with a proper scheduler in production
    // For now, this is a placeholder that would be called by a cron job or scheduler
    console.log('Daily action reset triggered at', new Date().toISOString());

    // In a real implementation, we would:
    // 1. Query all player action states from Redis
    // 2. Reset actionsRemaining to 3 for each player
    // 3. Update lastReset timestamp
    // 4. Save back to Redis

    // This will be fully implemented when we have the scheduler infrastructure
  }

  /**
   * Check if actions should be reset based on date comparison
   * @param lastResetDate - Date of last reset
   * @param currentDate - Current date
   * @returns true if we've crossed midnight UTC since last reset
   */
  private shouldResetActions(lastResetDate: Date, currentDate: Date): boolean {
    // Compare UTC dates
    const lastResetUTC = Date.UTC(
      lastResetDate.getUTCFullYear(),
      lastResetDate.getUTCMonth(),
      lastResetDate.getUTCDate()
    );

    const currentUTC = Date.UTC(
      currentDate.getUTCFullYear(),
      currentDate.getUTCMonth(),
      currentDate.getUTCDate()
    );

    // Reset if current date is after last reset date
    return currentUTC > lastResetUTC;
  }

  /**
   * Execute Water action
   * @param request - The water action request
   * @returns ActionResult with success/failure and updated cell
   */
  private async executeWater(request: ActionRequest): Promise<ActionResult> {
    // Get the current cell state
    const cell = this.gardenSystem.getCell(request.x, request.y);
    if (!cell) {
      return this.createErrorResponse(
        ErrorCode.INVALID_COORDINATES,
        `Invalid cell coordinates: (${request.x}, ${request.y})`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    // Validate plant exists
    if (!cell.content || !('stage' in cell.content)) {
      return this.createErrorResponse(
        ErrorCode.PLOT_EMPTY,
        `Cannot water empty plot at (${request.x}, ${request.y}). Plant a seed first.`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    const plant = cell.content as Plant;

    // Validate plant is not Mature
    if (plant.stage === 'Mature') {
      return this.createErrorResponse(
        ErrorCode.PLANT_MATURE,
        `Cannot water mature plant at (${request.x}, ${request.y}). Consider pruning to make space for new growth.`,
        {
          coordinates: { x: request.x, y: request.y },
          plantType: plant.type,
          currentStage: plant.stage,
        }
      );
    }

    // Validate plot is in FlowerBed or VegetablePatch zone
    const zone = this.gardenSystem.getZone(cell.zoneId);
    if (
      !zone ||
      (zone.type !== 'FlowerBed' && zone.type !== 'VegetablePatch')
    ) {
      return this.createErrorResponse(
        ErrorCode.INVALID_ZONE_FOR_ACTION,
        `Cannot water plants in ${zone?.type || 'unknown'} zone. Water action is only allowed in FlowerBed or VegetablePatch zones.`,
        {
          coordinates: { x: request.x, y: request.y },
          zoneType: zone?.type,
        }
      );
    }

    // Advance plant growth stage by 1
    const advancedPlant = this.plantSystem.advanceGrowth(plant);

    // Update garden state
    await this.stateManager.updateCell(request.x, request.y, advancedPlant);

    // Update player statistics
    await this.stateManager.incrementStat(request.username, 'plantsWatered');
    await this.stateManager.incrementStat(request.username, 'totalActions');

    // Decrement player's remaining actions
    const playerState = await this.stateManager.getPlayerActionState(
      request.username
    );
    playerState.actionsRemaining -= 1;
    playerState.totalActions += 1;
    await this.stateManager.updatePlayerActionState(playerState);

    // Get updated cell for response
    const updatedCell = this.gardenSystem.getCell(request.x, request.y);
    if (updatedCell) {
      updatedCell.content = advancedPlant;
    }

    return {
      success: true,
      message: `Successfully watered ${plant.type} at (${request.x}, ${request.y}). Plant advanced from ${plant.stage} to ${advancedPlant.stage} stage.`,
      updatedCell: updatedCell || undefined,
      actionsRemaining: playerState.actionsRemaining,
    };
  }

  /**
   * Execute PlantSeed action
   * @param request - The plant seed action request
   * @returns ActionResult with success/failure and updated cell
   */
  private async executePlantSeed(
    request: ActionRequest
  ): Promise<ActionResult> {
    // Get the current cell state
    const cell = this.gardenSystem.getCell(request.x, request.y);
    if (!cell) {
      return this.createErrorResponse(
        ErrorCode.INVALID_COORDINATES,
        `Invalid cell coordinates: (${request.x}, ${request.y})`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    // Validate plot is empty
    if (cell.content !== null) {
      return this.createErrorResponse(
        ErrorCode.PLOT_OCCUPIED,
        `Cannot plant in occupied plot at (${request.x}, ${request.y}). Prune the existing plant first.`,
        {
          coordinates: { x: request.x, y: request.y },
          currentContent: cell.content,
        }
      );
    }

    // Validate plot is in FlowerBed or VegetablePatch zone
    const zone = this.gardenSystem.getZone(cell.zoneId);
    if (
      !zone ||
      (zone.type !== 'FlowerBed' && zone.type !== 'VegetablePatch')
    ) {
      return this.createErrorResponse(
        ErrorCode.INVALID_ZONE_FOR_ACTION,
        `Cannot plant seeds in ${zone?.type || 'unknown'} zone. Planting is only allowed in FlowerBed or VegetablePatch zones.`,
        {
          coordinates: { x: request.x, y: request.y },
          zoneType: zone?.type,
        }
      );
    }

    // Validate plant type is provided
    if (!request.data || typeof request.data !== 'string') {
      return this.createErrorResponse(
        ErrorCode.INVALID_PLANT_TYPE,
        'Plant type must be specified. Choose from: Sunflower, Rose, Daisy, Tulip, Lavender, Wildflower.',
        { providedData: request.data }
      );
    }

    const plantType = request.data as string;

    // Validate plant type is valid
    const validPlantTypes = [
      'Sunflower',
      'Rose',
      'Daisy',
      'Tulip',
      'Lavender',
      'Wildflower',
    ];
    if (!validPlantTypes.includes(plantType)) {
      return this.createErrorResponse(
        ErrorCode.INVALID_PLANT_TYPE,
        `Invalid plant type: ${plantType}. Valid types are: ${validPlantTypes.join(', ')}.`,
        {
          plantType,
          validPlantTypes,
        }
      );
    }

    // Validate plant type is unlocked for player
    const plantId = plantType.toLowerCase();
    const isUnlocked = await this.unlockSystem.isUnlocked(
      request.username,
      plantId
    );

    if (!isUnlocked) {
      return this.createErrorResponse(
        ErrorCode.PLANT_TYPE_LOCKED,
        `Plant type ${plantType} is locked. Complete milestones to unlock: check your statistics to see progress.`,
        {
          plantType,
          plantId,
          username: request.username,
        }
      );
    }

    // Create new plant at Seed stage
    const newPlant = this.plantSystem.createPlant(
      plantType as Plant['type'],
      request.username
    );

    // Update garden state
    await this.stateManager.updateCell(request.x, request.y, newPlant);

    // Update player statistics
    await this.stateManager.incrementStat(request.username, 'seedsPlanted');
    await this.stateManager.incrementStat(request.username, 'totalActions');

    // Decrement player's remaining actions
    const playerState = await this.stateManager.getPlayerActionState(
      request.username
    );
    playerState.actionsRemaining -= 1;
    playerState.totalActions += 1;
    await this.stateManager.updatePlayerActionState(playerState);

    // Get updated cell for response
    const updatedCell = this.gardenSystem.getCell(request.x, request.y);
    if (updatedCell) {
      updatedCell.content = newPlant;
    }

    return {
      success: true,
      message: `Successfully planted ${plantType} seed at (${request.x}, ${request.y}). Water it to help it grow!`,
      updatedCell: updatedCell || undefined,
      actionsRemaining: playerState.actionsRemaining,
    };
  }

  /**
   * Execute Prune action
   * @param request - The prune action request
   * @returns ActionResult with success/failure and cleared cell
   */
  private async executePrune(request: ActionRequest): Promise<ActionResult> {
    // Get the current cell state
    const cell = this.gardenSystem.getCell(request.x, request.y);
    if (!cell) {
      return this.createErrorResponse(
        ErrorCode.INVALID_COORDINATES,
        `Invalid cell coordinates: (${request.x}, ${request.y})`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    // Validate plant exists
    if (!cell.content || !('stage' in cell.content)) {
      return this.createErrorResponse(
        ErrorCode.PLOT_EMPTY,
        `Cannot prune empty plot at (${request.x}, ${request.y}). Plant a seed first.`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    const plant = cell.content as Plant;

    // Validate plant is Mature
    if (plant.stage !== 'Mature') {
      return this.createErrorResponse(
        ErrorCode.PLANT_NOT_MATURE,
        `Cannot prune non-mature plant at (${request.x}, ${request.y}). Plant is at ${plant.stage} stage. Water it until it reaches Mature stage.`,
        {
          coordinates: { x: request.x, y: request.y },
          plantType: plant.type,
          currentStage: plant.stage,
          requiredStage: 'Mature',
        }
      );
    }

    // Validate plot is in FlowerBed or VegetablePatch zone
    const zone = this.gardenSystem.getZone(cell.zoneId);
    if (
      !zone ||
      (zone.type !== 'FlowerBed' && zone.type !== 'VegetablePatch')
    ) {
      return this.createErrorResponse(
        ErrorCode.INVALID_ZONE_FOR_ACTION,
        `Cannot prune plants in ${zone?.type || 'unknown'} zone. Pruning is only allowed in FlowerBed or VegetablePatch zones.`,
        {
          coordinates: { x: request.x, y: request.y },
          zoneType: zone?.type,
        }
      );
    }

    // Remove plant and clear plot
    await this.stateManager.updateCell(request.x, request.y, null);

    // Update player statistics
    await this.stateManager.incrementStat(request.username, 'plantsPruned');
    await this.stateManager.incrementStat(request.username, 'totalActions');

    // Decrement player's remaining actions
    const playerState = await this.stateManager.getPlayerActionState(
      request.username
    );
    playerState.actionsRemaining -= 1;
    playerState.totalActions += 1;
    await this.stateManager.updatePlayerActionState(playerState);

    // Get updated cell for response
    const updatedCell = this.gardenSystem.getCell(request.x, request.y);
    if (updatedCell) {
      updatedCell.content = null;
    }

    return {
      success: true,
      message: `Successfully pruned ${plant.type} at (${request.x}, ${request.y}). Plot is now empty and ready for new growth.`,
      updatedCell: updatedCell || undefined,
      actionsRemaining: playerState.actionsRemaining,
    };
  }

  /**
   * Execute Decorate action
   * @param request - The decorate action request
   * @returns ActionResult with success/failure and updated cell
   */
  private async executeDecorate(request: ActionRequest): Promise<ActionResult> {
    // Get the current cell state
    const cell = this.gardenSystem.getCell(request.x, request.y);
    if (!cell) {
      return this.createErrorResponse(
        ErrorCode.INVALID_COORDINATES,
        `Invalid cell coordinates: (${request.x}, ${request.y})`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    // Validate slot is empty
    if (cell.content !== null) {
      return this.createErrorResponse(
        ErrorCode.PLOT_OCCUPIED,
        `Cannot place decoration in occupied slot at (${request.x}, ${request.y}). Remove existing content first.`,
        {
          coordinates: { x: request.x, y: request.y },
          currentContent: cell.content,
        }
      );
    }

    // Validate slot is in DecorationArea zone
    const zone = this.gardenSystem.getZone(cell.zoneId);
    if (!zone || zone.type !== 'DecorationArea') {
      return this.createErrorResponse(
        ErrorCode.INVALID_ZONE_FOR_ACTION,
        `Cannot place decorations in ${zone?.type || 'unknown'} zone. Decorations are only allowed in DecorationArea zones.`,
        {
          coordinates: { x: request.x, y: request.y },
          zoneType: zone?.type,
        }
      );
    }

    // Validate decoration type is provided
    if (!request.data || typeof request.data !== 'string') {
      return this.createErrorResponse(
        ErrorCode.INVALID_DECORATION_TYPE,
        'Decoration type must be specified. Choose from: Bench, Birdbath, StoneLantern.',
        { providedData: request.data }
      );
    }

    const decorationType = request.data as string;

    // Validate decoration type is valid
    const validDecorationTypes = ['Bench', 'Birdbath', 'StoneLantern'];
    if (!validDecorationTypes.includes(decorationType)) {
      return this.createErrorResponse(
        ErrorCode.INVALID_DECORATION_TYPE,
        `Invalid decoration type: ${decorationType}. Valid types are: ${validDecorationTypes.join(', ')}.`,
        {
          decorationType,
          validDecorationTypes,
        }
      );
    }

    // Validate decoration type is unlocked for player
    // Convert decoration type to snake_case for unlock ID
    // Bench -> bench, Birdbath -> birdbath, StoneLantern -> stone_lantern
    const decorationId = decorationType
      .replace(/([A-Z])/g, '_$1')
      .toLowerCase()
      .replace(/^_/, '');

    const isUnlocked = await this.unlockSystem.isUnlocked(
      request.username,
      decorationId
    );

    if (!isUnlocked) {
      return this.createErrorResponse(
        ErrorCode.DECORATION_TYPE_LOCKED,
        `Decoration type ${decorationType} is locked. Complete milestones to unlock: check your statistics to see progress.`,
        {
          decorationType,
          decorationId,
          username: request.username,
        }
      );
    }

    // Create new decoration
    const newDecoration: Decoration = {
      type: decorationType as DecorationType,
      placedBy: request.username,
      placedAt: Date.now(),
    };

    // Update garden state
    await this.stateManager.updateCell(request.x, request.y, newDecoration);

    // Update player statistics
    await this.stateManager.incrementStat(
      request.username,
      'decorationsPlaced'
    );
    await this.stateManager.incrementStat(request.username, 'totalActions');

    // Decrement player's remaining actions
    const playerState = await this.stateManager.getPlayerActionState(
      request.username
    );
    playerState.actionsRemaining -= 1;
    playerState.totalActions += 1;
    await this.stateManager.updatePlayerActionState(playerState);

    // Get updated cell for response
    const updatedCell = this.gardenSystem.getCell(request.x, request.y);
    if (updatedCell) {
      updatedCell.content = newDecoration;
    }

    return {
      success: true,
      message: `Successfully placed ${decorationType} at (${request.x}, ${request.y}). The garden looks more beautiful!`,
      updatedCell: updatedCell || undefined,
      actionsRemaining: playerState.actionsRemaining,
    };
  }

  /**
   * Execute StoneNote action
   * @param request - The stone note action request
   * @returns ActionResult with success/failure and created stone note
   */
  private async executeStoneNote(
    request: ActionRequest
  ): Promise<ActionResult> {
    // Validate message is provided
    if (typeof request.data !== 'string') {
      return this.createErrorResponse(
        ErrorCode.MESSAGE_MISSING,
        'Stone note message must be specified. Use format: !note "your message here"',
        { providedData: request.data }
      );
    }

    const message = request.data as string;

    // Validate message length (1-100 characters)
    if (message.length < 1) {
      return this.createErrorResponse(
        ErrorCode.MESSAGE_TOO_SHORT,
        'Stone note message must be between 1 and 100 characters. Message cannot be empty.',
        {
          messageLength: message.length,
          minLength: 1,
          maxLength: 100,
        }
      );
    }

    if (message.length > 100) {
      return this.createErrorResponse(
        ErrorCode.MESSAGE_TOO_LONG,
        `Stone note message must be between 1 and 100 characters. Current length: ${message.length}. Please shorten your message.`,
        {
          messageLength: message.length,
          minLength: 1,
          maxLength: 100,
        }
      );
    }

    // Get the current cell state
    const cell = this.gardenSystem.getCell(request.x, request.y);
    if (!cell) {
      return this.createErrorResponse(
        ErrorCode.INVALID_COORDINATES,
        `Invalid cell coordinates: (${request.x}, ${request.y})`,
        { coordinates: { x: request.x, y: request.y } }
      );
    }

    // Validate slot is in MessageGarden zone
    const zone = this.gardenSystem.getZone(cell.zoneId);
    if (!zone || zone.type !== 'MessageGarden') {
      return this.createErrorResponse(
        ErrorCode.INVALID_ZONE_FOR_ACTION,
        `Cannot place stone notes in ${zone?.type || 'unknown'} zone. Stone notes are only allowed in MessageGarden zones.`,
        {
          coordinates: { x: request.x, y: request.y },
          zoneType: zone?.type,
        }
      );
    }

    // Check if we need to implement FIFO eviction
    // Count current stone notes in the MessageGarden zones by reading from state manager
    const currentState = await this.stateManager.getGardenState();
    if (!currentState) {
      return this.createErrorResponse(
        ErrorCode.STATE_NOT_INITIALIZED,
        'Garden state not initialized. Please try again later.',
        {}
      );
    }

    const messageGardenZones = currentState.grid.zones.filter(
      (z) => z.type === 'MessageGarden'
    );

    let stoneNoteCount = 0;
    let oldestNote: { x: number; y: number; age: number } | null = null;

    for (const zone of messageGardenZones) {
      for (const zoneCell of zone.cells) {
        const gridCell = currentState.grid.cells[zoneCell.y]?.[zoneCell.x];
        if (gridCell && gridCell.content && 'message' in gridCell.content) {
          stoneNoteCount++;
          const noteAge = (gridCell.content as StoneNote).createdAt;
          if (!oldestNote || noteAge < oldestNote.age) {
            oldestNote = {
              x: gridCell.x,
              y: gridCell.y,
              age: noteAge,
            };
          }
        }
      }
    }

    // If the current slot is occupied, we can't place a stone note
    if (cell.content !== null) {
      return this.createErrorResponse(
        ErrorCode.PLOT_OCCUPIED,
        `Cannot place stone note in occupied slot at (${request.x}, ${request.y}). Choose an empty slot in the MessageGarden.`,
        {
          coordinates: { x: request.x, y: request.y },
          currentContent: cell.content,
        }
      );
    }

    // If we have 20 stone notes, we need to evict the oldest before adding the new one
    if (stoneNoteCount >= 20) {
      if (oldestNote) {
        // Remove the oldest stone note
        await this.stateManager.updateCell(oldestNote.x, oldestNote.y, null);
      }
    }

    // Create new stone note
    const newStoneNote: StoneNote = {
      message,
      author: request.username,
      createdAt: Date.now(),
      commentId: `note_${request.username}_${Date.now()}`, // Placeholder, will be replaced with actual Reddit comment ID
    };

    // Update garden state
    await this.stateManager.updateCell(request.x, request.y, newStoneNote);

    // Update player statistics
    await this.stateManager.incrementStat(request.username, 'notesLeft');
    await this.stateManager.incrementStat(request.username, 'totalActions');

    // Decrement player's remaining actions
    const playerState = await this.stateManager.getPlayerActionState(
      request.username
    );
    playerState.actionsRemaining -= 1;
    playerState.totalActions += 1;
    await this.stateManager.updatePlayerActionState(playerState);

    // Get updated cell for response
    const updatedCell = this.gardenSystem.getCell(request.x, request.y);
    if (updatedCell) {
      updatedCell.content = newStoneNote;
    }

    return {
      success: true,
      message: `Successfully placed stone note at (${request.x}, ${request.y}): "${message}". Your message will be visible to all gardeners!`,
      updatedCell: updatedCell || undefined,
      actionsRemaining: playerState.actionsRemaining,
    };
  }
}
