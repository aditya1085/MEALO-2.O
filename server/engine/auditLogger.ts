// Append-only Audit Log writer and query helpers executed synchronously inside atomic SQLite transactions.

import { randomUUID } from 'node:crypto';
import { db } from '../../db/database.ts';
import { ensureEngineTables } from './schema.ts';

ensureEngineTables();

export interface AuditLogEntry {
  seq: number;
  id: string;
  actor_uid: string;
  actor_role: string;
  actor_email: string;
  action: string;
  entity_type: string;
  entity_id: string;
  from_state: string;
  to_state: string;
  idempotency_key: string;
  ip_address: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export function appendAuditLog(params: {
  actorUid: string;
  actorRole: string;
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId: string;
  fromState?: string;
  toState?: string;
  idempotencyKey?: string;
  ipAddress?: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}): string {
  const id = `aud_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const nowIso = params.createdAt || new Date().toISOString();
  const metadataJson = JSON.stringify(params.metadata ?? {});

  db.prepare(
    `INSERT INTO audit_logs (
      id, actor_uid, actor_role, actor_email, action, entity_type, entity_id,
      from_state, to_state, idempotency_key, ip_address, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.actorUid || 'system',
    params.actorRole || 'system',
    (params.actorEmail || '').slice(0, 254),
    params.action.slice(0, 80),
    params.entityType.slice(0, 64),
    params.entityId.slice(0, 128),
    (params.fromState || '').slice(0, 64),
    (params.toState || '').slice(0, 64),
    (params.idempotencyKey || '').slice(0, 128),
    (params.ipAddress || '').slice(0, 64),
    metadataJson,
    nowIso
  );

  return id;
}

export function listAuditLogs(filters?: {
  entityType?: string;
  entityId?: string;
  action?: string;
  limit?: number;
}): AuditLogEntry[] {
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (filters?.entityType) {
    clauses.push('entity_type = ?');
    params.push(filters.entityType);
  }
  if (filters?.entityId) {
    clauses.push('entity_id = ?');
    params.push(filters.entityId);
  }
  if (filters?.action) {
    clauses.push('action = ?');
    params.push(filters.action);
  }

  const boundedLimit = Math.max(1, Math.min(500, Math.floor(filters?.limit ?? 150)));
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT seq, id, actor_uid, actor_role, actor_email, action, entity_type, entity_id,
              from_state, to_state, idempotency_key, ip_address, metadata_json, created_at
       FROM audit_logs
       ${whereSql}
       ORDER BY seq DESC
       LIMIT ?`
    )
    .all(...params, boundedLimit) as Array<{
    seq: number;
    id: string;
    actor_uid: string;
    actor_role: string;
    actor_email: string;
    action: string;
    entity_type: string;
    entity_id: string;
    from_state: string;
    to_state: string;
    idempotency_key: string;
    ip_address: string;
    metadata_json: string;
    created_at: string;
  }>;

  return rows.map((row) => {
    let metadata: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.metadata_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        metadata = parsed as Record<string, unknown>;
      }
    } catch {
      metadata = {};
    }
    return {
      seq: row.seq,
      id: row.id,
      actor_uid: row.actor_uid,
      actor_role: row.actor_role,
      actor_email: row.actor_email,
      action: row.action,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      from_state: row.from_state,
      to_state: row.to_state,
      idempotency_key: row.idempotency_key,
      ip_address: row.ip_address,
      metadata,
      created_at: row.created_at,
    };
  });
}
