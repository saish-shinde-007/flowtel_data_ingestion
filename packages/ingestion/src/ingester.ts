/**
 * Main ingestion orchestrator
 * Handles resumable ingestion with progress tracking
 */

import { config, validateConfig } from './config';
import { logger } from './logger';
import { Database } from './database';
import { ApiClient } from './api-client';
import { ApiEvent } from './types';

export class Ingester {
  private db: Database;
  private api: ApiClient;
  private startTime: number = 0;

  constructor() {
    this.db = new Database();
    this.api = new ApiClient();
  }

  /**
   * Format duration in human-readable format
   */
  private formatDuration(ms: number): string {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    
    if (hours > 0) {
      return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
    } else if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s`;
    }
    return `${seconds}s`;
  }

  /**
   * Log current progress
   */
  private logProgress(eventsIngested: number, pagesProcessed: number): void {
    const elapsed = Date.now() - this.startTime;
    const eventsPerSecond = Math.round(eventsIngested / (elapsed / 1000));
    const percentComplete = ((eventsIngested / config.ingestion.targetTotal) * 100).toFixed(2);
    const estimatedTotal = eventsIngested > 0 
      ? Math.round((elapsed / eventsIngested) * config.ingestion.targetTotal)
      : 0;
    const eta = estimatedTotal - elapsed;

    logger.info({
      eventsIngested,
      pagesProcessed,
      percentComplete: `${percentComplete}%`,
      eventsPerSecond,
      elapsed: this.formatDuration(elapsed),
      eta: eta > 0 ? this.formatDuration(eta) : 'N/A',
    }, 'Ingestion progress');
  }

  /**
   * Main ingestion loop
   */
  async run(): Promise<void> {
    validateConfig();
    
    logger.info('Starting DataSync Event Ingestion');
    this.startTime = Date.now();

    try {
      // Connect and initialize database
      await this.db.connect();
      await this.db.initialize();

      // Check for existing progress to resume
      let progress = await this.db.getProgress();
      let cursor: string | null = null;
      let until: string | null = null;
      let eventsIngested = 0;
      let progressId: number;
      let pagesProcessed = 0;

      if (progress && !progress.completedAt) {
        // Resume from previous run
        cursor = progress.cursor;
        eventsIngested = await this.db.getIngestedCount();
        progressId = progress.id;
        
        // If cursor is null (expired), use 'until' with oldest timestamp for resumability
        if (!cursor && eventsIngested > 0) {
          until = await this.db.getOldestTimestamp();
          logger.info({ 
            until,
            eventsIngested,
          }, 'Resuming with until parameter (cursor expired)');
        } else {
          logger.info({ 
            cursor: cursor ? '(exists)' : null, 
            eventsIngested,
          }, 'Resuming previous ingestion');
        }
      } else if (progress?.completedAt) {
        // Check if we already have all events
        const existingCount = await this.db.getIngestedCount();
        if (existingCount >= config.ingestion.targetTotal) {
          logger.info({ eventsIngested: existingCount }, 'Ingestion already complete');
          console.log('ingestion complete');
          return;
        }
        // Start fresh
        progressId = await this.db.createProgress();
        logger.info('Starting new ingestion run');
      } else {
        // First run
        progressId = await this.db.createProgress();
        logger.info('Starting first ingestion run');
      }

      // Main ingestion loop
      let hasMore = true;
      let lastProgressLog = eventsIngested;

      while (hasMore) {
        try {
          // Fetch next page - use cursor if available, otherwise use 'until' for resumability
          const { response, rateLimit } = await this.api.fetchEvents(cursor, until);
          
          // Clear 'until' after first successful fetch (we'll use cursor from now on)
          until = null;
          
          logger.debug({
            returned: response.meta.returned,
            hasMore: response.pagination.hasMore,
            cursorExpiresIn: response.pagination.cursorExpiresIn,
            rateLimit,
          }, 'Fetched page');

          // Insert events into database
          if (response.data.length > 0) {
            const inserted = await this.db.insertEvents(response.data);
            eventsIngested += inserted;
            pagesProcessed++;

            const lastEvent = response.data[response.data.length - 1];
            
            // Update progress for resumability
            await this.db.updateProgress(
              progressId,
              response.pagination.nextCursor,
              eventsIngested,
              lastEvent.id
            );

            // Log progress at intervals
            if (eventsIngested - lastProgressLog >= config.ingestion.progressLogInterval) {
              this.logProgress(eventsIngested, pagesProcessed);
              lastProgressLog = eventsIngested;
            }
          }

          // Check if we're done
          hasMore = response.pagination.hasMore;
          cursor = response.pagination.nextCursor;

          if (!hasMore) {
            break;
          }
        } catch (error) {
          logger.error({ error }, 'Error during ingestion');
          // Progress is saved, will resume on next run
          throw error;
        }
      }

      // Mark as complete
      await this.db.updateProgress(progressId, null, eventsIngested, null, true);

      const totalTime = Date.now() - this.startTime;
      const finalCount = await this.db.getIngestedCount();

      logger.info({
        totalEvents: finalCount,
        totalTime: this.formatDuration(totalTime),
        eventsPerSecond: Math.round(finalCount / (totalTime / 1000)),
      }, 'Ingestion completed successfully');

      // Signal completion for monitoring script
      console.log('ingestion complete');

    } finally {
      await this.db.close();
    }
  }
}
