import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';

export const MEDIA_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:5', '3:2'] as const;
export type MediaAspectRatio = (typeof MEDIA_ASPECT_RATIOS)[number];
export type MediaKind = 'image' | 'video';
export type MediaJobStatus = 'queued' | 'processing' | 'complete' | 'error';

export const EDGE_MEDIA_SYSTEM_INSTRUCTION =
  'When the user provides a visual prompt, you must respond with a specific JSON tool call: { "tool": "generate_media", "type": "image|video", "prompt": "..." }.';

export interface MediaCommand {
  command: 'GENERATE_MEDIA';
  payload: {
    media_type: MediaKind;
    prompt: string;
    config: {
      aspect_ratio: MediaAspectRatio;
      motion_score: number;
      style: string;
      duration_sec?: number;
    };
    ui_instruction: 'trigger_wave_loading_animation';
  };
}

export interface MediaJobRecord {
  jobId: string;
  ownerUserId: string;
  mediaType: MediaKind;
  prompt: string;
  aspectRatio: MediaAspectRatio;
  style: string;
  status: MediaJobStatus;
  stage: string;
  progressPct: number;
  assetUrl: string | null;
  mimeType: string | null;
  modelUsed: string | null;
  errorCode: string | null;
  errorStatus: number | null;
  errorMessage: string | null;
  updatedAt: number;
  seq: number;
}

export type PublicMediaJob = Omit<MediaJobRecord, 'ownerUserId'>;

export interface MediaProxyConfig {
  upstreamUrl: string | null;
  apiKey: string | null;
  webhookSecret: string | null;
  publicBaseUrl: string | null;
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

const JOB_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const MAX_JOBS = 500;
const MAX_PROMPT_LEN = 4000;
const ASPECT_SET = new Set<string>(MEDIA_ASPECT_RATIOS);
const PLACEHOLDER_PROMPTS = new Set([
  'preparing media request…',
  'preparing media request...',
  'generating media…',
  'generating media...',
]);

function isPlaceholderPrompt(prompt: string): boolean {
  return PLACEHOLDER_PROMPTS.has(prompt.trim().toLowerCase());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampMotionScore(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return 5;
  }
  return Math.max(1, Math.min(10, Math.round(num)));
}

function normalizeAspect(raw: unknown): MediaAspectRatio {
  if (typeof raw === 'string' && ASPECT_SET.has(raw)) {
    return raw as MediaAspectRatio;
  }
  return '16:9';
}

function normalizeStyle(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim().slice(0, 64);
  }
  return 'cinematic';
}

function normalizeDuration(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return undefined;
  }
  return Math.max(2, Math.min(15, Math.round(num)));
}

