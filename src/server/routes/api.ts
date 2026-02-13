import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type {
  InitResponse,
  LeaderboardResponse,
  ScoreSubmitRequest,
  ScoreSubmitResponse,
  StateUpsertRequest,
  StoredState,
} from '../../shared/api';
import {
  getActionManager,
  getGardenSystem,
  getStateManager,
  setPostId,
} from '../garden/ActionManagerSingleton';
import type {
  ActionRequest,
  ActionResult,
  GardenState,
  Cell,
  PlayerActionState,
  PlayerStats,
  DailyActivityTheme,
} from '../garden/types';
import { ThemeVotingSystem } from '../garden/ThemeVotingSystem';

type ErrorResponse = {
  status: 'error';
  message: string;
};

type SimpleErrorResponse = {
  error: string;
};

export const api = new Hono();

const stateKey = (postId: string, username: string) =>
  `state:${postId}:${username}`;

const leaderboardKey = (postId: string) => `lb:${postId}`;

const getUsername = async (): Promise<string> => {
  const username = await reddit.getCurrentUsername();
  return username ?? 'anonymous';
};

api.get('/init', async (c) => {
  const { postId } = context;

  if (!postId) {
    console.error('API Init Error: postId not found in devvit context');
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required but missing from context',
      },
      400
    );
  }

  try {
    const username = await reddit.getCurrentUsername();
    const currentUsername = username ?? 'anonymous';

    let snoovatarUrl = '';
    if (username && context.userId) {
      const user = await reddit.getUserById(context.userId);
      if (user) {
        snoovatarUrl = (await user.getSnoovatarUrl()) ?? '';
      }
    }

    const redisKey = `${postId}:${currentUsername}`;
    const previousTime = await redis.get(redisKey);

    return c.json<InitResponse>({
      type: 'init',
      postId: postId,
      username: currentUsername,
      snoovatarUrl: snoovatarUrl,
      previousTime: previousTime ?? '',
    });
  } catch (error) {
    console.error(`API Init Error for post ${postId}:`, error);
    let errorMessage = 'Unknown error during initialization';
    if (error instanceof Error) {
      errorMessage = `Initialization failed: ${error.message}`;
    }
    return c.json<ErrorResponse>(
      { status: 'error', message: errorMessage },
      400
    );
  }
});

// # DEMO SAMPLE: State + Score + Leaderboard using Redis
// ##########################################################################

api.get('/state', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    const key = stateKey(postId, username);
    const json = await redis.get(key);
    if (!json) {
      return c.json<SimpleErrorResponse>({ error: 'No state found' }, 404);
    }

    return c.json<StoredState>(JSON.parse(json));
  } catch (error) {
    console.error('GET /api/state error:', error);
    return c.json<SimpleErrorResponse>({ error: 'Failed to fetch state' }, 500);
  }
});

api.post('/state', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: StateUpsertRequest;
    try {
      body = await c.req.json<StateUpsertRequest>();
    } catch (error) {
      console.error('Invalid JSON body for state', error);
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { level, data } = body ?? {};
    if (level !== undefined && typeof level !== 'number') {
      return c.json<SimpleErrorResponse>(
        { error: 'level must be a number' },
        400
      );
    }
    if (data !== undefined && (typeof data !== 'object' || data === null)) {
      return c.json<SimpleErrorResponse>(
        { error: 'data must be an object' },
        400
      );
    }

    const key = stateKey(postId, username);
    const prevRaw = await redis.get(key);
    const prev = (prevRaw ? JSON.parse(prevRaw) : {}) as Partial<StoredState>;

    const next: StoredState = {
      username,
      updatedAt: Date.now(),
      ...(typeof level === 'number'
        ? { level }
        : prev.level !== undefined
          ? { level: prev.level }
          : {}),
      ...(data !== undefined
        ? { data }
        : prev.data !== undefined
          ? { data: prev.data }
          : {}),
      ...(prev.bestScore !== undefined ? { bestScore: prev.bestScore } : {}),
    };

    await redis.set(key, JSON.stringify(next));
    return c.json<StoredState>(next);
  } catch (error) {
    console.error('POST /api/state error:', error);
    return c.json<SimpleErrorResponse>({ error: 'Failed to save state' }, 500);
  }
});

