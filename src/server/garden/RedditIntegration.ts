/**
 * RedditIntegration - Bridges Devvit platform with garden game logic
 * Handles Reddit authentication, comment monitoring, and stone note commands
 */

import type { ActionManager } from './ActionManager';
import type { StateManager } from './StateManager';
import type { WeeklySummary, MonthlySummary } from './types';

/**
 * Reddit context from Devvit
 */
export interface RedditContext {
  postId: string;
  subredditName: string;
  username: string;
}

/**
 * Parsed stone note command from Reddit comment
 */
export interface StoneNoteCommand {
  username: string;
  message: string;
  commentId: string;
  timestamp: number;
}

/**
 * RedditIntegration class manages Reddit-specific functionality
 */
export class RedditIntegration {
  private actionManager: ActionManager;
  private stateManager: StateManager;
  private monitoredPosts: Set<string> = new Set();

  constructor(actionManager: ActionManager, stateManager: StateManager) {
    this.actionManager = actionManager;
    this.stateManager = stateManager;
  }

  /**
   * Authenticates a user using Devvit's Reddit authentication
   * @param context - Reddit context from Devvit
   * @returns The authenticated username
   */
  async authenticateUser(context: RedditContext): Promise<string> {
    // In Devvit, authentication is handled by the platform
    // The username is already provided in the context
    if (!context.username || context.username === 'anonymous') {
      throw new Error('User must be logged in to interact with the garden');
    }

    return context.username;
  }

