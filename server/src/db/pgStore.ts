import fs from 'node:fs';
import pg from 'pg';
import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchSummary,
  MatchTeam,
  PredictionBucket,
  PredictionRecord,
  UserRole,
} from '@krikbuzz/shared';
import { DuplicateError } from './memoryStore.js';
import {
  buildLeaderboardFromPredictions,
  type NewBallInput,
  type PushSubscriptionRecord,
  type Store,
  type StoredUser,
} from './store.js';

const { Pool } = pg;

function mapUser(row: Record<string, unknown>): StoredUser {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash),
    role: row.role as UserRole,
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapMatch(row: Record<string, unknown>): MatchSummary {
  return {
    id: String(row.id),
    title: String(row.title),
    venue: String(row.venue),
    series: String(row.series),
    format: 'T20',
    totalOvers: Number(row.total_overs),
    status: row.status as MatchSummary['status'],
    teamA: row.team_a as MatchTeam,
    teamB: row.team_b as MatchTeam,
    currentInnings: Number(row.current_innings) as 1 | 2,
    target: row.target === null ? null : Number(row.target),
    lastSeq: Number(row.last_seq),
    cycle: Number(row.cycle),
    autoSimulate: Boolean(row.auto_simulate),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapBall(row: Record<string, unknown>): BallEvent {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    seq: Number(row.seq),
    cycle: Number(row.cycle),
    innings: Number(row.innings) as 1 | 2,
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    battingTeam: String(row.batting_team),
    bowlingTeam: String(row.bowling_team),
    batter: String(row.batter),
    nonStriker: String(row.non_striker),
    bowler: String(row.bowler),
    runsBat: Number(row.runs_bat),
    extras: Number(row.extras),
    extraType: (row.extra_type as BallEvent['extraType']) ?? null,
    totalRuns: Number(row.total_runs),
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    wicketType: (row.wicket_type as BallEvent['wicketType']) ?? null,
    playerOut: row.player_out ? String(row.player_out) : null,
    commentary: row.commentary ? String(row.commentary) : null,
    commentarySource: (row.commentary_source as BallEvent['commentarySource']) ?? null,
    timestamp: new Date(String(row.timestamp)).toISOString(),
  };
}

function mapPrediction(row: Record<string, unknown>): PredictionRecord {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    cycle: Number(row.cycle),
    innings: Number(row.innings) as 1 | 2,
    over: Number(row.over_num),
    bucket: row.bucket as PredictionBucket,
    actualRuns: row.actual_runs === null ? null : Number(row.actual_runs),
    actualBucket: (row.actual_bucket as PredictionBucket | null) ?? null,
    points: row.points === null ? null : Number(row.points),
    scored: Boolean(row.scored),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapChat(row: Record<string, unknown>): ChatMessage {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    userId: String(row.user_id),
    userName: String(row.user_name),
    role: row.role as UserRole,
    text: String(row.text),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mapSummary(row: Record<string, unknown>): InningsSummary {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    innings: Number(row.innings) as 1 | 2,
    battingTeam: String(row.batting_team),
    scoreLine: String(row.score_line),
    summary: String(row.summary),
    highlights: Array.isArray(row.highlights) ? (row.highlights as string[]) : [],
    source: row.source as 'llm' | 'fallback',
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export class PgStore implements Store {
  readonly kind = 'postgres' as const;
  private pool: pg.Pool;

  constructor(
    connectionString: string,
    private schemaSqlPath: string
  ) {
    const needsSsl =
      /render\.com|neon\.tech|supabase\.co|railway\.app|sslmode=require/i.test(connectionString);
    this.pool = new Pool({
      connectionString,
      max: 15,
      idleTimeoutMillis: 30_000,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
  }

  async init(): Promise<void> {
    const schemaSql = fs.readFileSync(this.schemaSqlPath, 'utf-8');
    await this.pool.query(schemaSql);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async createUser(input: {
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<StoredUser> {
    try {
      const res = await this.pool.query(
        `INSERT INTO users (id, email, name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [input.id, input.email.toLowerCase(), input.name, input.passwordHash, input.role]
      );
      return mapUser(res.rows[0]);
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw new DuplicateError('An account with this email already exists.');
      }
      throw err;
    }
  }

  async getUserByEmail(email: string): Promise<StoredUser | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE email = $1 LIMIT 1', [
      email.toLowerCase(),
    ]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  }

  async upsertMatch(match: MatchSummary): Promise<MatchSummary> {
    const res = await this.pool.query(
      `INSERT INTO matches (
         id, title, venue, series, format, total_overs, status,
         team_a, team_b, current_innings, target, last_seq, cycle, auto_simulate, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (id) DO NOTHING
       RETURNING *`,
      [
        match.id,
        match.title,
        match.venue,
        match.series,
        match.format,
        match.totalOvers,
        match.status,
        JSON.stringify(match.teamA),
        JSON.stringify(match.teamB),
        match.currentInnings,
        match.target,
        match.lastSeq,
        match.cycle,
        match.autoSimulate,
        match.updatedAt,
      ]
    );
    if (res.rows[0]) return mapMatch(res.rows[0]);
    const existing = await this.getMatch(match.id);
    if (!existing) throw new Error(`Failed to load match ${match.id}`);
    return existing;
  }

  async listMatches(): Promise<MatchSummary[]> {
    const res = await this.pool.query('SELECT * FROM matches ORDER BY id ASC');
    return res.rows.map(mapMatch);
  }

  async getMatch(matchId: string): Promise<MatchSummary | null> {
    const res = await this.pool.query('SELECT * FROM matches WHERE id = $1 LIMIT 1', [matchId]);
    return res.rows[0] ? mapMatch(res.rows[0]) : null;
  }

  async updateMatchState(
    matchId: string,
    patch: Partial<Pick<MatchSummary, 'status' | 'currentInnings' | 'target' | 'cycle' | 'autoSimulate'>>
  ): Promise<MatchSummary | null> {
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    let idx = 1;

    if (patch.status !== undefined) {
      sets.push(`status = $${idx++}`);
      values.push(patch.status);
    }
    if (patch.currentInnings !== undefined) {
      sets.push(`current_innings = $${idx++}`);
      values.push(patch.currentInnings);
    }
    if (patch.target !== undefined) {
      sets.push(`target = $${idx++}`);
      values.push(patch.target);
    }
    if (patch.cycle !== undefined) {
      sets.push(`cycle = $${idx++}`);
      values.push(patch.cycle);
    }
    if (patch.autoSimulate !== undefined) {
      sets.push(`auto_simulate = $${idx++}`);
      values.push(patch.autoSimulate);
    }
    values.push(matchId);

    const res = await this.pool.query(
      `UPDATE matches SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );
    return res.rows[0] ? mapMatch(res.rows[0]) : null;
  }

  async appendBall(input: NewBallInput): Promise<BallEvent> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Atomic increment guarantees strictly increasing seq per match even across instances
      const matchRes = await client.query(
        `UPDATE matches
         SET last_seq = last_seq + 1, updated_at = $2
         WHERE id = $1
         RETURNING last_seq`,
        [input.matchId, input.timestamp]
      );
      if (!matchRes.rows[0]) {
        throw new Error(`Match not found: ${input.matchId}`);
      }
      const seq = Number(matchRes.rows[0].last_seq);

      const ballRes = await client.query(
        `INSERT INTO balls (
           id, match_id, seq, cycle, innings, over_num, ball_in_over,
           batting_team, bowling_team, batter, non_striker, bowler,
           runs_bat, extras, extra_type, total_runs, is_legal,
           is_wicket, wicket_type, player_out, timestamp
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
         ) RETURNING *`,
        [
          input.id,
          input.matchId,
          seq,
          input.cycle,
          input.innings,
          input.over,
          input.ballInOver,
          input.battingTeam,
          input.bowlingTeam,
          input.batter,
          input.nonStriker,
          input.bowler,
          input.runsBat,
          input.extras,
          input.extraType,
          input.totalRuns,
          input.isLegal,
          input.isWicket,
          input.wicketType,
          input.playerOut,
          input.timestamp,
        ]
      );
      await client.query('COMMIT');
      return mapBall(ballRes.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getBallsSince(matchId: string, sinceSeq: number): Promise<BallEvent[]> {
    const res = await this.pool.query(
      `SELECT * FROM balls
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC`,
      [matchId, sinceSeq]
    );
    return res.rows.map(mapBall);
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallEvent[]> {
    const res = await this.pool.query(
      `SELECT * FROM balls
       WHERE match_id = $1 AND cycle = $2
       ORDER BY seq ASC`,
      [matchId, cycle]
    );
    return res.rows.map(mapBall);
  }

  async updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'fallback'
  ): Promise<BallEvent | null> {
    const res = await this.pool.query(
      `UPDATE balls
       SET commentary = $3, commentary_source = $4
       WHERE match_id = $1 AND seq = $2
       RETURNING *`,
      [matchId, seq, commentary, source]
    );
    return res.rows[0] ? mapBall(res.rows[0]) : null;
  }

  async createPrediction(input: {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    try {
      const res = await this.pool.query(
        `INSERT INTO predictions (
           id, match_id, user_id, user_name, cycle, innings, over_num, bucket
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
          input.id,
          input.matchId,
          input.userId,
          input.userName,
          input.cycle,
          input.innings,
          input.over,
          input.bucket,
        ]
      );
      return mapPrediction(res.rows[0]);
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw new DuplicateError('You have already submitted a prediction for this over.');
      }
      throw err;
    }
  }

  async getUserPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND user_id = $2
       ORDER BY created_at DESC`,
      [matchId, userId]
    );
    return res.rows.map(mapPrediction);
  }

  async getPredictionsForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number
  ): Promise<PredictionRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM predictions
       WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4`,
      [matchId, cycle, innings, over]
    );
    return res.rows.map(mapPrediction);
  }

  async scoreOverPredictions(params: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
    actualRuns: number;
    actualBucket: PredictionBucket;
    scoreFn: (predicted: PredictionBucket, actualRuns: number) => number;
  }): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `SELECT * FROM predictions
         WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND scored = FALSE
         FOR UPDATE`,
        [params.matchId, params.cycle, params.innings, params.over]
      );
      let count = 0;
      for (const row of res.rows) {
        const pts = params.scoreFn(row.bucket as PredictionBucket, params.actualRuns);
        await client.query(
          `UPDATE predictions
           SET actual_runs = $2, actual_bucket = $3, points = $4, scored = TRUE
           WHERE id = $1`,
          [row.id, params.actualRuns, params.actualBucket, pts]
        );
        count += 1;
      }
      await client.query('COMMIT');
      return count;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const res = await this.pool.query(
      `SELECT * FROM predictions WHERE match_id = $1 AND scored = TRUE`,
      [matchId]
    );
    return buildLeaderboardFromPredictions(res.rows.map(mapPrediction));
  }

  async addChatMessage(msg: ChatMessage): Promise<ChatMessage> {
    const res = await this.pool.query(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, role, text, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [msg.id, msg.matchId, msg.userId, msg.userName, msg.role, msg.text, msg.createdAt]
    );
    return mapChat(res.rows[0]);
  }

  async getChatMessages(matchId: string, limit = 60): Promise<ChatMessage[]> {
    const res = await this.pool.query(
      `SELECT * FROM (
         SELECT * FROM chat_messages
         WHERE match_id = $1
         ORDER BY created_at DESC
         LIMIT $2
       ) sub ORDER BY created_at ASC`,
      [matchId, limit]
    );
    return res.rows.map(mapChat);
  }

  async saveInningsSummary(summary: InningsSummary): Promise<InningsSummary> {
    const res = await this.pool.query(
      `INSERT INTO innings_summaries (
         id, match_id, cycle, innings, batting_team, score_line, summary, highlights, source, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)
       ON CONFLICT (match_id, cycle, innings) DO UPDATE SET
         score_line = EXCLUDED.score_line,
         summary = EXCLUDED.summary,
         highlights = EXCLUDED.highlights,
         source = EXCLUDED.source
       RETURNING *`,
      [
        summary.id,
        summary.matchId,
        summary.cycle,
        summary.innings,
        summary.battingTeam,
        summary.scoreLine,
        summary.summary,
        JSON.stringify(summary.highlights),
        summary.source,
        summary.createdAt,
      ]
    );
    return mapSummary(res.rows[0]);
  }

  async getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummary[]> {
    const res =
      cycle === undefined
        ? await this.pool.query(
            `SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY created_at ASC`,
            [matchId]
          )
        : await this.pool.query(
            `SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY created_at ASC`,
            [matchId, cycle]
          );
    return res.rows.map(mapSummary);
  }

  async savePushSubscription(sub: PushSubscriptionRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, match_id, user_id)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (endpoint) DO UPDATE SET
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         match_id = EXCLUDED.match_id,
         user_id = EXCLUDED.user_id`,
      [sub.endpoint, sub.p256dh, sub.auth, sub.matchId, sub.userId]
    );
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await this.pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  }

  async listPushSubscriptions(matchId?: string): Promise<PushSubscriptionRecord[]> {
    const res = matchId
      ? await this.pool.query(
          'SELECT * FROM push_subscriptions WHERE match_id IS NULL OR match_id = $1',
          [matchId]
        )
      : await this.pool.query('SELECT * FROM push_subscriptions');
    return res.rows.map((r) => ({
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      matchId: r.match_id ? String(r.match_id) : null,
      userId: r.user_id ? String(r.user_id) : null,
    }));
  }
}
