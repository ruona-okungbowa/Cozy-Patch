/**
 * ThemeVotingSystem - Manages monthly theme voting and application
 *
 * Responsibilities:
 * - Define available theme options
 * - Start voting periods with 3 random theme options
 * - Record and track player votes (one per player)
 * - Close voting and determine winning theme
 * - Schedule voting periods and theme changes
 */

import type {
  ThemeOption,
  VotingPeriod,
  SeasonalTheme,
  DailyActivityTheme,
  DailyActivityThemeType,
} from './types';

/**
 * Available theme options for voting
 */
export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'spring_meadow',
    name: 'Spring Meadow',
    description: 'Fresh blooms and gentle breezes',
    backgroundColor: '#E8F5E9',
    ambientEffects: ['butterflies', 'petals'],
  },
  {
    id: 'summer_garden',
    name: 'Summer Garden',
    description: 'Warm sunshine and vibrant colors',
    backgroundColor: '#FFF9C4',
    ambientEffects: ['fireflies', 'bees'],
  },
  {
    id: 'autumn_harvest',
    name: 'Autumn Harvest',
    description: 'Golden leaves and cozy vibes',
    backgroundColor: '#FFE0B2',
    ambientEffects: ['falling_leaves', 'wind'],
  },
  {
    id: 'winter_wonderland',
    name: 'Winter Wonderland',
    description: 'Peaceful snow and twinkling lights',
    backgroundColor: '#E3F2FD',
    ambientEffects: ['snowflakes', 'sparkles'],
  },
  {
    id: 'cherry_blossom',
    name: 'Cherry Blossom',
    description: 'Delicate pink petals everywhere',
    backgroundColor: '#FCE4EC',
    ambientEffects: ['cherry_petals', 'soft_wind'],
  },
  {
    id: 'moonlit_garden',
    name: 'Moonlit Garden',
    description: 'Serene nighttime atmosphere',
    backgroundColor: '#E8EAF6',
    ambientEffects: ['stars', 'moon_glow'],
  },
];

/**
 * Daily activity theme definitions
 * These rotate through to provide gentle suggestions for daily activities
 */
export const DAILY_ACTIVITY_THEMES: Omit<DailyActivityTheme, 'date'>[] = [
  {
    type: 'WateringDay',
    name: 'Watering Day',
    description: 'A perfect day to nurture growing plants with water',
    suggestedAction: 'Water',
  },
  {
    type: 'PlantingDay',
    name: 'Planting Day',
    description: 'Time to sow new seeds and watch them grow',
    suggestedAction: 'PlantSeed',
  },
  {
    type: 'PruningDay',
    name: 'Pruning Day',
    description: 'Clear space for new growth by pruning mature plants',
    suggestedAction: 'Prune',
  },
  {
    type: 'DecorationDay',
    name: 'Decoration Day',
    description: 'Add some charm with decorative items',
    suggestedAction: 'Decorate',
  },
  {
    type: 'MessageDay',
    name: 'Message Day',
    description: 'Share your thoughts with the community',
    suggestedAction: 'StoneNote',
  },
  {
    type: 'FreeDay',
    name: 'Free Day',
    description: 'Do whatever feels right today!',
    suggestedAction: null,
  },
];

