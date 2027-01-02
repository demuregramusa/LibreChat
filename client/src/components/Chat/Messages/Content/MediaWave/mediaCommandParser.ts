export const SUPPORTED_MEDIA_ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:5', '3:2'] as const;
export type MediaAspectRatio = (typeof SUPPORTED_MEDIA_ASPECT_RATIOS)[number];
export type MediaKind = 'image' | 'video';

export interface CanonicalMediaCommand {
  command: 'GENERATE_MEDIA';
  job_id?: string;
  status?: 'queued' | 'processing' | 'complete' | 'error';
  isPlaceholder?: boolean;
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

const PLACEHOLDER_PROMPTS = new Set([
  'preparing media request…',
  'preparing media request...',
  'generating media…',
  'generating media...',
]);

export function isPlaceholderMediaPrompt(prompt: string | null | undefined): boolean {
  const normalized = (prompt ?? '').trim().toLowerCase();
  return !normalized || PLACEHOLDER_PROMPTS.has(normalized);
}

export interface MediaResolution {
  status: 'complete' | 'error';
  mediaType?: MediaKind;
  assetUrl?: string;
  mimeType?: string;
  modelUsed?: string;
  errorStatus?: number;
  errorMessage?: string;
}

export type MessageSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'media'; command: CanonicalMediaCommand; resolution?: MediaResolution };

const ASPECT_SET = new Set<string>(SUPPORTED_MEDIA_ASPECT_RATIOS);
const GENERATE_MEDIA_FENCE_RE = /```generate-media\s*\r?\n([\s\S]*?)(?:```|$)/i;
const MARKDOWN_IMAGE_RE = /!\[[^\]]*\]\(([^)\s]+)\)/;
const ASSET_URL_RE = /(https?:\/\/[^\s)"'<>]+\/api\/media\/assets\/[^\s)"'<>]+)/i;
const VIDEO_URL_RE = /(https?:\/\/[^\s)"'<>]+\.(?:mp4|webm|mov)(?:\?[^\s)"'<>]*)?)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeAspect(raw: unknown): MediaAspectRatio {
  if (typeof raw === 'string' && ASPECT_SET.has(raw)) {
    return raw as MediaAspectRatio;
  }
  return '16:9';
}

function clampMotion(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(1, Math.min(10, Math.round(n))) : 5;
}

/** Ensures only safe HTTPS media URLs or relative ChatDPI/LibreChat asset paths render in DOM. */
export function isSafeMediaUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) {
    return false;
  }
  if (trimmed.startsWith('/api/media/assets/') || trimmed.startsWith('/chat/api/media/assets/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isMediaToolName(name: string | undefined | null): boolean {
  if (!name) {
    return false;
  }
  const base = name.split('_mcp_')[0];
  return base === 'generate_media' || base === 'generate_image' || base === 'generate_video';
}

export function inferMediaTypeFromToolName(name: string | undefined | null): MediaKind {
  const base = (name ?? '').split('_mcp_')[0];
  return base === 'generate_video' ? 'video' : 'image';
}

/** Parses rigid GENERATE_MEDIA envelopes or Edge `{ tool: "generate_media", type, prompt }` JSON. */
export function parseMediaCommand(input: unknown): CanonicalMediaCommand | null {
  let obj: unknown = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed.startsWith('{')) {
      return null;
    }
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!isRecord(obj)) {
    return null;
  }

  if (obj.command === 'GENERATE_MEDIA' && isRecord(obj.payload)) {
    const p = obj.payload;
    const mediaType = p.media_type;
    const prompt = typeof p.prompt === 'string' ? p.prompt.trim() : '';
    if ((mediaType !== 'image' && mediaType !== 'video') || !prompt) {
      return null;
    }
    const cfg = isRecord(p.config) ? p.config : {};
    const jobId = typeof obj.job_id === 'string' && obj.job_id.trim() ? obj.job_id.trim() : undefined;
    const status =
      obj.status === 'queued' ||
      obj.status === 'processing' ||
      obj.status === 'complete' ||
      obj.status === 'error'
        ? obj.status
        : undefined;
    const duration = Number(cfg.duration_sec);
    return {
      command: 'GENERATE_MEDIA',
      ...(jobId ? { job_id: jobId } : {}),
      ...(status ? { status } : {}),
      payload: {
        media_type: mediaType,
        prompt,
        config: {
          aspect_ratio: normalizeAspect(cfg.aspect_ratio),
          motion_score: clampMotion(cfg.motion_score),
          style: typeof cfg.style === 'string' && cfg.style.trim() ? cfg.style.trim() : 'cinematic',
          ...(Number.isFinite(duration) && duration >= 2 && duration <= 15
            ? { duration_sec: Math.round(duration) }
            : {}),
        },
        ui_instruction: 'trigger_wave_loading_animation',
      },
    };
  }

  if (obj.tool === 'generate_media') {
    const mediaType = obj.type;
    const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : '';
    if ((mediaType !== 'image' && mediaType !== 'video') || !prompt) {
      return null;
    }
    const cfg = isRecord(obj.config) ? obj.config : {};
    const duration = Number(cfg.duration_sec ?? obj.duration_sec);
    return {
      command: 'GENERATE_MEDIA',
      payload: {
        media_type: mediaType,
        prompt,
        config: {
          aspect_ratio: normalizeAspect(cfg.aspect_ratio ?? obj.aspect_ratio),
          motion_score: clampMotion(cfg.motion_score ?? obj.motion_score),
          style:
            typeof (cfg.style ?? obj.style) === 'string' && String(cfg.style ?? obj.style).trim()
              ? String(cfg.style ?? obj.style).trim()
              : 'cinematic',
          ...(Number.isFinite(duration) && duration >= 2 && duration <= 15
            ? { duration_sec: Math.round(duration) }
            : {}),
        },
        ui_instruction: 'trigger_wave_loading_animation',
      },
    };
  }

  return null;
}

