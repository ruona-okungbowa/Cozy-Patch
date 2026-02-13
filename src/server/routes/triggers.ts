import { Hono } from 'hono';
import type { OnAppInstallRequest, TriggerResponse } from '@devvit/web/shared';
import { context, reddit } from '@devvit/web/server';
import { createPost } from '../core/post';
import { getRedditIntegration } from '../garden/RedditIntegrationSingleton';

export const triggers = new Hono();

triggers.post('/on-app-install', async (c) => {
  try {
    const post = await createPost();
    const input = await c.req.json<OnAppInstallRequest>();

    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `Post created in subreddit ${context.subredditName} with id ${post.id} (trigger: ${input.type})`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<TriggerResponse>(
      {
        status: 'error',
        message: 'Failed to create post',
      },
      400
    );
  }
});

triggers.post('/on-comment-create', async (c) => {
  try {
    const input = await c.req.json<{
      type: string;
      postId?: string;
      commentId?: string;
      authorId?: string;
    }>();

    // Get comment details from the request
    const postId = input.postId || context.postId;
    const commentId = input.commentId;

    if (!postId || !commentId) {
      console.error('Missing postId or commentId in comment create trigger');
      return c.json<TriggerResponse>(
        {
          status: 'error',
          message: 'Missing required comment information',
        },
        400
      );
    }

    // Get the comment from Reddit API
    const comment = await reddit.getCommentById(commentId as `t1_${string}`);
    if (!comment) {
      console.error(`Comment ${commentId} not found`);
      return c.json<TriggerResponse>(
        {
          status: 'error',
          message: 'Comment not found',
        },
        404
      );
    }

    const commentBody = comment.body;
    const username = (await comment.authorName) ?? '';

    if (!username || username === '[deleted]') {
      console.error('Comment author not found');
      return c.json<TriggerResponse>(
        {
          status: 'error',
          message: 'Comment author not found',
        },
        400
      );
    }

    // Get the RedditIntegration singleton and process the comment
    const redditIntegration = getRedditIntegration();
    await redditIntegration.monitorComments(
      postId,
      commentBody,
      username,
      commentId
    );

    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `Comment processed for post ${postId}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error processing comment: ${error}`);
    return c.json<TriggerResponse>(
      {
        status: 'error',
        message: 'Failed to process comment',
      },
      500
    );
  }
});