/** Validates either the rigid GENERATE_MEDIA envelope or Edge shorthand tool call. */
export function parseMediaCommand(input: unknown): ParseResult<MediaCommand> {
  if (!isRecord(input)) {
    return { ok: false, code: 'invalid_command', message: 'Request body must be a JSON object.' };
  }

  if (input.command === 'GENERATE_MEDIA' && isRecord(input.payload)) {
    const p = input.payload;
    const mediaType = p.media_type;
    const prompt = typeof p.prompt === 'string' ? p.prompt.trim() : '';
    if (mediaType !== 'image' && mediaType !== 'video') {
      return { ok: false, code: 'invalid_media_type', message: 'media_type must be image or video.' };
    }
    if (!prompt || prompt.length > MAX_PROMPT_LEN) {
      return { ok: false, code: 'invalid_prompt', message: 'prompt must be 1–4000 characters.' };
    }
    if (isPlaceholderPrompt(prompt)) {
      return {
        ok: false,
        code: 'placeholder_prompt',
        message: 'Refusing to generate media from an incomplete placeholder prompt.',
      };
    }
    const cfg = isRecord(p.config) ? p.config : {};
    const duration = normalizeDuration(cfg.duration_sec);
    return {
      ok: true,
      value: {
        command: 'GENERATE_MEDIA',
        payload: {
          media_type: mediaType,
          prompt,
          config: {
            aspect_ratio: normalizeAspect(cfg.aspect_ratio),
            motion_score: clampMotionScore(cfg.motion_score),
            style: normalizeStyle(cfg.style),
            ...(duration !== undefined ? { duration_sec: duration } : {}),
          },
          ui_instruction: 'trigger_wave_loading_animation',
        },
      },
    };
  }

  if (input.tool === 'generate_media') {
    const mediaType = input.type;
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (mediaType !== 'image' && mediaType !== 'video') {
      return { ok: false, code: 'invalid_media_type', message: 'type must be image or video.' };
    }
    if (!prompt || prompt.length > MAX_PROMPT_LEN) {
      return { ok: false, code: 'invalid_prompt', message: 'prompt must be 1–4000 characters.' };
    }
    if (isPlaceholderPrompt(prompt)) {
      return {
        ok: false,
        code: 'placeholder_prompt',
        message: 'Refusing to generate media from an incomplete placeholder prompt.',
      };
    }
    const cfg = isRecord(input.config) ? input.config : {};
    const duration = normalizeDuration(cfg.duration_sec ?? input.duration_sec);
    return {
      ok: true,
      value: {
        command: 'GENERATE_MEDIA',
        payload: {
          media_type: mediaType,
          prompt,
          config: {
            aspect_ratio: normalizeAspect(cfg.aspect_ratio ?? input.aspect_ratio),
            motion_score: clampMotionScore(cfg.motion_score ?? input.motion_score),
            style: normalizeStyle(cfg.style ?? input.style),
            ...(duration !== undefined ? { duration_sec: duration } : {}),
          },
          ui_instruction: 'trigger_wave_loading_animation',
        },
      },
    };
  }

  return {
    ok: false,
    code: 'invalid_command',
    message:
      'Expected { "command": "GENERATE_MEDIA", "payload": ... } or { "tool": "generate_media", "type": "image|video", "prompt": "..." }.',
  };
}

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

/** Allows only HTTPS URLs to non-private hosts or safe relative /api/media/assets/ paths. */
export function validateSafeMediaAssetUrl(raw: string): ParseResult<string> {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) {
    return { ok: false, code: 'unsafe_asset_url', message: 'Invalid asset_url.' };
  }
  if (trimmed.startsWith('/api/media/assets/') || trimmed.startsWith('/chat/api/media/assets/')) {
    return { ok: true, value: trimmed };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, code: 'unsafe_asset_url', message: 'asset_url must be a valid URL.' };
  }
  if (parsed.protocol !== 'https:' || isBlockedHostname(parsed.hostname)) {
    return {
      ok: false,
      code: 'unsafe_asset_url',
      message: 'asset_url must use https:// on a public host.',
    };
  }
  return { ok: true, value: parsed.toString() };
}

export function isValidMediaJobId(jobId: string): boolean {
  return JOB_ID_RE.test(jobId);
}

export function signMediaWebhookPayload(rawBody: Buffer | string, secret: string): string {
  const hex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return `sha256=${hex}`;
}

export function verifyMediaWebhookSignature(
  rawBody: Buffer | string,
  header: string | undefined,
  secret: string,
): boolean {
  if (!header || !secret) {
    return false;
  }
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) {
    return false;
  }
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const received = Buffer.from(match[1], 'hex');
  if (expected.length !== received.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, received);
}

export function toPublicMediaJob(job: MediaJobRecord): PublicMediaJob {
  const { ownerUserId: _owner, ...pub } = job;
  return pub;
}