api.post('/score', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: ScoreSubmitRequest;
    try {
      body = await c.req.json<ScoreSubmitRequest>();
    } catch (error) {
      console.error('Invalid JSON body for score', error);
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { score } = body ?? {};
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      return c.json<SimpleErrorResponse>(
        { error: 'score must be a finite number' },
        400
      );
    }

    const sanitized = Math.max(0, Math.min(score, 1_000_000_000));
    const lbKey = leaderboardKey(postId);

    const existing = await redis.zScore(lbKey, username);
    const best =
      existing !== undefined && existing !== null
        ? Math.max(Number(existing), sanitized)
        : sanitized;

    await redis.zAdd(lbKey, { score: best, member: username });

    const sKey = stateKey(postId, username);
    const prevRaw = await redis.get(sKey);
    const prev = (prevRaw ? JSON.parse(prevRaw) : {}) as Partial<StoredState>;

    const next: StoredState = {
      username,
      updatedAt: Date.now(),
      ...(prev.level !== undefined ? { level: prev.level } : {}),
      ...(prev.data !== undefined ? { data: prev.data } : {}),
      bestScore: best,
    };

    await redis.set(sKey, JSON.stringify(next));

    return c.json<ScoreSubmitResponse>({
      username,
      score: best,
      updatedAt: next.updatedAt,
    });
  } catch (error) {
    console.error('POST /api/score error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to submit score' },
      500
    );
  }
});

api.get('/leaderboard', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    const limitParam = Number(c.req.query('limit') ?? 10);
    const limit = Number.isFinite(limitParam)
      ? Math.max(1, Math.min(limitParam, 100))
      : 10;

    const lbKey = leaderboardKey(postId);
    const entries = await redis.zRange(lbKey, 0, limit - 1);

    const top = entries.map((entry, index) => ({
      rank: index + 1,
      username: entry.member,
      score: Number(entry.score ?? 0),
    }));

    const ascRank = await redis.zRank(lbKey, username);
    const total = Number((await redis.zCard(lbKey)) ?? 0);
    const meRank0 =
      ascRank !== null && ascRank !== undefined && total
        ? total - 1 - Number(ascRank)
        : ascRank;

    const me =
      meRank0 !== undefined && meRank0 !== null
        ? {
            rank: Number(meRank0) + 1,
            username,
            score: Number((await redis.zScore(lbKey, username)) ?? 0),
          }
        : null;

    return c.json<LeaderboardResponse>({
      top,
      me,
      totalPlayers: total,
      generatedAt: Date.now(),
    });
  } catch (error) {
    console.error('GET /api/leaderboard error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch leaderboard' },
      500
    );
  }
});

// # GARDEN API ENDPOINTS
// ##########################################################################

/**
 * GET /api/garden/state
 * Returns the complete garden state including grid, zones, and theme
 */
api.get('/garden/state', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    setPostId(postId);
    const stateManager = getStateManager();
    const state = await stateManager.getGardenState();

    if (!state) {
      return c.json<SimpleErrorResponse>(
        { error: 'Garden state not initialized' },
        404
      );
    }

    return c.json<GardenState>(state);
  } catch (error) {
    console.error('GET /api/garden/state error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch garden state' },
      500
    );
  }
});

/**
 * GET /api/garden/cell/:x/:y
 * Returns a specific cell from the garden grid
 */
api.get('/garden/cell/:x/:y', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const x = parseInt(c.req.param('x'));
    const y = parseInt(c.req.param('y'));

    if (isNaN(x) || isNaN(y) || x < 0 || x >= 10 || y < 0 || y >= 10) {
      return c.json<SimpleErrorResponse>(
        { error: 'Invalid cell coordinates. Must be between 0 and 14.' },
        400
      );
    }

    setPostId(postId);
    const gardenSystem = getGardenSystem();
    const cell = gardenSystem.getCell(x, y);

    if (!cell) {
      return c.json<SimpleErrorResponse>(
        { error: `Cell not found at (${x}, ${y})` },
        404
      );
    }

    return c.json<Cell>(cell);
  } catch (error) {
    console.error('GET /api/garden/cell/:x/:y error:', error);
    return c.json<SimpleErrorResponse>({ error: 'Failed to fetch cell' }, 500);
  }
});

/**
 * POST /api/action/water
 * Performs a water action on a plant
 */