/** Extracts an asset URL or honest error from MCP tool output (JSON or markdown text). */
export function extractMediaToolOutput(output: string | null | undefined): MediaResolution | null {
  if (!output || typeof output !== 'string' || !output.trim()) {
    return null;
  }
  const trimmed = output.trim();

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const rawUrl =
        typeof parsed.url === 'string'
          ? parsed.url
          : typeof parsed.asset_url === 'string'
            ? parsed.asset_url
            : undefined;
      const mediaType =
        parsed.media_type === 'video' || parsed.media_type === 'image'
          ? parsed.media_type
          : undefined;
      if (parsed.ok === false || parsed.status === 'error' || (parsed.error && !rawUrl)) {
        return {
          status: 'error',
          mediaType,
          errorStatus: typeof parsed.status === 'number' ? parsed.status : undefined,
          errorMessage:
            typeof parsed.message === 'string'
              ? parsed.message
              : typeof parsed.error === 'string'
                ? parsed.error
                : 'Media generation did not complete.',
        };
      }
      if (rawUrl && isSafeMediaUrl(rawUrl)) {
        return {
          status: 'complete',
          mediaType,
          assetUrl: rawUrl,
          mimeType: typeof parsed.mime_type === 'string' ? parsed.mime_type : undefined,
          modelUsed: typeof parsed.model_used === 'string' ? parsed.model_used : undefined,
        };
      }
    } catch {
      /* fall through to markdown matching */
    }
  }

  const imgMatch = MARKDOWN_IMAGE_RE.exec(trimmed);
  if (imgMatch && isSafeMediaUrl(imgMatch[1])) {
    return { status: 'complete', mediaType: 'image', assetUrl: imgMatch[1] };
  }

  const vidMatch = VIDEO_URL_RE.exec(trimmed);
  if (vidMatch && isSafeMediaUrl(vidMatch[1])) {
    return { status: 'complete', mediaType: 'video', assetUrl: vidMatch[1] };
  }

  const assetMatch = ASSET_URL_RE.exec(trimmed);
  if (assetMatch && isSafeMediaUrl(assetMatch[1])) {
    const isVid = assetMatch[1].includes('/vid_') || /\.mp4|\.webm/i.test(assetMatch[1]);
    return { status: 'complete', mediaType: isVid ? 'video' : 'image', assetUrl: assetMatch[1] };
  }

  if (
    /generation failed|currently unavailable|credits required|could not complete/i.test(trimmed)
  ) {
    const is402 = /402|credits required/i.test(trimmed);
    const is503 = /503|capacity|unavailable/i.test(trimmed);
    return {
      status: 'error',
      errorStatus: is402 ? 402 : is503 ? 503 : undefined,
      errorMessage: trimmed.slice(0, 400),
    };
  }

  return null;
}

export function hasGenerateMediaFence(content: string): boolean {
  return content.includes('```generate-media');
}

/**
 * Splits a message containing a `generate-media` fence so the streaming wave block
 * and any trailing resolved asset/error merge into one inline GenerativeMediaCard.
 */
export function splitGenerateMediaMessage(content: string): MessageSegment[] | null {
  const match = GENERATE_MEDIA_FENCE_RE.exec(content);
  if (!match) {
    return null;
  }

  const before = content.slice(0, match.index).trim();
  const after = content.slice(match.index + match[0].length).trim();
  const parsed = parseMediaCommand(match[1]);

  if (!parsed) {
    // Still streaming the JSON header inside the fence — show an immediate ocean wave placeholder.
    if (!content.slice(match.index + '```generate-media'.length).includes('```')) {
      const mediaType: MediaKind = /"media_type"\s*:\s*"video"/.test(match[1]) ? 'video' : 'image';
      const segments: MessageSegment[] = [];
      if (before) {
        segments.push({ kind: 'markdown', text: before });
      }
      segments.push({
        kind: 'media',
        command: {
          command: 'GENERATE_MEDIA',
          status: 'processing',
          isPlaceholder: true,
          payload: {
            media_type: mediaType,
            prompt: 'Preparing media request…',
            config: { aspect_ratio: '16:9', motion_score: 5, style: 'cinematic' },
            ui_instruction: 'trigger_wave_loading_animation',
          },
        },
      });
      return segments;
    }
    return null;
  }

  const resolution = after ? extractMediaToolOutput(after) ?? undefined : undefined;
  const segments: MessageSegment[] = [];
  if (before) {
    segments.push({ kind: 'markdown', text: before });
  }
  segments.push({ kind: 'media', command: parsed, resolution });
  if (after && !resolution) {
    segments.push({ kind: 'markdown', text: after });
  }
  return segments;
}
