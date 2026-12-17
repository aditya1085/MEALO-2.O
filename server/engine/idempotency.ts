// Idempotency Key engine with atomic SQLite claim, SHA-256 request payload verification, and safe cached replay.

import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { db } from '../../db/database.ts';
import { ensureEngineTables } from './schema.ts';

ensureEngineTables();

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

export function extractIdempotencyKey(req: Request): string | null {
  const headerVal = req.headers['idempotency-key'];
  const rawHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const bodyObj =
    req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
  const rawBody = typeof bodyObj?.idempotencyKey === 'string' ? bodyObj.idempotencyKey : '';
  const candidate = (rawHeader || rawBody || '').trim();
  if (!candidate) return null;
  if (!IDEMPOTENCY_KEY_RE.test(candidate)) {
    throw new IdempotencyError('invalid_idempotency_key', 'Invalid Idempotency-Key header format.', 400);
  }
  return candidate;
}

function stableSortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableSortJson);
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (key === 'idempotencyKey') continue;
      sorted[key] = stableSortJson(record[key]);
    }
    return sorted;
  }
  return value;
}

export function hashRequestPayload(payload: unknown): string {
  const canonical = JSON.stringify(stableSortJson(payload ?? {}));
  return createHash('sha256').update(canonical).digest('hex');
}

export class IdempotencyError extends Error {
  readonly code:
    | 'invalid_idempotency_key'
    | 'idempotency_payload_mismatch'
    | 'idempotency_in_progress';
  readonly httpStatus: number;

  constructor(
    code:
      | 'invalid_idempotency_key'
      | 'idempotency_payload_mismatch'
      | 'idempotency_in_progress',
    message: string,
    httpStatus: number
  ) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

interface StoredIdempotencyRow {
  cache_key: string;
  request_hash: string;
  status: 'processing' | 'completed';
  response_status: number;
  response_json: string;
  expires_at: string;
}

export type IdempotencyReplay = {
  replayed: true;
  responseStatus: number;
  responseBody: Record<string, unknown>;
};

export function claimIdempotencyLockInTx(params: {
  rawKey: string;
  scope: string;
  actorUid: string;
  requestHash: string;
}): { replayed: false; cacheKey: string } | IdempotencyReplay {
  const cacheKey = `${params.scope}:${params.actorUid}:${params.rawKey}`;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + DEFAULT_TTL_MS).toISOString();

  db.prepare(`DELETE FROM idempotency_keys WHERE cache_key = ? AND expires_at < ?`).run(
    cacheKey,
    nowIso
  );

  const existing = db
    .prepare(
      `SELECT cache_key, request_hash, status, response_status, response_json, expires_at
       FROM idempotency_keys
       WHERE cache_key = ?`
    )
    .get(cacheKey) as StoredIdempotencyRow | undefined;

  if (existing) {
    if (existing.request_hash !== params.requestHash) {
      throw new IdempotencyError(
        'idempotency_payload_mismatch',
        'Idempotency-Key was reused with a different request payload.',
        422
      );
    }
    if (existing.status === 'processing') {
      throw new IdempotencyError(
        'idempotency_in_progress',
        'A matching request with this Idempotency-Key is already being processed.',
        409
      );
    }
    let parsed: Record<string, unknown> = {};
    try {
      const obj = JSON.parse(existing.response_json);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
    return {
      replayed: true,
      responseStatus: existing.response_status,
      responseBody: { ...parsed, idempotentReplay: true },
    };
  }

  db.prepare(
    `INSERT INTO idempotency_keys (
      cache_key, raw_key, scope, actor_uid, request_hash, status, response_status, response_json, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, 'processing', 200, '{}', ?, ?)`
  ).run(cacheKey, params.rawKey, params.scope, params.actorUid, params.requestHash, nowIso, expiresAtIso);

  return { replayed: false, cacheKey };
}

export function completeIdempotencyInTx(params: {
  cacheKey: string;
  responseStatus: number;
  responseBody: Record<string, unknown>;
}): void {
  db.prepare(
    `UPDATE idempotency_keys
     SET status = 'completed',
         response_status = ?,
         response_json = ?
     WHERE cache_key = ?`
  ).run(params.responseStatus, JSON.stringify(params.responseBody), params.cacheKey);
}

export function releaseIdempotencyLock(cacheKey: string): void {
  db.prepare(`DELETE FROM idempotency_keys WHERE cache_key = ? AND status = 'processing'`).run(
    cacheKey
  );
}

export function runAtomicWithIdempotency<T extends Record<string, unknown>>(params: {
  rawKey: string | null;
  scope: string;
  actorUid: string;
  payload: unknown;
  executeInTx: () => { status: number; body: T };
}): { replayed: boolean; status: number; body: T | Record<string, unknown> } {
  const tx = db.transaction(() => {
    if (!params.rawKey) {
      const res = params.executeInTx();
      return { replayed: false, status: res.status, body: res.body };
    }

    const requestHash = hashRequestPayload(params.payload);
    const claim = claimIdempotencyLockInTx({
      rawKey: params.rawKey,
      scope: params.scope,
      actorUid: params.actorUid,
      requestHash,
    });

    if (claim.replayed) {
      return {
        replayed: true,
        status: claim.responseStatus,
        body: claim.responseBody,
      };
    }

    const res = params.executeInTx();
    if (res.status < 500) {
      completeIdempotencyInTx({
        cacheKey: claim.cacheKey,
        responseStatus: res.status,
        responseBody: res.body,
      });
    } else {
      releaseIdempotencyLock(claim.cacheKey);
    }

    return { replayed: false, status: res.status, body: res.body };
  });

  return tx.immediate();
}