api.post('/action/water', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: { x: number; y: number };
    try {
      body = await c.req.json<{ x: number; y: number }>();
    } catch (error) {
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { x, y } = body;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      x < 0 ||
      x >= 10 ||
      y < 0 ||
      y >= 10
    ) {
      return c.json<SimpleErrorResponse>(
        { error: 'Invalid coordinates. Must be numbers between 0 and 14.' },
        400
      );
    }

    setPostId(postId);
    const actionManager = getActionManager();

    const request: ActionRequest = {
      username,
      actionType: 'Water',
      x,
      y,
      timestamp: Date.now(),
    };

    const result = await actionManager.processAction(request);
    return c.json<ActionResult>(result, result.success ? 200 : 400);
  } catch (error) {
    console.error('POST /api/action/water error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to process water action' },
      500
    );
  }
});

/**
 * POST /api/action/plant
 * Performs a plant seed action
 */
api.post('/action/plant', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: { x: number; y: number; plantType: string };
    try {
      body = await c.req.json<{ x: number; y: number; plantType: string }>();
    } catch (error) {
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { x, y, plantType } = body;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      x < 0 ||
      x >= 10 ||
      y < 0 ||
      y >= 10
    ) {
      return c.json<SimpleErrorResponse>(
        { error: 'Invalid coordinates. Must be numbers between 0 and 14.' },
        400
      );
    }

    if (typeof plantType !== 'string' || !plantType) {
      return c.json<SimpleErrorResponse>(
        { error: 'Plant type must be specified' },
        400
      );
    }

    setPostId(postId);
    const actionManager = getActionManager();

    const request: ActionRequest = {
      username,
      actionType: 'PlantSeed',
      x,
      y,
      data: plantType,
      timestamp: Date.now(),
    };

    const result = await actionManager.processAction(request);
    return c.json<ActionResult>(result, result.success ? 200 : 400);
  } catch (error) {
    console.error('POST /api/action/plant error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to process plant action' },
      500
    );
  }
});

/**
 * POST /api/action/prune
 * Performs a prune action on a mature plant
 */
api.post('/action/prune', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: { x: number; y: number };
    try {
      body = await c.req.json<{ x: number; y: number }>();
    } catch (error) {
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { x, y } = body;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      x < 0 ||
      x >= 10 ||
      y < 0 ||
      y >= 10
    ) {
      return c.json<SimpleErrorResponse>(
        { error: 'Invalid coordinates. Must be numbers between 0 and 14.' },
        400
      );
    }

    setPostId(postId);
    const actionManager = getActionManager();

    const request: ActionRequest = {
      username,
      actionType: 'Prune',
      x,
      y,
      timestamp: Date.now(),
    };

    const result = await actionManager.processAction(request);
    return c.json<ActionResult>(result, result.success ? 200 : 400);
  } catch (error) {
    console.error('POST /api/action/prune error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to process prune action' },
      500
    );
  }
});

/**
 * POST /api/action/decorate
 * Performs a decorate action
 */
api.post('/action/decorate', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: { x: number; y: number; decorationType: string };
    try {
      body = await c.req.json<{
        x: number;
        y: number;
        decorationType: string;
      }>();
    } catch (error) {
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { x, y, decorationType } = body;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      x < 0 ||
      x >= 10 ||
      y < 0 ||
      y >= 10
    ) {
      return c.json<SimpleErrorResponse>(
        { error: 'Invalid coordinates. Must be numbers between 0 and 14.' },
        400
      );
    }

    if (typeof decorationType !== 'string' || !decorationType) {
      return c.json<SimpleErrorResponse>(
        { error: 'Decoration type must be specified' },
        400
      );
    }

    setPostId(postId);
    const actionManager = getActionManager();

    const request: ActionRequest = {
      username,
      actionType: 'Decorate',
      x,
      y,
      data: decorationType,
      timestamp: Date.now(),
    };

    const result = await actionManager.processAction(request);
    return c.json<ActionResult>(result, result.success ? 200 : 400);
  } catch (error) {
    console.error('POST /api/action/decorate error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to process decorate action' },
      500
    );
  }
});

/**
 * POST /api/action/note
 * Creates a stone note in the message garden
 */
api.post('/action/note', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: { x: number; y: number; message: string };
    try {
      body = await c.req.json<{ x: number; y: number; message: string }>();
    } catch (error) {
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { x, y, message } = body;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      x < 0 ||
      x >= 10 ||
      y < 0 ||
      y >= 10
    ) {
      return c.json<SimpleErrorResponse>(
        { error: 'Invalid coordinates. Must be numbers between 0 and 14.' },
        400
      );
    }

    if (typeof message !== 'string' || !message) {
      return c.json<SimpleErrorResponse>(
        { error: 'Message must be specified' },
        400
      );
    }

    setPostId(postId);
    const actionManager = getActionManager();

    const request: ActionRequest = {
      username,
      actionType: 'StoneNote',
      x,
      y,
      data: message,
      timestamp: Date.now(),
    };

    const result = await actionManager.processAction(request);
    return c.json<ActionResult>(result, result.success ? 200 : 400);
  } catch (error) {
    console.error('POST /api/action/note error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to process stone note action' },
      500
    );
  }
});