export class MediaProxyStore {
  private readonly jobs = new Map<string, MediaJobRecord>();
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  create(
    cmd: MediaCommand,
    ownerUserId: string,
    idPrefix = 'lc_gm_',
  ): MediaJobRecord {
    const jobId = `${idPrefix}${crypto.randomBytes(10).toString('hex')}`;
    const job: MediaJobRecord = {
      jobId,
      ownerUserId,
      mediaType: cmd.payload.media_type,
      prompt: cmd.payload.prompt,
      aspectRatio: cmd.payload.config.aspect_ratio,
      style: cmd.payload.config.style,
      status: 'queued',
      stage: 'Queued for ChatDPI orchestrator…',
      progressPct: 12,
      assetUrl: null,
      mimeType: null,
      modelUsed: null,
      errorCode: null,
      errorStatus: null,
      errorMessage: null,
      updatedAt: Date.now(),
      seq: 1,
    };
    this.jobs.set(jobId, job);
    this.evictOldest();
    return { ...job };
  }

  get(jobId: string): MediaJobRecord | null {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : null;
  }

  update(
    jobId: string,
    patch: Partial<Omit<MediaJobRecord, 'jobId' | 'ownerUserId' | 'seq' | 'updatedAt'>>,
  ): MediaJobRecord | null {
    const existing = this.jobs.get(jobId);
    if (!existing) {
      return null;
    }
    const next: MediaJobRecord = {
      ...existing,
      ...patch,
      updatedAt: Date.now(),
      seq: existing.seq + 1,
    };
    this.jobs.set(jobId, next);
    this.emitter.emit(jobId, { ...next });
    return { ...next };
  }

  subscribe(jobId: string, listener: (job: MediaJobRecord) => void): () => void {
    this.emitter.on(jobId, listener);
    return () => {
      this.emitter.off(jobId, listener);
    };
  }

  private evictOldest(): void {
    while (this.jobs.size > MAX_JOBS) {
      const oldestKey = this.jobs.keys().next().value;
      if (!oldestKey) {
        break;
      }
      this.jobs.delete(oldestKey);
    }
  }
}

export function resolveMediaProxyConfig(env: NodeJS.ProcessEnv = process.env): MediaProxyConfig {
  let upstream = env.MEDIA_PROXY_UPSTREAM_URL?.trim() || '';
  if (!upstream && env.CHATDPI_MCP_URL?.trim()) {
    try {
      upstream = new URL(env.CHATDPI_MCP_URL.trim()).origin;
    } catch {
      upstream = '';
    }
  }
  return {
    upstreamUrl: upstream ? upstream.replace(/\/+$/, '') : null,
    apiKey: env.CHATDPI_API_KEY?.trim() || null,
    webhookSecret: env.MEDIA_PROXY_WEBHOOK_SECRET?.trim() || null,
    publicBaseUrl: env.DOMAIN_SERVER?.trim().replace(/\/+$/, '') || null,
  };
}

interface AuthedUser {
  id?: string;
  _id?: { toString(): string } | string;
  role?: string;
}

function getCaller(req: Request): { userId: string; isAdmin: boolean } | null {
  const user = (req as Request & { user?: AuthedUser }).user;
  if (!user) {
    return null;
  }
  const rawId = user.id ?? (typeof user._id === 'string' ? user._id : user._id?.toString());
  if (!rawId) {
    return null;
  }
  return { userId: String(rawId), isAdmin: String(user.role ?? '').toUpperCase() === 'ADMIN' };
}

function writeSse(res: Response, event: string, data: unknown, id?: number): void {
  if (id !== undefined) {
    res.write(`id: ${id}\n`);
  }
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function setNoStoreHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
}

function initSseHeaders(res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, no-transform');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }
}

export interface MediaProxyDeps {
  getConfig?: () => MediaProxyConfig;
  fetchImpl?: typeof fetch;
  store?: MediaProxyStore;
}

export interface MediaProxyHandlers {
  health: (req: Request, res: Response) => void;
  generate: (req: Request, res: Response) => Promise<void>;
  webhook: (req: Request, res: Response) => void;
  getJob: (req: Request, res: Response) => Promise<void>;
  events: (req: Request, res: Response) => Promise<void>;
  store: MediaProxyStore;
}