  /**
   * Parses a Reddit comment for stone note command
   * Format: !note "message"
   * @param comment - The comment body text
   * @param username - The comment author's username
   * @param commentId - The Reddit comment ID
   * @returns Parsed command or null if not a valid stone note command
   */
  parseStoneNoteCommand(
    comment: string,
    username: string,
    commentId: string
  ): StoneNoteCommand | null {
    // Regex pattern: !note "message" where message is 1-100 characters
    const regex = /!note\s+"([^"]{1,100})"/;
    const match = comment.match(regex);

    if (!match || !match[1]) {
      return null;
    }

    const message = match[1];

    return {
      username,
      message,
      commentId,
      timestamp: Date.now(),
    };
  }

  /**
   * Monitors comments on a post for stone note commands
   * This should be called from Devvit's onCommentCreate trigger
   * @param postId - The post ID to monitor
   * @param comment - The comment body
   * @param username - The comment author
   * @param commentId - The comment ID
   */
  async monitorComments(
    postId: string,
    comment: string,
    username: string,
    commentId: string
  ): Promise<void> {
    // Mark this post as monitored
    this.monitoredPosts.add(postId);

    // Parse the comment for stone note command
    const command = this.parseStoneNoteCommand(comment, username, commentId);

    if (!command) {
      // Not a stone note command, ignore
      return;
    }

    // Process the stone note through ActionManager
    try {
      const result = await this.actionManager.processAction({
        username: command.username,
        actionType: 'StoneNote',
        x: 0, // Stone notes don't use coordinates
        y: 0,
        data: command.message,
        timestamp: command.timestamp,
      });

      if (!result.success) {
        console.error(
          `Failed to create stone note for user ${username}: ${result.message}`
        );
      }
    } catch (error) {
      console.error(
        `Error processing stone note command from ${username}:`,
        error
      );
    }
  }

  /**
   * Checks if a post is being monitored for comments
   * @param postId - The post ID to check
   * @returns True if the post is being monitored
   */
  isMonitoring(postId: string): boolean {
    return this.monitoredPosts.has(postId);
  }

  /**
   * Stops monitoring a post for comments
   * @param postId - The post ID to stop monitoring
   */
  stopMonitoring(postId: string): void {
    this.monitoredPosts.delete(postId);
  }

  /**
   * Creates a weekly summary post
   * @param postId - The garden post ID
   */
  async createWeeklySummary(postId: string): Promise<void> {
    try {
      // Generate summary data
      const summary = await this.stateManager.generateWeeklySummary();

      // Format the summary as a Reddit post
      const summaryText = this.formatWeeklySummary(summary);

      // Log the summary (in production, this would create an actual Reddit post)
      console.log(`Weekly Summary for post ${postId}:`);
      console.log(summaryText);

      // TODO: In production, use Devvit API to create actual Reddit post
      // await reddit.submitPost({
      //   subredditName: context.subredditName,
      //   title: '🌱 Weekly Garden Summary',
      //   text: summaryText,
      // });
    } catch (error) {
      console.error('Error creating weekly summary:', error);
      throw error;
    }
  }

  /**
   * Creates a monthly summary post
   * @param postId - The garden post ID
   */
  async createMonthlySummary(postId: string): Promise<void> {
    try {
      // Generate summary data
      const summary = await this.stateManager.generateMonthlySummary();

      // Format the summary as a Reddit post
      const summaryText = this.formatMonthlySummary(summary);

      // Log the summary (in production, this would create an actual Reddit post)
      console.log(`Monthly Summary for post ${postId}:`);
      console.log(summaryText);

      // TODO: In production, use Devvit API to create actual Reddit post
      // await reddit.submitPost({
      //   subredditName: context.subredditName,
      //   title: '🌸 Monthly Garden Summary',
      //   text: summaryText,
      // });
    } catch (error) {
      console.error('Error creating monthly summary:', error);
      throw error;
    }
  }

  /**
   * Format weekly summary as Reddit post text
   */
  private formatWeeklySummary(summary: WeeklySummary): string {
    const startDate = new Date(summary.period.start).toUTCString();
    const endDate = new Date(summary.period.end).toUTCString();

    let text = '# 🌱 Weekly Garden Summary\n\n';
    text += `**Period:** ${startDate} to ${endDate}\n\n`;
    text += `**Total Actions:** ${summary.totalActions}\n\n`;
    text += `**Most Active Gardener:** u/${summary.mostActivePlayer}\n\n`;
    text += '## Notable Changes\n\n';

    for (const change of summary.notableChanges) {
      text += `- ${change}\n`;
    }

    text += '\n---\n\n';
    text += 'Keep tending the garden! 🌻\n';

    return text;
  }

  /**
   * Format monthly summary as Reddit post text
   */
  private formatMonthlySummary(summary: MonthlySummary): string {
    const startDate = new Date(summary.period.start).toUTCString();
    const endDate = new Date(summary.period.end).toUTCString();

    let text = '# 🌸 Monthly Garden Summary\n\n';
    text += `**Period:** ${startDate} to ${endDate}\n\n`;
    text += `**Total Actions:** ${summary.totalActions}\n\n`;
    text += '## Most Active Gardeners\n\n';

    for (let i = 0; i < summary.mostActivePlayers.length; i++) {
      text += `${i + 1}. u/${summary.mostActivePlayers[i]}\n`;
    }

    text += '\n## Milestones Achieved\n\n';

    if (summary.milestones.length > 0) {
      for (const milestone of summary.milestones) {
        text += `- ${milestone}\n`;
      }
    } else {
      text += 'No major milestones this month, but every action counts!\n';
    }

    text += `\n**Current Theme:** ${summary.currentTheme}\n\n`;
    text += '---\n\n';
    text += 'Thank you for making our garden beautiful! 🌺\n';

    return text;
  }

  /**
   * Creates a voting post for theme selection (placeholder for future implementation)
   * @param postId - The garden post ID
   */
  async createVotingPost(postId: string): Promise<void> {
    // TODO: Implement voting post creation
    // This will be implemented in a future task
    console.log(`Voting post for ${postId} - not yet implemented`);
  }

  /**
   * Creates a theme announcement post (placeholder for future implementation)
   * @param postId - The garden post ID
   * @param themeName - The winning theme name
   */
  async createThemeAnnouncementPost(
    postId: string,
    themeName: string
  ): Promise<void> {
    // TODO: Implement theme announcement post creation
    // This will be implemented in a future task
    console.log(
      `Theme announcement for ${postId}: ${themeName} - not yet implemented`
    );
  }

  /**
   * Creates a weekly challenge announcement post
   * @param postId - The garden post ID
   */
  async createChallengeAnnouncementPost(postId: string): Promise<void> {
    try {
      // Get the current challenge
      const challenge = await this.stateManager.getCurrentChallenge();

      if (!challenge) {
        console.error('No active challenge to announce');
        return;
      }

      // Format the challenge as a Reddit post
      const challengeText = this.formatChallengeAnnouncement(challenge);

      // Log the announcement (in production, this would create an actual Reddit post)
      console.log(`Weekly Challenge Announcement for post ${postId}:`);
      console.log(challengeText);

      // TODO: In production, use Devvit API to create actual Reddit post
      // await reddit.submitPost({
      //   subredditName: context.subredditName,
      //   title: `🎯 New Weekly Challenge: ${challenge.name}`,
      //   text: challengeText,
      // });
    } catch (error) {
      console.error('Error creating challenge announcement:', error);
      throw error;
    }
  }

  /**
   * Format challenge announcement as Reddit post text
   */
  private formatChallengeAnnouncement(
    challenge: import('./types').WeeklyChallenge
  ): string {
    const startDate = new Date(challenge.startDate).toUTCString();
    const endDate = new Date(challenge.endDate).toUTCString();

    let text = `# 🎯 New Weekly Challenge: ${challenge.name}\n\n`;
    text += `${challenge.description}\n\n`;
    text += `**Goal:** ${challenge.goal} actions\n\n`;
    text += `**Challenge Period:**\n`;
    text += `- Start: ${startDate}\n`;
    text += `- End: ${endDate}\n\n`;
    text += `**Reward:** ${challenge.reward.description}\n\n`;
    text += '---\n\n';
    text += 'Work together as a community to complete this challenge! 🌟\n';
    text += 'Every action counts toward the goal.\n';

    return text;
  }
}
