/**
 * Unit tests for RedditIntegration class
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RedditIntegration } from './RedditIntegration';
import type { RedditContext } from './RedditIntegration';
import type { ActionManager } from './ActionManager';
import type { StateManager } from './StateManager';
import type { ActionResult } from './types';

describe('RedditIntegration', () => {
  let redditIntegration: RedditIntegration;
  let mockActionManager: ActionManager;
  let mockStateManager: StateManager;

  beforeEach(() => {
    // Create mock ActionManager
    mockActionManager = {
      processAction: vi.fn(),
    } as unknown as ActionManager;

    // Create mock StateManager
    mockStateManager = {
      generateWeeklySummary: vi.fn().mockResolvedValue({
        period: {
          start: Date.now() - 7 * 24 * 60 * 60 * 1000,
          end: Date.now(),
        },
        totalActions: 10,
        mostActivePlayer: 'testuser',
        notableChanges: ['Test change'],
        timestamp: Date.now(),
      }),
      generateMonthlySummary: vi.fn().mockResolvedValue({
        period: {
          start: Date.now() - 30 * 24 * 60 * 60 * 1000,
          end: Date.now(),
        },
        totalActions: 50,
        mostActivePlayers: ['player1', 'player2', 'player3'],
        milestones: ['Test milestone'],
        currentTheme: 'Spring',
        timestamp: Date.now(),
      }),
    } as unknown as StateManager;

    redditIntegration = new RedditIntegration(
      mockActionManager,
      mockStateManager
    );
  });

  describe('authenticateUser', () => {
    it('should return username from valid context', async () => {
      const context: RedditContext = {
        postId: 'test-post',
        subredditName: 'test-sub',
        username: 'testuser',
      };

      const username = await redditIntegration.authenticateUser(context);
      expect(username).toBe('testuser');
    });

    it('should throw error for anonymous user', async () => {
      const context: RedditContext = {
        postId: 'test-post',
        subredditName: 'test-sub',
        username: 'anonymous',
      };

      await expect(redditIntegration.authenticateUser(context)).rejects.toThrow(
        'User must be logged in to interact with the garden'
      );
    });

    it('should throw error for empty username', async () => {
      const context: RedditContext = {
        postId: 'test-post',
        subredditName: 'test-sub',
        username: '',
      };

      await expect(redditIntegration.authenticateUser(context)).rejects.toThrow(
        'User must be logged in to interact with the garden'
      );
    });
  });

  describe('parseStoneNoteCommand', () => {
    it('should parse valid stone note command', () => {
      const comment = '!note "Hello, garden!"';
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).not.toBeNull();
      expect(result?.username).toBe('testuser');
      expect(result?.message).toBe('Hello, garden!');
      expect(result?.commentId).toBe('comment123');
      expect(result?.timestamp).toBeGreaterThan(0);
    });

    it('should parse stone note with maximum length (100 chars)', () => {
      const message = 'a'.repeat(100);
      const comment = `!note "${message}"`;
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).not.toBeNull();
      expect(result?.message).toBe(message);
      expect(result?.message.length).toBe(100);
    });

    it('should return null for message over 100 characters', () => {
      const message = 'a'.repeat(101);
      const comment = `!note "${message}"`;
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).toBeNull();
    });

    it('should return null for message under 1 character', () => {
      const comment = '!note ""';
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).toBeNull();
    });

    it('should return null for invalid format (no quotes)', () => {
      const comment = '!note Hello, garden!';
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).toBeNull();
    });

    it('should return null for invalid format (missing !note)', () => {
      const comment = '"Hello, garden!"';
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).toBeNull();
    });

    it('should return null for regular comment', () => {
      const comment = 'This is just a regular comment';
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).toBeNull();
    });

    it('should handle stone note with special characters', () => {
      const comment = '!note "Hello! 🌻 How are you?"';
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).not.toBeNull();
      expect(result?.message).toBe('Hello! 🌻 How are you?');
    });

    it('should handle stone note with extra whitespace', () => {
      const comment = '!note   "Hello, garden!"';
      const result = redditIntegration.parseStoneNoteCommand(
        comment,
        'testuser',
        'comment123'
      );

      expect(result).not.toBeNull();
      expect(result?.message).toBe('Hello, garden!');
    });
  });

  describe('monitorComments', () => {
    it('should process valid stone note command', async () => {
      const mockResult: ActionResult = {
        success: true,
        message: 'Stone note created',
        actionsRemaining: 2,
      };

      vi.mocked(mockActionManager.processAction).mockResolvedValue(mockResult);

      await redditIntegration.monitorComments(
        'post123',
        '!note "Test message"',
        'testuser',
        'comment123'
      );

      expect(mockActionManager.processAction).toHaveBeenCalledWith({
        username: 'testuser',
        actionType: 'StoneNote',
        x: 0,
        y: 0,
        data: 'Test message',
        timestamp: expect.any(Number),
      });
    });

    it('should ignore non-stone-note comments', async () => {
      await redditIntegration.monitorComments(
        'post123',
        'Just a regular comment',
        'testuser',
        'comment123'
      );

      expect(mockActionManager.processAction).not.toHaveBeenCalled();
    });

    it('should handle action manager errors gracefully', async () => {
      vi.mocked(mockActionManager.processAction).mockRejectedValue(
        new Error('Action failed')
      );

      // Should not throw
      await expect(
        redditIntegration.monitorComments(
          'post123',
          '!note "Test message"',
          'testuser',
          'comment123'
        )
      ).resolves.not.toThrow();
    });

    it('should handle action manager rejection', async () => {
      const mockResult: ActionResult = {
        success: false,
        message: 'No actions remaining',
      };

      vi.mocked(mockActionManager.processAction).mockResolvedValue(mockResult);

      // Should not throw
      await expect(
        redditIntegration.monitorComments(
          'post123',
          '!note "Test message"',
          'testuser',
          'comment123'
        )
      ).resolves.not.toThrow();
    });

    it('should mark post as monitored', async () => {
      await redditIntegration.monitorComments(
        'post123',
        'Regular comment',
        'testuser',
        'comment123'
      );

      expect(redditIntegration.isMonitoring('post123')).toBe(true);
    });
  });

  describe('monitoring state', () => {
    it('should track monitored posts', async () => {
      expect(redditIntegration.isMonitoring('post123')).toBe(false);

      await redditIntegration.monitorComments(
        'post123',
        'Comment',
        'user',
        'comment1'
      );

      expect(redditIntegration.isMonitoring('post123')).toBe(true);
    });

    it('should stop monitoring when requested', async () => {
      await redditIntegration.monitorComments(
        'post123',
        'Comment',
        'user',
        'comment1'
      );

      expect(redditIntegration.isMonitoring('post123')).toBe(true);

      redditIntegration.stopMonitoring('post123');

      expect(redditIntegration.isMonitoring('post123')).toBe(false);
    });

    it('should handle multiple monitored posts', async () => {
      await redditIntegration.monitorComments(
        'post1',
        'Comment',
        'user',
        'comment1'
      );
      await redditIntegration.monitorComments(
        'post2',
        'Comment',
        'user',
        'comment2'
      );

      expect(redditIntegration.isMonitoring('post1')).toBe(true);
      expect(redditIntegration.isMonitoring('post2')).toBe(true);

      redditIntegration.stopMonitoring('post1');

      expect(redditIntegration.isMonitoring('post1')).toBe(false);
      expect(redditIntegration.isMonitoring('post2')).toBe(true);
    });
  });

  describe('placeholder methods', () => {
    it('should have createWeeklySummary method', async () => {
      await expect(
        redditIntegration.createWeeklySummary('post123')
      ).resolves.not.toThrow();
    });

    it('should have createMonthlySummary method', async () => {
      await expect(
        redditIntegration.createMonthlySummary('post123')
      ).resolves.not.toThrow();
    });

    it('should have createVotingPost method', async () => {
      await expect(
        redditIntegration.createVotingPost('post123')
      ).resolves.not.toThrow();
    });

    it('should have createThemeAnnouncementPost method', async () => {
      await expect(
        redditIntegration.createThemeAnnouncementPost('post123', 'Spring')
      ).resolves.not.toThrow();
    });
  });
});