/**
 * GET /api/player/actions
 * Returns the player's current action state (remaining actions)
 */
api.get('/player/actions', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    setPostId(postId);
    const actionManager = getActionManager();
    const actionState = await actionManager.getPlayerActionState(username);

    return c.json<PlayerActionState>(actionState);
  } catch (error) {
    console.error('GET /api/player/actions error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch player action state' },
      500
    );
  }
});

/**
 * GET /api/player/stats
 * Returns the player's statistics
 */
api.get('/player/stats', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    setPostId(postId);
    const stateManager = getStateManager();
    const stats = await stateManager.getPlayerStats(username);

    return c.json<PlayerStats>(stats);
  } catch (error) {
    console.error('GET /api/player/stats error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch player stats' },
      500
    );
  }
});

/**
 * GET /api/player/unlocks
 * Returns the player's unlocked items
 */
api.get('/player/unlocks', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    setPostId(postId);
    const stateManager = getStateManager();
    const unlocks = await stateManager.getPlayerUnlocks(username);

    return c.json<{ unlocks: string[] }>({ unlocks: Array.from(unlocks) });
  } catch (error) {
    console.error('GET /api/player/unlocks error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch player unlocks' },
      500
    );
  }
});

/**
 * POST /api/player/avatar
 * Sets the player's avatar selection
 */
api.post('/player/avatar', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    let body: { avatarId: string };
    try {
      body = await c.req.json<{ avatarId: string }>();
    } catch (error) {
      return c.json<SimpleErrorResponse>({ error: 'Invalid JSON body' }, 400);
    }

    const { avatarId } = body;
    if (typeof avatarId !== 'string' || !avatarId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Avatar ID must be specified' },
        400
      );
    }

    // Validate avatar ID (should be one of the 3 options)
    const validAvatarIds = ['gardener_1', 'gardener_2', 'gardener_3'];
    if (!validAvatarIds.includes(avatarId)) {
      return c.json<SimpleErrorResponse>(
        {
          error:
            'Invalid avatar ID. Must be one of: gardener_1, gardener_2, gardener_3',
        },
        400
      );
    }

    setPostId(postId);
    const key = `player:${postId}:${username}:avatar`;
    await redis.set(key, avatarId);

    return c.json<{ success: boolean; avatarId: string }>({
      success: true,
      avatarId,
    });
  } catch (error) {
    console.error('POST /api/player/avatar error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to set player avatar' },
      500
    );
  }
});

/**
 * WebSocket endpoint /api/ws
 * Note: Devvit's WebSocket support is limited. This endpoint provides
 * a polling-based fallback for real-time updates.
 *
 * For true WebSocket support, clients should use the polling endpoint
 * at /api/garden/state with a 10-second interval.
 */
api.get('/ws', async (c) => {
  // WebSocket upgrade is not directly supported in Hono/Devvit
  // Clients should use polling via GET /api/garden/state instead
  return c.json<SimpleErrorResponse>(
    {
      error:
        'WebSocket not supported. Use polling via GET /api/garden/state every 10 seconds.',
    },
    501
  );
});

/**
 * GET /api/garden/poll
 * Polling endpoint for clients that can't use WebSocket
 * Returns the current garden state with version number for change detection
 */
api.get('/garden/poll', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    // Optional: Check if client has a version number to compare
    const clientVersion = c.req.query('version');
    const clientVersionNum = clientVersion ? parseInt(clientVersion) : 0;

    setPostId(postId);
    const stateManager = getStateManager();
    const state = await stateManager.getStateForPolling();

    if (!state) {
      return c.json<SimpleErrorResponse>(
        { error: 'Garden state not initialized' },
        404
      );
    }

    // If client version matches server version, return unchanged status
    if (clientVersionNum > 0 && state.version === clientVersionNum) {
      return c.json<{ version: number; changed: boolean }>(
        { version: state.version, changed: false },
        200
      );
    }

    return c.json<GardenState & { changed: boolean }>({
      ...state,
      changed: true,
    });
  } catch (error) {
    console.error('GET /api/garden/poll error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to poll garden state' },
      500
    );
  }
});

