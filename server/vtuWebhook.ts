import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { getVtuSettlementBridge } from './vtuService.js';

/**
 * OPTIONAL Bigisub Webhook Receiver (/api/vtu/webhook)
 *
 * Rules:
 * - Purchases, catalog, balance, and reconciliation NEVER import, require, or wait for this module.
 * - ONLY this module reads process.env.VTU_WEBHOOK_SECRET.
 * - Publicly reachable with NO auth/login middleware and NO redirects.
 * - Verifies exact untouched raw request body bytes with HMAC-SHA256 + X-Timestamp (<= 300s).
 * - Always responds HTTP 200 for already-verified events even if an internal DB error occurs,
 *   so Bigisub does not auto-disable the receiver after 25 failures.
 */
export function registerOptionalVtuWebhookRoute(app: Express): void {
  const processedWebhookEvents = new Set<string>();

  const readHeader = (req: Request, name: string): string => {
    const direct = req.get(name);
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === lower) {
        return (Array.isArray(v) ? v[0] || '' : String(v || '')).trim();
      }
    }
    return '';
  };

  // Health check (never exposes secrets or env values)
  app.get('/api/vtu/webhook', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, endpoint: '/api/vtu/webhook' });
  });

  app.post('/api/vtu/webhook', async (req: Request, res: Response) => {
    // 1. Read VTU_WEBHOOK_SECRET exclusively inside this optional webhook handler
    const secret = (process.env.VTU_WEBHOOK_SECRET || '')
      .trim()
      .replace(/^['"]+|['"]+$/g, '')
      .trim();

    if (!secret) {
      console.warn('[BIGISUB_WEBHOOK] missing_secret');
      res.status(503).json({
        received: false,
        reason: 'missing_secret_env',
      });
      return;
    }

    // 2. Read required headers (X-Timestamp, X-Signature, Idempotency-Key, X-RIF-Event)
    const timestamp = readHeader(req, 'x-timestamp');
    const signature = readHeader(req, 'x-signature')
      .replace(/^(?:sha256=|v1=)/i, '')
      .trim()
      .toLowerCase();

    if (!timestamp || !signature) {
      res.status(401).json({
        received: false,
        reason: 'missing_headers',
      });
      return;
    }

    // 3. Enforce 300-second replay window
    const tsNum = Number(timestamp);
    if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) {
      res.status(401).json({
        received: false,
        reason: 'timestamp_expired',
      });
      return;
    }

    // 4. Read exact untouched RAW body bytes (never verify against re-stringified JSON)
    let rawBody: Buffer | null = null;
    const capturedRaw = (req as Request & { rawBody?: Buffer }).rawBody;
    if (Buffer.isBuffer(capturedRaw) && capturedRaw.length > 0) {
      rawBody = capturedRaw;
    } else if (Buffer.isBuffer(req.body)) {
      rawBody = req.body;
    } else if (typeof req.body === 'string') {
      rawBody = Buffer.from(req.body, 'utf8');
    } else if (req.readable) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      rawBody = Buffer.concat(chunks);
    }

    if (!rawBody || rawBody.length === 0) {
      res.status(401).json({
        received: false,
        reason: 'empty_raw_body',
      });
      return;
    }

    // 5. Strict HMAC-SHA256 verification: hex(HMAC_SHA256(secret, X-Timestamp + "." + rawBody))
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest('hex')
      .toLowerCase();

    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      res.status(401).json({
        received: false,
        reason: 'signature_mismatch',
      });
      return;
    }

    // 6. Parse JSON strictly AFTER cryptographic signature verification passes
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody.toString('utf8'));
      body =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
    } catch {
      res.status(400).json({ received: false, reason: 'invalid_json' });
      return;
    }

    // 7. Strict test event handling: return 200 immediately and do nothing else
    if (body.test === true) {
      res.status(200).json({ received: true, test: true });
      return;
    }

    // 8. Event idempotency (Idempotency-Key / event_id)
    const idempotencyKey = String(
      readHeader(req, 'idempotency-key') || body.event_id || ''
    ).trim();
    if (idempotencyKey && processedWebhookEvents.has(idempotencyKey)) {
      res.status(200).json({ received: true });
      return;
    }
    if (idempotencyKey) {
      processedWebhookEvents.add(idempotencyKey);
      if (processedWebhookEvents.size > 5000) {
        const oldest = processedWebhookEvents.values().next().value;
        if (oldest) processedWebhookEvents.delete(oldest);
      }
    }

    // 9. Process verified event inside a guarded try/catch — ALWAYS respond 200 for verified events
    try {
      const bridge = getVtuSettlementBridge();
      const headerEvent = readHeader(req, 'x-rif-event').toLowerCase();
      const eventType = String(headerEvent || body.event || body.type || '')
        .trim()
        .toLowerCase();

      if (
        eventType === 'catalogue.changed' ||
        eventType.includes('catalog') ||
        body.catalogue_updated === true
      ) {
        const rawChanges: unknown[] =
          Array.isArray(body.plans)
            ? body.plans
            : Array.isArray(body.changes)
              ? body.changes
              : Array.isArray(body.items)
                ? body.items
                : Array.isArray(body.data)
                  ? body.data
                  : body.data && typeof body.data === 'object'
                    ? (
                        Array.isArray((body.data as Record<string, unknown>).plans)
                          ? ((body.data as Record<string, unknown>).plans as unknown[])
                          : Array.isArray((body.data as Record<string, unknown>).changes)
                            ? ((body.data as Record<string, unknown>).changes as unknown[])
                            : Array.isArray((body.data as Record<string, unknown>).items)
                              ? ((body.data as Record<string, unknown>).items as unknown[])
                              : [body.data]
                      )
                    : [];

        if (bridge?.upsertCatalogueChanges && rawChanges.length > 0) {
          await bridge.upsertCatalogueChanges(rawChanges);
        } else {
          bridge?.invalidateCatalogCaches();
        }
        res.status(200).json({ received: true });
        return;
      }

      if (eventType === 'transaction.settled' || eventType.includes('transaction') || body.data) {
        const dataObj =
          body.data && typeof body.data === 'object' && !Array.isArray(body.data)
            ? (body.data as Record<string, unknown>)
            : body;

        const ref = String(
          dataObj.reference ?? dataObj.transaction_id ?? dataObj.tranx_id ?? body.reference ?? ''
        ).trim();

        const rawStatus = String(
          dataObj.status ?? dataObj.new_status ?? body.status ?? ''
        )
          .trim()
          .toLowerCase();

        if (ref && bridge && (rawStatus === 'successful' || rawStatus === 'success' || rawStatus === 'completed' || rawStatus === 'failed' || rawStatus === 'fail' || rawStatus === 'reversed' || rawStatus === 'refunded')) {
          const mappedStatus =
            rawStatus === 'successful' || rawStatus === 'success' || rawStatus === 'completed'
              ? 'success'
              : 'failed';
          const rawMsg = String(
            dataObj.message ?? dataObj.reason ?? body.message ?? `3XHUB order settled: ${mappedStatus}`
          )
            .replace(/https?:\/\/[^\s]*bigisub[^\s]*/gi, '3XHUB')
            .replace(/\b(?:api\.)?bigisub(?:\.ng|\.com)?\b/gi, '3XHUB')
            .replace(/\brif\s*africa\b/gi, '3XHUB')
            .trim()
            .slice(0, 240);
          const lateToken = String(
            dataObj.token ?? dataObj.purchased_code ?? dataObj.meter_token ?? ''
          ).trim();

          await bridge.settleByProviderOrClientReference({
            reference: ref,
            status: mappedStatus,
            message: rawMsg || `3XHUB order settled: ${mappedStatus}`,
            lateToken: lateToken || undefined,
          });
        }
      }
    } catch (err) {
      // Never return 5xx for already-verified events so Bigisub does not disable the receiver
      console.warn(
        '[BIGISUB_WEBHOOK] processing_error:',
        err instanceof Error ? err.message : String(err)
      );
    }

    res.status(200).json({ received: true });
  });
}