const MAX_CONSECUTIVE_RELAY_ERRORS = 5;

export function createMediaProxyHandlers(deps: MediaProxyDeps = {}): MediaProxyHandlers {
  const getConfig = deps.getConfig ?? (() => resolveMediaProxyConfig());
  const fetchImpl = deps.fetchImpl ?? fetch;
  const store = deps.store ?? new MediaProxyStore();

  const health = (_req: Request, res: Response): void => {
    setNoStoreHeaders(res);
    const cfg = getConfig();
    res.status(200).json({
      ok: true,
      upstreamConfigured: Boolean(cfg.upstreamUrl && cfg.apiKey),
      webhookConfigured: Boolean(cfg.webhookSecret),
      cacheDisabled: true,
    });
  };

  const relayUpstreamJob = async (
    localJobId: string,
    upstreamJobId: string,
    cfg: MediaProxyConfig,
  ): Promise<void> => {
    const statusUrl = `${cfg.upstreamUrl}/api/media-proxy/jobs/${encodeURIComponent(upstreamJobId)}`;
    let consecutiveErrors = 0;
    for (let attempt = 0; attempt < 90; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 500 : 1500));
      let res: globalThis.Response;
      try {
        res = await fetchImpl(statusUrl, {
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Cache-Control': 'no-cache',
            'X-Request-Id': localJobId,
          },
        });
      } catch {
        consecutiveErrors += 1;
        if (consecutiveErrors >= MAX_CONSECUTIVE_RELAY_ERRORS) {
          store.update(localJobId, {
            status: 'error',
            stage: 'Upstream unreachable',
            errorCode: 'upstream_unreachable',
            errorStatus: 502,
            errorMessage: 'Lost connection to the ChatDPI media orchestrator.',
          });
          return;
        }
        continue;
      }
      if (!res.ok) {
        if (res.status === 404 || res.status === 401 || res.status === 403) {
          store.update(localJobId, {
            status: 'error',
            stage: 'Upstream status unavailable',
            errorCode: `upstream_${res.status}`,
            errorStatus: res.status,
            errorMessage: `Media orchestrator returned HTTP ${res.status}.`,
          });
          return;
        }
        consecutiveErrors += 1;
        if (consecutiveErrors >= MAX_CONSECUTIVE_RELAY_ERRORS) {
          store.update(localJobId, {
            status: 'error',
            stage: 'Upstream status error',
            errorCode: `upstream_${res.status}`,
            errorStatus: res.status,
            errorMessage: `Media orchestrator returned HTTP ${res.status} repeatedly.`,
          });
          return;
        }
        continue;
      }
      consecutiveErrors = 0;
      const snap = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!snap) {
        continue;
      }
      const status = String(snap.status ?? 'processing') as MediaJobStatus;
      const rawUrl = typeof snap.assetUrl === 'string' ? snap.assetUrl : null;
      let safeUrl: string | null = null;
      if (rawUrl) {
        const checked = validateSafeMediaAssetUrl(rawUrl);
        safeUrl = checked.ok ? checked.value : null;
      }
      if (status === 'complete' && !safeUrl) {
        store.update(localJobId, {
          status: 'error',
          stage: 'Missing valid asset URL',
          errorCode: 'missing_asset_url',
          errorStatus: 502,
          errorMessage: 'Media orchestrator completed without returning a valid asset URL.',
        });
        return;
      }
      store.update(localJobId, {
        status,
        stage: typeof snap.stage === 'string' ? snap.stage : 'Processing media…',
        progressPct: typeof snap.progressPct === 'number' ? snap.progressPct : 50,
        assetUrl: safeUrl,
        mimeType: typeof snap.mimeType === 'string' ? snap.mimeType : null,
        modelUsed: typeof snap.modelUsed === 'string' ? snap.modelUsed : null,
        errorCode: typeof snap.errorCode === 'string' ? snap.errorCode : null,
        errorStatus: typeof snap.errorStatus === 'number' ? snap.errorStatus : null,
        errorMessage: typeof snap.errorMessage === 'string' ? snap.errorMessage : null,
      });
      if (status === 'complete' || status === 'error') {
        return;
      }
    }
    store.update(localJobId, {
      status: 'error',
      stage: 'Timed out waiting for media generation',
      errorCode: 'upstream_timeout',
      errorStatus: 504,
      errorMessage: 'Media generation timed out before completing.',
    });
  };

  const generate = async (req: Request, res: Response): Promise<void> => {
    setNoStoreHeaders(res);
    const caller = getCaller(req);
    if (!caller) {
      res.status(401).json({ error: { code: 'unauthorized', message: 'Sign in to generate media.' } });
      return;
    }

    const parsed = parseMediaCommand(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: { code: parsed.code, message: parsed.message } });
      return;
    }

    const cfg = getConfig();
    if (!cfg.upstreamUrl || !cfg.apiKey) {
      res.status(503).json({
        error: {
          code: 'media_proxy_unconfigured',
          message: 'MEDIA_PROXY_UPSTREAM_URL and CHATDPI_API_KEY must be configured on the server.',
        },
      });
      return;
    }

    const cmd = parsed.value;
    const job = store.create(cmd, caller.userId);
    res.status(202).json({
      ...toPublicMediaJob(job),
      stream_url: `/api/media-proxy/events/${job.jobId}`,
      status_url: `/api/media-proxy/jobs/${job.jobId}`,
      webhook_url: '/api/media-proxy/webhook',
    });

    void (async () => {
      store.update(job.jobId, {
        status: 'processing',
        stage:
          cmd.payload.media_type === 'video'
            ? 'Submitting video job to ChatDPI orchestrator…'
            : 'Submitting image job to ChatDPI orchestrator…',
        progressPct: 24,
      });
      try {
        const upRes = await fetchImpl(`${cfg.upstreamUrl}/api/media-proxy/generate`, {
          method: 'POST',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-cache',
            'X-Request-Id': job.jobId,
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          body: JSON.stringify(cmd),
        });
        const data = (await upRes.json().catch(() => null)) as Record<string, unknown> | null;
        if (!upRes.ok || !data || typeof data.jobId !== 'string') {
          const errObj = data && isRecord(data.error) ? data.error : null;
          store.update(job.jobId, {
            status: 'error',
            stage: 'Media orchestrator rejected request',
            errorCode: typeof errObj?.code === 'string' ? errObj.code : `upstream_${upRes.status}`,
            errorStatus: upRes.status,
            errorMessage:
              typeof errObj?.message === 'string'
                ? errObj.message
                : `Media orchestrator returned HTTP ${upRes.status}.`,
          });
          return;
        }
        await relayUpstreamJob(job.jobId, data.jobId, cfg);
      } catch {
        store.update(job.jobId, {
          status: 'error',
          stage: 'Could not reach media orchestrator',
          errorCode: 'upstream_unreachable',
          errorStatus: 502,
          errorMessage: 'Failed to contact the ChatDPI media orchestrator.',
        });
      }
    })();
  };

  const webhook = (req: Request, res: Response): void => {
    setNoStoreHeaders(res);
    const cfg = getConfig();
    if (!cfg.webhookSecret) {
      res.status(503).json({
        error: {
          code: 'webhook_unconfigured',
          message: 'MEDIA_PROXY_WEBHOOK_SECRET is not configured on the server.',
        },
      });
      return;
    }

    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? Buffer.from(req.body, 'utf8')
        : null;
    if (!rawBody) {
      res.status(400).json({
        error: { code: 'invalid_raw_body', message: 'Webhook body must be raw JSON bytes.' },
      });
      return;
    }

    const sig = req.header('x-chatdpi-signature');
    if (!verifyMediaWebhookSignature(rawBody, sig, cfg.webhookSecret)) {
      res.status(401).json({
        error: { code: 'invalid_signature', message: 'Missing or invalid webhook signature.' },
      });
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      res.status(400).json({ error: { code: 'invalid_json', message: 'Malformed JSON body.' } });
      return;
    }
    if (!isRecord(payload)) {
      res.status(400).json({ error: { code: 'invalid_payload', message: 'Expected JSON object.' } });
      return;
    }

    const jobId = typeof payload.job_id === 'string' ? payload.job_id : '';
    if (!isValidMediaJobId(jobId)) {
      res.status(400).json({ error: { code: 'invalid_job_id', message: 'Invalid job_id.' } });
      return;
    }

    const status = payload.status;
    if (status !== 'queued' && status !== 'processing' && status !== 'complete' && status !== 'error') {
      res.status(400).json({ error: { code: 'invalid_status', message: 'Invalid job status.' } });
      return;
    }

    let assetUrl: string | null | undefined;
    if (typeof payload.asset_url === 'string' && payload.asset_url.trim()) {
      const checked = validateSafeMediaAssetUrl(payload.asset_url);
      if (!checked.ok) {
        res.status(400).json({ error: { code: checked.code, message: checked.message } });
        return;
      }
      assetUrl = checked.value;
    }

    const existing = store.get(jobId);
    if (!existing) {
      res.status(404).json({ error: { code: 'job_not_found', message: 'Media job not found.' } });
      return;
    }

    const updated = store.update(jobId, {
      status,
      stage:
        typeof payload.stage === 'string'
          ? payload.stage.slice(0, 180)
          : status === 'complete'
            ? 'Complete'
            : status === 'error'
              ? 'Generation failed'
              : 'Processing…',
      progressPct:
        typeof payload.progress_pct === 'number'
          ? Math.max(0, Math.min(100, Math.round(payload.progress_pct)))
          : status === 'complete'
            ? 100
            : existing.progressPct,
      ...(assetUrl !== undefined ? { assetUrl } : {}),
      ...(typeof payload.mime_type === 'string' ? { mimeType: payload.mime_type } : {}),
      ...(typeof payload.model_used === 'string' ? { modelUsed: payload.model_used } : {}),
      ...(typeof payload.error_code === 'string' ? { errorCode: payload.error_code } : {}),
      ...(typeof payload.error_status === 'number' ? { errorStatus: payload.error_status } : {}),
      ...(typeof payload.error_message === 'string'
        ? { errorMessage: payload.error_message.slice(0, 400) }
        : {}),
    });

    res.status(200).json({ ok: true, job: updated ? toPublicMediaJob(updated) : null });
  };

  const getJob = async (req: Request, res: Response): Promise<void> => {
    setNoStoreHeaders(res);
    const caller = getCaller(req);
    if (!caller) {
      res.status(401).json({ error: { code: 'unauthorized', message: 'Sign in required.' } });
      return;
    }
    const jobId = String(req.params.jobId ?? '');
    if (!isValidMediaJobId(jobId)) {
      res.status(400).json({ error: { code: 'invalid_job_id', message: 'Invalid jobId.' } });
      return;
    }

    const local = store.get(jobId);
    if (local) {
      if (!caller.isAdmin && local.ownerUserId !== caller.userId) {
        res.status(403).json({ error: { code: 'forbidden', message: 'Access denied.' } });
        return;
      }
      res.status(200).json(toPublicMediaJob(local));
      return;
    }

    const cfg = getConfig();
    if (jobId.startsWith('gm_') && cfg.upstreamUrl && cfg.apiKey) {
      try {
        const upRes = await fetchImpl(
          `${cfg.upstreamUrl}/api/media-proxy/jobs/${encodeURIComponent(jobId)}`,
          {
            cache: 'no-store',
            headers: {
              Authorization: `Bearer ${cfg.apiKey}`,
              'Cache-Control': 'no-cache',
            },
          },
        );
        const text = await upRes.text();
        res.status(upRes.status).type('application/json').send(text);
        return;
      } catch {
        res.status(502).json({
          error: { code: 'upstream_unreachable', message: 'Could not reach media orchestrator.' },
        });
        return;
      }
    }

    res.status(404).json({ error: { code: 'job_not_found', message: 'Media job not found.' } });
  };

  const events = async (req: Request, res: Response): Promise<void> => {
    const caller = getCaller(req);
    if (!caller) {
      setNoStoreHeaders(res);
      res.status(401).json({ error: { code: 'unauthorized', message: 'Sign in required.' } });
      return;
    }
    const jobId = String(req.params.jobId ?? '');
    if (!isValidMediaJobId(jobId)) {
      setNoStoreHeaders(res);
      res.status(400).json({ error: { code: 'invalid_job_id', message: 'Invalid jobId.' } });
      return;
    }

    const local = store.get(jobId);
    if (local) {
      if (!caller.isAdmin && local.ownerUserId !== caller.userId) {
        setNoStoreHeaders(res);
        res.status(403).json({ error: { code: 'forbidden', message: 'Access denied.' } });
        return;
      }
      initSseHeaders(res);
      writeSse(
        res,
        local.status === 'complete' ? 'complete' : local.status === 'error' ? 'error' : 'status',
        toPublicMediaJob(local),
        local.seq,
      );
      if (local.status === 'complete' || local.status === 'error') {
        res.end();
        return;
      }

      let closed = false;
      const keepAlive = setInterval(() => {
        if (!closed) {
          res.write(': keep-alive\n\n');
        }
      }, 15_000);
      const timeout = setTimeout(() => {
        cleanup();
      }, 180_000);
      const unsubscribe = store.subscribe(jobId, (next) => {
        if (closed) {
          return;
        }
        const ev = next.status === 'complete' ? 'complete' : next.status === 'error' ? 'error' : 'status';
        writeSse(res, ev, toPublicMediaJob(next), next.seq);
        if (next.status === 'complete' || next.status === 'error') {
          cleanup();
        }
      });
      const cleanup = () => {
        if (closed) {
          return;
        }
        closed = true;
        clearInterval(keepAlive);
        clearTimeout(timeout);
        unsubscribe();
        try {
          res.end();
        } catch {
          /* already ended */
        }
      };
      req.on('close', cleanup);
      return;
    }

    // Proxy upstream ChatDPI-Platform gm_* SSE streams while keeping CHATDPI_API_KEY server-side.
    const cfg = getConfig();
    if (jobId.startsWith('gm_') && cfg.upstreamUrl && cfg.apiKey) {
      const controller = new AbortController();
      req.on('close', () => controller.abort());
      try {
        const upRes = await fetchImpl(
          `${cfg.upstreamUrl}/api/media-proxy/events/${encodeURIComponent(jobId)}`,
          {
            cache: 'no-store',
            headers: {
              Authorization: `Bearer ${cfg.apiKey}`,
              Accept: 'text/event-stream',
              'Cache-Control': 'no-cache',
            },
            signal: controller.signal,
          },
        );
        if (!upRes.ok || !upRes.body) {
          setNoStoreHeaders(res);
          const text = await upRes.text().catch(() => '');
          res.status(upRes.status).type('application/json').send(text);
          return;
        }
        initSseHeaders(res);
        const reader = upRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          res.write(Buffer.from(value));
        }
        res.end();
        return;
      } catch {
        if (!res.headersSent) {
          setNoStoreHeaders(res);
          res.status(502).json({
            error: { code: 'upstream_unreachable', message: 'Could not reach media event stream.' },
          });
        } else {
          res.end();
        }
        return;
      }
    }

    setNoStoreHeaders(res);
    res.status(404).json({ error: { code: 'job_not_found', message: 'Media job not found.' } });
  };

  return { health, generate, webhook, getJob, events, store };
}
