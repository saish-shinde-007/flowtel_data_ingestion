/**
 * Type definitions for DataSync API responses and database models
 */

export interface Session {
  id: string;
  deviceType: string;
  browser: string;
}

export interface ApiEvent {
  id: string;
  sessionId: string;
  userId: string;
  type: string;
  name: string;
  properties: Record<string, unknown>;
  timestamp: string | number; // Can be ISO string or Unix timestamp (ms)
  session: Session;
}

export interface Pagination {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
  cursorExpiresIn: number | null;
}

export interface Meta {
  total: number;
  returned: number;
  requestId: string;
}

export interface EventsResponse {
  data: ApiEvent[];
  pagination: Pagination;
  meta: Meta;
}

export interface RateLimitInfo {
  limit: number;
  remaining: number;
  reset: number; // seconds until reset
}

export interface IngestionProgress {
  id: number;
  cursor: string | null;
  eventsIngested: number;
  lastEventId: string | null;
  startedAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}

export interface DbEvent {
  id: string;
  session_id: string;
  user_id: string;
  event_type: string;
  event_name: string;
  properties: string; // JSON string
  timestamp: Date;
  device_type: string;
  browser: string;
  ingested_at: Date;
}
