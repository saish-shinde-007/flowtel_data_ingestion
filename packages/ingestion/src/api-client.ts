/**
 * API Client for DataSync Analytics API
 * Handles rate limiting, retries, and cursor-based pagination
 */

import { config } from './config';
import { logger } from './logger';
import { EventsResponse, RateLimitInfo } from './types';

export class ApiClient {
  private apiKey: string;
  private baseUrl: string;

  constructor() {
    this.apiKey = config.api.apiKey;
    this.baseUrl = config.api.baseUrl;
  }

  /**
   * Parse rate limit headers from response
   */
  private parseRateLimitHeaders(headers: Headers): RateLimitInfo {
    return {
      limit: parseInt(headers.get('x-ratelimit-limit') || '10', 10),
      remaining: parseInt(headers.get('x-ratelimit-remaining') || '0', 10),
      reset: parseInt(headers.get('x-ratelimit-reset') || '30', 10),
    };
  }

  /**
   * Sleep for specified milliseconds
   */
  private async sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Fetch events with automatic rate limit handling and retries
   * @param cursor - Pagination cursor from previous response
   * @param until - ISO timestamp to fetch events before (for resumability when cursor expires)
   */
  async fetchEvents(cursor?: string | null, until?: string | null): Promise<{ response: EventsResponse; rateLimit: RateLimitInfo }> {
    const url = new URL(`${this.baseUrl}${config.api.eventsEndpoint}`);
    url.searchParams.set('limit', config.api.pageSize.toString());
    if (cursor) {
      url.searchParams.set('cursor', cursor);
    } else if (until) {
      // Use 'until' for resumability when cursor has expired
      url.searchParams.set('until', until);
    }

    let lastError: Error | null = null;
    let backoff = config.rateLimit.initialBackoffMs;

    for (let attempt = 1; attempt <= config.rateLimit.maxRetries; attempt++) {
      try {
        const response = await fetch(url.toString(), {
          headers: {
            'X-API-Key': this.apiKey,
            'Accept': 'application/json',
          },
        });

        const rateLimit = this.parseRateLimitHeaders(response.headers);

        // Handle rate limiting (429)
        if (response.status === 429) {
          const waitTime = Math.max(rateLimit.reset * 1000, backoff);
          logger.warn({ attempt, waitTime, rateLimit }, 'Rate limited, waiting before retry');
          await this.sleep(waitTime);
          backoff = Math.min(backoff * config.rateLimit.backoffMultiplier, config.rateLimit.maxBackoffMs);
          continue;
        }

        // Handle server errors (5xx)
        if (response.status >= 500) {
          logger.warn({ attempt, status: response.status }, 'Server error, retrying');
          await this.sleep(backoff);
          backoff = Math.min(backoff * config.rateLimit.backoffMultiplier, config.rateLimit.maxBackoffMs);
          continue;
        }

        // Handle other errors
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`API error ${response.status}: ${errorText}`);
        }

        const data = await response.json() as EventsResponse;
        
        // Only wait if we've exhausted rate limit (remaining === 0)
        // The 429 handler above will catch actual rate limits
        if (rateLimit.remaining === 0 && rateLimit.reset > 0) {
          logger.info({ rateLimit }, 'Rate limit exhausted, waiting for reset');
          await this.sleep(rateLimit.reset * 1000 + 100);
        }

        return { response: data, rateLimit };
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        
        // Network errors - retry with backoff
        if (lastError.message.includes('fetch') || lastError.message.includes('network')) {
          logger.warn({ attempt, error: lastError.message }, 'Network error, retrying');
          await this.sleep(backoff);
          backoff = Math.min(backoff * config.rateLimit.backoffMultiplier, config.rateLimit.maxBackoffMs);
          continue;
        }

        throw lastError;
      }
    }

    throw lastError || new Error('Max retries exceeded');
  }
}