// # WEEKLY CHALLENGES API ENDPOINTS
// ##########################################################################

/**
 * GET /api/challenge/current
 * Returns the current active weekly challenge
 */
api.get('/challenge/current', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    setPostId(postId);
    const stateManager = getStateManager();
    const challenge = await stateManager.getCurrentChallenge();

    if (!challenge) {
      return c.json<SimpleErrorResponse>(
        { error: 'No active challenge found' },
        404
      );
    }

    return c.json(challenge);
  } catch (error) {
    console.error('GET /api/challenge/current error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch current challenge' },
      500
    );
  }
});

/**
 * GET /api/challenge/progress
 * Returns the player's progress on the current challenge
 */
api.get('/challenge/progress', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    setPostId(postId);
    const stateManager = getStateManager();
    const progress = await stateManager.getPlayerChallengeProgress(username);

    if (!progress) {
      return c.json<SimpleErrorResponse>(
        { error: 'No active challenge found' },
        404
      );
    }

    return c.json(progress);
  } catch (error) {
    console.error('GET /api/challenge/progress error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch challenge progress' },
      500
    );
  }
});

/**
 * GET /api/challenge/community-progress
 * Returns the community's total progress on the current challenge
 */
api.get('/challenge/community-progress', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    setPostId(postId);
    const stateManager = getStateManager();
    const challenge = await stateManager.getCurrentChallenge();

    if (!challenge) {
      return c.json<SimpleErrorResponse>(
        { error: 'No active challenge found' },
        404
      );
    }

    const progress = await stateManager.getCommunityChallengeProgress();

    return c.json({
      challengeId: challenge.id,
      goal: challenge.goal,
      progress,
      completed: progress >= challenge.goal,
    });
  } catch (error) {
    console.error('GET /api/challenge/community-progress error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch community challenge progress' },
      500
    );
  }
});

/**
 * POST /api/challenge/claim-reward
 * Claims the reward for a completed challenge
 */
api.post('/challenge/claim-reward', async (c) => {
  try {
    const { postId } = context;
    if (!postId) {
      return c.json<SimpleErrorResponse>(
        { error: 'Missing postId in context' },
        400
      );
    }

    const username = await getUsername();
    if (username === 'anonymous') {
      return c.json<SimpleErrorResponse>({ error: 'Login required' }, 401);
    }

    setPostId(postId);
    const stateManager = getStateManager();
    const claimed = await stateManager.claimChallengeReward(username);

    if (!claimed) {
      return c.json<SimpleErrorResponse>(
        {
          error:
            'Unable to claim reward. Challenge may not be completed or reward already claimed.',
        },
        400
      );
    }

    return c.json<{ success: boolean; message: string }>({
      success: true,
      message: 'Challenge reward claimed successfully!',
    });
  } catch (error) {
    console.error('POST /api/challenge/claim-reward error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to claim challenge reward' },
      500
    );
  }
});

// # DAILY ACTIVITY THEME API ENDPOINTS
// ##########################################################################

/**
 * GET /api/theme/daily
 * Returns the daily activity theme for today
 * This is informational only and does not restrict player actions
 */
api.get('/theme/daily', async (c) => {
  try {
    const dailyTheme = ThemeVotingSystem.getDailyActivityTheme();
    return c.json<DailyActivityTheme>(dailyTheme);
  } catch (error) {
    console.error('GET /api/theme/daily error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch daily activity theme' },
      500
    );
  }
});

/**
 * GET /api/theme/daily/:date
 * Returns the daily activity theme for a specific date
 * Date format: YYYY-MM-DD
 * This is informational only and does not restrict player actions
 */
api.get('/theme/daily/:date', async (c) => {
  try {
    const dateParam = c.req.param('date');

    // Validate date format (YYYY-MM-DD)
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(dateParam)) {
      return c.json<SimpleErrorResponse>(
        { error: 'Invalid date format. Use YYYY-MM-DD.' },
        400
      );
    }

    // Parse date
    const date = new Date(dateParam + 'T00:00:00Z');
    if (isNaN(date.getTime())) {
      return c.json<SimpleErrorResponse>({ error: 'Invalid date value.' }, 400);
    }

    const dailyTheme = ThemeVotingSystem.getDailyActivityTheme(date);
    return c.json<DailyActivityTheme>(dailyTheme);
  } catch (error) {
    console.error('GET /api/theme/daily/:date error:', error);
    return c.json<SimpleErrorResponse>(
      { error: 'Failed to fetch daily activity theme' },
      500
    );
  }
});
