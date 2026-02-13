/**
 * Core data types for the Collaborative Garden system
 */

// Growth stages for plants
export type GrowthStage =
  | 'Seed'
  | 'Seedling'
  | 'Growing'
  | 'Blooming'
  | 'Mature';

// Plant types available in the garden
export type PlantType =
  | 'Sunflower'
  | 'Rose'
  | 'Daisy'
  | 'Tulip'
  | 'Lavender'
  | 'Wildflower';

// Decoration types
export type DecorationType = 'Bench' | 'Birdbath' | 'StoneLantern';

// Zone types in the garden
export type ZoneType =
  | 'FlowerBed'
  | 'VegetablePatch'
  | 'DecorationArea'
  | 'MessageGarden';

// Action types players can perform
export type ActionType =
  | 'Water'
  | 'PlantSeed'
  | 'Prune'
  | 'Decorate'
  | 'StoneNote';

/**
 * Plant entity with growth tracking
 */
export interface Plant {
  type: PlantType;
  stage: GrowthStage;
  plantedBy: string; // Reddit username
  plantedAt: number; // Unix timestamp
  lastWatered: number; // Unix timestamp
  color?: string; // Set when stage >= Blooming
}

/**
 * Decoration entity
 */
export interface Decoration {
  type: DecorationType;
  placedBy: string; // Reddit username
  placedAt: number; // Unix timestamp
}

/**
 * Stone note message entity
 */
export interface StoneNote {
  message: string; // 1-100 characters
  author: string; // Reddit username
  createdAt: number; // Unix timestamp
  commentId: string; // Reddit comment ID
}

/**
 * Zone definition in the garden
 */
export interface Zone {
  id: string;
  type: ZoneType;
  cells: { x: number; y: number }[];
  capacity: number;
  currentCount: number;
}

/**
 * Individual cell in the garden grid
 */
export interface Cell {
  x: number;
  y: number;
  zoneId: string;
  content: Plant | Decoration | StoneNote | null;
}

/**
 * Complete garden grid structure
 */
export interface GardenGrid {
  cells: Cell[][]; // 10x10 array
  zones: Zone[];
  lastModified: number; // Unix timestamp
}

/**
 * Seasonal theme configuration
 */
export interface SeasonalTheme {
  name: string;
  startDate: number;
  backgroundColor: string;
  ambientEffects: string[]; // e.g., ['falling_leaves', 'butterflies']
}

/**
 * Complete garden state
 */
export interface GardenState {
  grid: GardenGrid;
  theme: SeasonalTheme;
  lastUpdate: number;
  version: number; // Incremented on each change for optimistic locking
}

/**
 * Player action state tracking
 */
export interface PlayerActionState {
  username: string;
  actionsRemaining: number; // 0-3
  lastReset: number; // Unix timestamp of last daily reset
  totalActions: number;
}

/**
 * Player statistics
 */
export interface PlayerStats {
  daysPlayed: number;
  totalActions: number;
  plantsWatered: number;
  seedsPlanted: number;
  plantsPruned: number;
  decorationsPlaced: number;
  notesLeft: number;
}

/**
 * Action request from player
 */
export interface ActionRequest {
  username: string;
  actionType: ActionType;
  x: number;
  y: number;
  data?: PlantType | DecorationType | string; // Type-specific data
  timestamp: number;
}

/**
 * Error response with detailed information
 */
