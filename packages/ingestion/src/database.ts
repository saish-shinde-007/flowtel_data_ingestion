/**
 * Database client for PostgreSQL operations
 */

import { Pool, PoolClient } from 'pg';
import { config } from './config';
import { logger } from './logger';
import { ApiEvent, IngestionProgress } from './types';

export class Database {
  private pool: Pool;

  constructor() {
    this.pool = new Pool({
      connectionString: config.db.connectionString,
      max: config.db.maxConnections,
    });
  }

  async connect(): Promise<void> {
    logger.info('Connecting to database...');
    await this.pool.query('SELECT 1');
    logger.info('Database connection established');
  }

  async initialize(): Promise<void> {
    logger.info('Initializing database schema...');
    
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ingested_events (
        id UUID PRIMARY KEY,
        session_id UUID NOT NULL,
        user_id UUID NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        event_name VARCHAR(200) NOT NULL,
        properties JSONB,
        timestamp TIMESTAMPTZ NOT NULL,
        device_type VARCHAR(50),
        browser VARCHAR(100),
        ingested_at TIMESTAMPTZ DEFAULT NOW()
      );
      
      CREATE INDEX IF NOT EXISTS idx_events_session_id ON ingested_events(session_id);
      CREATE INDEX IF NOT EXISTS idx_events_user_id ON ingested_events(user_id);
      CREATE INDEX IF NOT EXISTS idx_events_timestamp ON ingested_events(timestamp);
      CREATE INDEX IF NOT EXISTS idx_events_type ON ingested_events(event_type);
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ingestion_progress (
        id SERIAL PRIMARY KEY,
        cursor TEXT,
        events_ingested INTEGER DEFAULT 0,
        last_event_id UUID,
        started_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        completed_at TIMESTAMPTZ
      );
    `);

    logger.info('Database schema initialized');
  }

  async getProgress(): Promise<IngestionProgress | null> {
    const result = await this.pool.query<IngestionProgress>(`
      SELECT id, cursor, events_ingested as "eventsIngested", 
             last_event_id as "lastEventId", started_at as "startedAt",
             updated_at as "updatedAt", completed_at as "completedAt"
      FROM ingestion_progress 
      ORDER BY id DESC 
      LIMIT 1
    `);
    return result.rows[0] || null;
  }

  async getIngestedCount(): Promise<number> {
    const result = await this.pool.query<{ count: string }>(`
      SELECT COUNT(*) as count FROM ingested_events
    `);
    return parseInt(result.rows[0].count, 10);
  }

  /**
   * Get the oldest event timestamp for resumability
   * When cursor expires, we use 'until' parameter with this timestamp
   */
  async getOldestTimestamp(): Promise<string | null> {
    const result = await this.pool.query<{ min_ts: Date | null }>(`
      SELECT MIN(timestamp) as min_ts FROM ingested_events
    `);
    if (result.rows[0]?.min_ts) {
      return result.rows[0].min_ts.toISOString();
    }
    return null;
  }

  async createProgress(): Promise<number> {
    const result = await this.pool.query<{ id: number }>(`
      INSERT INTO ingestion_progress DEFAULT VALUES
      RETURNING id
    `);
    return result.rows[0].id;
  }

  async updateProgress(
    progressId: number,
    cursor: string | null,
    eventsIngested: number,
    lastEventId: string | null,
    completed: boolean = false
  ): Promise<void> {
    await this.pool.query(`
      UPDATE ingestion_progress 
      SET cursor = $1, 
          events_ingested = $2, 
          last_event_id = $3,
          updated_at = NOW(),
          completed_at = CASE WHEN $4 THEN NOW() ELSE NULL END
      WHERE id = $5
    `, [cursor, eventsIngested, lastEventId, completed, progressId]);
  }

  /**
   * Normalize timestamp - handles both ISO strings and Unix timestamps (ms)
   */
  private normalizeTimestamp(ts: string | number): Date {
    if (typeof ts === 'number') {
      return new Date(ts);
    }
    return new Date(ts);
  }

  /**
   * Insert events in batch using INSERT ... ON CONFLICT for idempotency
   */
  async insertEvents(events: ApiEvent[]): Promise<number> {
    if (events.length === 0) return 0;

    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Build batch insert query
      const values: unknown[] = [];
      const placeholders: string[] = [];

      events.forEach((event, index) => {
        const offset = index * 9;
        placeholders.push(`($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9})`);
        values.push(
          event.id,
          event.sessionId,
          event.userId,
          event.type,
          event.name,
          JSON.stringify(event.properties),
          this.normalizeTimestamp(event.timestamp),
          event.session?.deviceType || null,
          event.session?.browser || null
        );
      });

      const query = `
        INSERT INTO ingested_events (id, session_id, user_id, event_type, event_name, properties, timestamp, device_type, browser)
        VALUES ${placeholders.join(', ')}
        ON CONFLICT (id) DO NOTHING
      `;

      const result = await client.query(query, values);
      await client.query('COMMIT');
      
      return result.rowCount || 0;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getAllEventIds(): Promise<string[]> {
    const result = await this.pool.query<{ id: string }>(`
      SELECT id FROM ingested_events ORDER BY id
    `);
    return result.rows.map(row => row.id);
  }

  async close(): Promise<void> {
    await this.pool.end();
    logger.info('Database connection closed');
  }
}