export class ThemeVotingSystem {
  private redis: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, value: string) => Promise<void>;
    hset: (key: string, field: string, value: string) => Promise<void>;
    hget: (key: string, field: string) => Promise<string | null>;
    hincrby: (key: string, field: string, increment: number) => Promise<void>;
    hgetall: (key: string) => Promise<Record<string, string>>;
  };
  private postId: string;

  constructor(
    redis: {
      get: (key: string) => Promise<string | null>;
      set: (key: string, value: string) => Promise<void>;
      hset: (key: string, field: string, value: string) => Promise<void>;
      hget: (key: string, field: string) => Promise<string | null>;
      hincrby: (key: string, field: string, increment: number) => Promise<void>;
      hgetall: (key: string) => Promise<Record<string, string>>;
    },
    postId: string
  ) {
    this.redis = redis;
    this.postId = postId;
  }

  /**
   * Start a new voting period for the specified month
   * Selects 3 random theme options from THEME_OPTIONS
   *
   * @param month - Format: 'YYYY-MM'
   * @returns The created voting period
   */
  async startVotingPeriod(month: string): Promise<VotingPeriod> {
    // Select 3 random theme options
    const selectedOptions = this.selectThreeRandomOptions();

    // Calculate voting period dates
    // Voting opens on second-to-last day of month at 00:00 UTC
    // Voting closes on last day of month at 23:59 UTC
    const parts = month.split('-');
    const year = parseInt(parts[0] ?? '0', 10);
    const monthNum = parseInt(parts[1] ?? '0', 10);
    const lastDayOfMonth = new Date(year, monthNum, 0).getDate();
    const secondToLastDay = lastDayOfMonth - 1;

    const startDate = Date.UTC(year, monthNum - 1, secondToLastDay, 0, 0, 0);
    const endDate = Date.UTC(year, monthNum - 1, lastDayOfMonth, 23, 59, 59);

    const votingPeriod: VotingPeriod = {
      month,
      options: selectedOptions,
      startDate,
      endDate,
      isActive: true,
    };

    // Store voting period in Redis
    const key = `theme:${this.postId}:voting:${month}`;
    await this.redis.set(key, JSON.stringify(votingPeriod));

    // Initialize vote counts for each option
    const voteCountsKey = `theme:${this.postId}:vote_counts:${month}`;
    for (const option of selectedOptions) {
      await this.redis.hset(voteCountsKey, option.id, '0');
    }

    return votingPeriod;
  }

  /**
   * Record a player's vote for a theme option
   * Each player can vote exactly once per voting period
   *
   * @param username - Reddit username
   * @param themeId - ID of the theme option to vote for
   * @param month - Format: 'YYYY-MM'
   */
  async vote(username: string, themeId: string, month: string): Promise<void> {
    // Check if voting period exists and is active
    const votingPeriod = await this.getVotingPeriod(month);
    if (!votingPeriod) {
      throw new Error('No active voting period for this month');
    }

    if (!votingPeriod.isActive) {
      throw new Error('Voting period is not active');
    }

    // Check if current time is within voting period
    const now = Date.now();
    if (now < votingPeriod.startDate || now > votingPeriod.endDate) {
      throw new Error('Voting period is not currently open');
    }

    // Verify theme option is valid for this voting period
    const validThemeIds = votingPeriod.options.map((opt) => opt.id);
    if (!validThemeIds.includes(themeId)) {
      throw new Error('Invalid theme option for this voting period');
    }

    // Check if player has already voted
    const userVoteKey = `theme:${this.postId}:votes:${month}:${username}`;
    const existingVote = await this.redis.get(userVoteKey);

    // If player already voted, decrement old vote count
    if (existingVote) {
      const voteCountsKey = `theme:${this.postId}:vote_counts:${month}`;
      await this.redis.hincrby(voteCountsKey, existingVote, -1);
    }

    // Record new vote
    await this.redis.set(userVoteKey, themeId);

    // Increment vote count for selected theme
    const voteCountsKey = `theme:${this.postId}:vote_counts:${month}`;
    await this.redis.hincrby(voteCountsKey, themeId, 1);
  }

  /**
   * Get the voting period for a specific month
   *
   * @param month - Format: 'YYYY-MM'
   * @returns The voting period or null if not found
   */
  async getVotingPeriod(month: string): Promise<VotingPeriod | null> {
    const key = `theme:${this.postId}:voting:${month}`;
    const data = await this.redis.get(key);

    if (!data) {
      return null;
    }

    return JSON.parse(data);
  }

  /**
   * Get the vote count for a specific theme option
   *
   * @param month - Format: 'YYYY-MM'
   * @param themeId - ID of the theme option
   * @returns The vote count
   */
  async getVoteCount(month: string, themeId: string): Promise<number> {
    const voteCountsKey = `theme:${this.postId}:vote_counts:${month}`;
    const count = await this.redis.hget(voteCountsKey, themeId);

    return count ? parseInt(count, 10) : 0;
  }

  /**
   * Close voting for a month and determine the winning theme
   * Returns the theme option with the most votes
   * In case of a tie, returns the first option alphabetically by ID
   *
   * @param month - Format: 'YYYY-MM'
   * @returns The winning theme option
   */
  async closeVoting(month: string): Promise<ThemeOption> {
    const votingPeriod = await this.getVotingPeriod(month);
    if (!votingPeriod) {
      throw new Error('No voting period found for this month');
    }

    // Mark voting period as inactive
    votingPeriod.isActive = false;
    const key = `theme:${this.postId}:voting:${month}`;
    await this.redis.set(key, JSON.stringify(votingPeriod));

    // Get vote counts for all options
    const voteCountsKey = `theme:${this.postId}:vote_counts:${month}`;
    const voteCounts = await this.redis.hgetall(voteCountsKey);

    // Find the theme with the most votes
    let winningThemeId: string | null = null;
    let maxVotes = -1;

    for (const [themeId, countStr] of Object.entries(voteCounts)) {
      const count = parseInt(countStr as string, 10);
      if (
        count > maxVotes ||
        (count === maxVotes && (!winningThemeId || themeId < winningThemeId))
      ) {
        maxVotes = count;
        winningThemeId = themeId;
      }
    }

    // If no votes were cast, select the first option alphabetically
    if (!winningThemeId) {
      const sortedOptions = [...votingPeriod.options].sort((a, b) =>
        a.id.localeCompare(b.id)
      );
      winningThemeId =
        sortedOptions[0]?.id ?? votingPeriod.options[0]?.id ?? '';
    }

    // Find the winning theme option
    const winningTheme = votingPeriod.options.find(
      (opt) => opt.id === winningThemeId
    );

    if (!winningTheme) {
      throw new Error('Winning theme not found in voting period options');
    }

    return winningTheme;
  }

  /**
   * Select 3 random theme options from THEME_OPTIONS
   * Ensures no duplicates
   *
   * @returns Array of 3 theme options
   */
  private selectThreeRandomOptions(): ThemeOption[] {
    const shuffled = [...THEME_OPTIONS].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, 3);
  }

  /**
   * Apply a theme to the garden
   * Converts ThemeOption to SeasonalTheme and stores it
   *
   * @param themeOption - The theme option to apply
   * @param stateManager - StateManager instance to persist theme
   */
  async applyTheme(
    themeOption: ThemeOption,
    stateManager: { setTheme: (theme: SeasonalTheme) => Promise<void> }
  ): Promise<void> {
    const theme: SeasonalTheme = {
      name: themeOption.name,
      startDate: Date.now(),
      backgroundColor: themeOption.backgroundColor,
      ambientEffects: themeOption.ambientEffects,
    };

    await stateManager.setTheme(theme);
  }

  /**
   * Get the month string for a given date
   * Format: 'YYYY-MM'
   *
   * @param date - Date object or timestamp
   * @returns Month string
   */
  static getMonthString(date: Date | number): string {
    const d = typeof date === 'number' ? new Date(date) : date;
    const year = d.getUTCFullYear();
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
  }

  /**
   * Check if it's time to start voting for next month
   * Voting should start on the second-to-last day of the month
   *
   * @param now - Current timestamp
   * @returns True if voting should start
   */
  static shouldStartVoting(now: number = Date.now()): boolean {
    const date = new Date(now);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const day = date.getUTCDate();

    // Get last day of current month (using UTC)
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const secondToLastDay = lastDay - 1;

    return day === secondToLastDay;
  }

  /**
   * Check if it's time to close voting and apply new theme
   * Theme should be applied on the first day of the new month at 00:00 UTC
   *
   * @param now - Current timestamp
   * @returns True if theme should be applied
   */
  static shouldApplyTheme(now: number = Date.now()): boolean {
    const date = new Date(now);
    const day = date.getUTCDate();

    return day === 1;
  }

  /**
   * Get the daily activity theme for a specific date
   * Rotates through DAILY_ACTIVITY_THEMES based on day of year
   * This is informational only and does not restrict player actions
   *
   * @param date - Date to get theme for (defaults to current date)
   * @returns The daily activity theme for the date
   */
  static getDailyActivityTheme(
    date: Date | number = Date.now()
  ): DailyActivityTheme {
    const d = typeof date === 'number' ? new Date(date) : date;

    // Calculate day of year (0-365)
    const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 0));
    const diff = d.getTime() - start.getTime();
    const oneDay = 1000 * 60 * 60 * 24;
    const dayOfYear = Math.floor(diff / oneDay);

    // Rotate through themes based on day of year
    const themeIndex = dayOfYear % DAILY_ACTIVITY_THEMES.length;
    const themeTemplate = DAILY_ACTIVITY_THEMES[themeIndex];

    if (!themeTemplate) {
      // Fallback to FreeDay if something goes wrong
      return {
        type: 'FreeDay',
        name: 'Free Day',
        description: 'Do whatever feels right today!',
        suggestedAction: null,
        date: this.formatDate(d),
      };
    }

    // Format date as YYYY-MM-DD
    const dateStr = this.formatDate(d);

    return {
      type: themeTemplate.type,
      name: themeTemplate.name,
      description: themeTemplate.description,
      suggestedAction: themeTemplate.suggestedAction,
      date: dateStr,
    };
  }

  /**
   * Format a date as YYYY-MM-DD
   * @param d - Date to format
   * @returns Formatted date string
   */
  private static formatDate(d: Date): string {
    const year = d.getUTCFullYear();
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Get the daily activity theme type for a specific date
   * Convenience method that returns just the type
   *
   * @param date - Date to get theme type for (defaults to current date)
   * @returns The daily activity theme type
   */
  static getDailyActivityThemeType(
    date: Date | number = Date.now()
  ): DailyActivityThemeType {
    return this.getDailyActivityTheme(date).type;
  }
}