export interface ErrorResponse {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/**
 * Result of an action attempt
 */
export interface ActionResult {
  success: boolean;
  message: string;
  updatedCell?: Cell;
  actionsRemaining?: number;
  error?: ErrorResponse;
}

/**
 * State delta for real-time updates
 */
export interface StateDelta {
  cells: { x: number; y: number; content: Cell['content'] }[];
  theme?: SeasonalTheme;
  version: number;
}

/**
 * Avatar appearance options
 */
export interface AvatarAppearance {
  id: string;
  spriteSheet: string;
  animations: Record<string, unknown>;
}

/**
 * Theme voting option
 */
export interface ThemeOption {
  id: string;
  name: string;
  description: string;
  backgroundColor: string;
  ambientEffects: string[];
}

/**
 * Voting period configuration
 */
export interface VotingPeriod {
  month: string; // Format: 'YYYY-MM'
  options: ThemeOption[];
  startDate: number;
  endDate: number;
  isActive: boolean;
}

/**
 * Unlock definition
 */
export interface UnlockDefinition {
  id: string;
  type: 'plant' | 'decoration';
  name: string;
  requirement: {
    stat: keyof PlayerStats;
    threshold: number;
  };
}

/**
 * WebSocket message from client to server
 */
export interface WSMessage {
  type: 'subscribe' | 'unsubscribe' | 'ping';
  postId?: string;
}

/**
 * WebSocket update from server to client
 */
export interface WSUpdate {
  type: 'state_delta' | 'full_state' | 'pong';
  data: StateDelta | GardenState;
  timestamp: number;
}

/**
 * WebSocket connection info
 */
export interface WSConnection {
  id: string;
  postId: string;
  connectedAt: number;
  lastPing: number;
}

/**
 * Plant color mapping
 */
export const PLANT_COLORS: Record<PlantType, string> = {
  Sunflower: '#FFD700',
  Rose: '#FF1744',
  Daisy: '#FFFFFF',
  Tulip: '#E91E63',
  Lavender: '#9C27B0',
  Wildflower: '#4CAF50',
};

/**
 * Zone definitions (hardcoded layout)
 */
export const ZONES: Zone[] = [
  { id: 'fb1', type: 'FlowerBed', capacity: 12, currentCount: 0, cells: [] },
  { id: 'fb2', type: 'FlowerBed', capacity: 12, currentCount: 0, cells: [] },
  { id: 'fb3', type: 'FlowerBed', capacity: 12, currentCount: 0, cells: [] },
  { id: 'fb4', type: 'FlowerBed', capacity: 12, currentCount: 0, cells: [] },
  {
    id: 'vp1',
    type: 'VegetablePatch',
    capacity: 8,
    currentCount: 0,
    cells: [],
  },
  {
    id: 'vp2',
    type: 'VegetablePatch',
    capacity: 8,
    currentCount: 0,
    cells: [],
  },
  {
    id: 'da1',
    type: 'DecorationArea',
    capacity: 15,
    currentCount: 0,
    cells: [],
  },
  {
    id: 'da2',
    type: 'DecorationArea',
    capacity: 15,
    currentCount: 0,
    cells: [],
  },
  {
    id: 'mg1',
    type: 'MessageGarden',
    capacity: 20,
    currentCount: 0,
    cells: [],
  },
  {
    id: 'mg2',
    type: 'MessageGarden',
    capacity: 20,
    currentCount: 0,
    cells: [],
  },
];

/**
 * Weekly summary data
 */
export interface WeeklySummary {
  period: {
    start: number; // Unix timestamp
    end: number; // Unix timestamp
  };
  totalActions: number;
  mostActivePlayer: string;
  notableChanges: string[];
  timestamp: number;
}

/**
 * Monthly summary data
 */
export interface MonthlySummary {
  period: {
    start: number; // Unix timestamp
    end: number; // Unix timestamp
  };
  totalActions: number;
  mostActivePlayers: string[]; // Top 3
  milestones: string[];
  currentTheme: string;
  timestamp: number;
}

/**
 * Challenge types for weekly challenges
 */
export type ChallengeType =
  | 'water_plants'
  | 'plant_seeds'
  | 'prune_plants'
  | 'place_decorations'
  | 'leave_notes'
  | 'community_actions';

/**
 * Weekly challenge definition
 */
export interface WeeklyChallenge {
  id: string;
  type: ChallengeType;
  name: string;
  description: string;
  goal: number; // Target value to complete challenge
  reward: {
    unlockIds: string[]; // Items to unlock on completion
    description: string;
  };
  startDate: number; // Unix timestamp
  endDate: number; // Unix timestamp
  isActive: boolean;
}

/**
 * Player progress on a weekly challenge
 */
export interface ChallengeProgress {
  challengeId: string;
  username: string;
  progress: number; // Current progress toward goal
  completed: boolean;
  completedAt?: number; // Unix timestamp when completed
  rewardClaimed: boolean;
}

/**
 * Daily activity theme types
 */
export type DailyActivityThemeType =
  | 'WateringDay'
  | 'PlantingDay'
  | 'PruningDay'
  | 'DecorationDay'
  | 'MessageDay'
  | 'FreeDay';

/**
 * Daily activity theme suggestion
 */
export interface DailyActivityTheme {
  type: DailyActivityThemeType;
  name: string;
  description: string;
  suggestedAction: ActionType | null; // null for FreeDay
  date: string; // Format: 'YYYY-MM-DD'
}

/**
 * Daily activity theme types
 */
export type DailyActivityThemeType =
  | 'WateringDay'
  | 'PlantingDay'
  | 'PruningDay'
  | 'DecorationDay'
  | 'MessageDay'
  | 'FreeDay';

/**
 * Daily activity theme suggestion
 */
export interface DailyActivityTheme {
  type: DailyActivityThemeType;
  name: string;
  description: string;
  suggestedAction: ActionType | null; // null for FreeDay
  date: string; // Format: 'YYYY-MM-DD'
}
