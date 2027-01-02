import React, { useEffect, useRef } from 'react';
import type { ReactElement } from 'react';

export type MediaKind = 'image' | 'video';

export interface GeminiMediaLoaderProps {
  kind: MediaKind;
  aspectRatio?: string;
  src?: string | null;
  alt?: string;
  statusText?: string;
  errorMessage?: string | null;
  errorStatus?: number | null;
  onRetry?: () => void;
  hideHeader?: boolean;
  className?: string;
  children?: React.ReactNode;
}

const IMAGE_TOOLS = new Set(['dalle', 'image_gen', 'generate_image', 'gemini_image']);
const VIDEO_TOOLS = new Set(['veo', 'video_gen', 'generate_video', 'gemini_video']);
const NON_GENERATION_IMAGE_TOOLS = new Set([
  'image_vision',
  'view_image',
  'analyze_image',
  'describe_image',
  'read_image',
  'inspect_image',
  'upload_image',
]);

function getAspectClass(kind: MediaKind, aspectRatio?: string): string {
  switch (aspectRatio) {
    case '16:9':
      return 'aspect-video';
    case '9:16':
      return 'aspect-[9/16] max-w-[320px]';
    case '4:3':
      return 'aspect-[4/3]';
    case '1:1':
      return 'aspect-square';
    case '4:5':
      return 'aspect-[4/5] max-w-[360px]';
    case '3:2':
      return 'aspect-[3/2]';
    default:
      return kind === 'video' ? 'aspect-video' : 'aspect-square';
  }
}

function getMaxWidthClass(kind: MediaKind, aspectRatio?: string): string {
  if (aspectRatio === '9:16' || aspectRatio === '4:5') {
    return '';
  }
  return kind === 'video' ? 'max-w-[560px]' : 'max-w-[420px]';
}

export function isSafeShimmerUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) {
    return false;
  }
  if (
    trimmed.startsWith('/api/media/assets/') ||
    trimmed.startsWith('/chat/api/media/assets/') ||
    trimmed.startsWith('/images/') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('blob:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function GeminiMediaLoader({
  kind,
  aspectRatio,
  src,
  alt = 'Generated media',
  statusText,
  errorMessage,
  errorStatus,
  onRetry,
  hideHeader = false,
  className = '',
  children,
}: GeminiMediaLoaderProps): ReactElement {
  const isVideo = kind === 'video';
  const aspectClass = getAspectClass(kind, aspectRatio);
  const maxWidthClass = getMaxWidthClass(kind, aspectRatio);
  const safeSrc = src && isSafeShimmerUrl(src) ? src : null;
  const hasError = Boolean(errorMessage);
  const isPending = !safeSrc && !hasError;

  const imgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!safeSrc) {
      return;
    }
    if (!isVideo && imgRef.current) {
      if (imgRef.current.complete && imgRef.current.naturalWidth > 0) {
        imgRef.current.dataset.loaded = 'true';
      } else {
        delete imgRef.current.dataset.loaded;
      }
    }
    if (isVideo && videoRef.current) {
      if (videoRef.current.readyState >= 2) {
        videoRef.current.dataset.loaded = 'true';
      } else {
        delete videoRef.current.dataset.loaded;
      }
    }
  }, [isVideo, safeSrc]);

  return (
    <div className={`my-2 flex flex-col gap-2 ${className}`.trim()}>
      {isPending && !hideHeader && (
        <div className="text-text-secondary flex items-center gap-2 text-sm">
          <svg
            className="gemini-sparkle h-4 w-4 text-blue-500"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z" />
          </svg>
          <span>
            {statusText ?? (isVideo ? 'Generating your video...' : 'Creating your image...')}
          </span>
        </div>
      )}

      <div
        className={`gemini-media-skeleton relative w-full overflow-hidden rounded-3xl ${maxWidthClass} ${aspectClass}`.trim()}
        role={isPending ? 'status' : hasError ? 'alert' : undefined}
        aria-busy={isPending ? true : undefined}
        aria-live={isPending ? 'polite' : undefined}
        aria-label={isPending ? (isVideo ? 'Generating video' : 'Generating image') : undefined}
        data-gemini-media-loader={kind}
        data-loader-state={hasError ? 'error' : isPending ? 'loading' : 'ready'}
      >
        {safeSrc && isVideo && (
          <video
            ref={videoRef}
            src={safeSrc}
            controls
            playsInline
            className="h-full w-full object-cover opacity-0 transition-opacity duration-500 ease-out data-[loaded=true]:opacity-100"
            onLoadedData={(e) => {
              e.currentTarget.dataset.loaded = 'true';
            }}
          />
        )}

        {safeSrc && !isVideo && (
          <img
            ref={imgRef}
            src={safeSrc}
            alt={alt}
            className="h-full w-full object-cover opacity-0 transition-opacity duration-500 ease-out data-[loaded=true]:opacity-100"
            onLoad={(e) => {
              e.currentTarget.dataset.loaded = 'true';
            }}
          />
        )}

        {!safeSrc && !hasError && children}

        {hasError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0f172a] p-6 text-center text-white">
            <div className="space-y-1">
              <p className="text-sm font-semibold">
                {errorStatus === 402
                  ? 'Credits required for this generation'
                  : errorStatus === 503
                    ? 'Worker capacity unavailable'
                    : 'Generation did not complete'}
              </p>
              <p className="max-w-md text-xs leading-relaxed text-slate-300">{errorMessage}</p>
            </div>
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-full bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-400"
              >
                Try again
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function parseArgs(args: unknown): Record<string, unknown> {
  if (typeof args === 'string') {
    try {
      const parsed: unknown = JSON.parse(args);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
}

function parseOutputRecord(output: unknown): Record<string, unknown> | null {
  if (typeof output === 'string') {
    const trimmed = output.trim();
    if (!trimmed.startsWith('{')) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  if (output && typeof output === 'object') {
    return output as Record<string, unknown>;
  }
  return null;
}

function extractMediaUrl(output: unknown): string | null {
  if (typeof output === 'string') {
    const match = output.match(
      /https?:\/\/[^\s)"'<>]+|data:image\/[^\s)"'<>]+|blob:[^\s)"'<>]+|\/(?:chat\/)?api\/media\/assets\/[^\s)"'<>]+/,
    );
    return match && isSafeShimmerUrl(match[0]) ? match[0] : null;
  }
  if (output && typeof output === 'object') {
    const record = output as Record<string, unknown>;
    for (const key of ['url', 'videoUrl', 'imageUrl', 'uri', 'asset_url']) {
      const value = record[key];
      if (typeof value === 'string' && isSafeShimmerUrl(value)) {
        return value;
      }
    }
  }
  return null;
}

function isPendingOutput(output: unknown): boolean {
  const record = parseOutputRecord(output);
  if (!record) {
    return false;
  }
  const status = typeof record.status === 'string' ? record.status.toLowerCase() : '';
  return status === 'pending' || status === 'processing' || status === 'queued';
}

function inferAspectRatio(args: Record<string, unknown>): string | undefined {
  if (typeof args.aspectRatio === 'string' && args.aspectRatio.trim()) {
    return args.aspectRatio.trim();
  }
  if (typeof args.aspect_ratio === 'string' && args.aspect_ratio.trim()) {
    return args.aspect_ratio.trim();
  }
  if (typeof args.size === 'string') {
    const [rawW, rawH] = args.size.toLowerCase().split('x');
    const w = Number.parseInt(rawW ?? '', 10);
    const h = Number.parseInt(rawH ?? '', 10);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      const ratio = w / h;
      if (Math.abs(ratio - 16 / 9) < 0.12) {
        return '16:9';
      }
      if (Math.abs(ratio - 9 / 16) < 0.08) {
        return '9:16';
      }
      if (Math.abs(ratio - 4 / 3) < 0.1) {
        return '4:3';
      }
      if (Math.abs(ratio - 3 / 2) < 0.1) {
        return '3:2';
      }
      if (Math.abs(ratio - 4 / 5) < 0.08) {
        return '4:5';
      }
      if (Math.abs(ratio - 1) < 0.1) {
        return '1:1';
      }
    }
  }
  return undefined;
}

export function isMediaShimmerToolName(name: string | undefined | null): boolean {
  if (!name) {
    return false;
  }
  const lower = name.toLowerCase();
  const base = lower.split('_mcp_')[0];
  if (NON_GENERATION_IMAGE_TOOLS.has(base)) {
    return false;
  }
  if (VIDEO_TOOLS.has(base) || base.includes('video') || base.includes('veo')) {
    return true;
  }
  return IMAGE_TOOLS.has(base) || base.includes('image');
}

export function renderMediaToolShimmer(params: {
  name?: string;
  args?: unknown;
  output?: unknown;
  isSubmitting?: boolean;
  hasAttachment?: boolean;
}): ReactElement | null {
  const toolName = (params.name ?? '').toLowerCase();
  const base = toolName.split('_mcp_')[0];
  if (NON_GENERATION_IMAGE_TOOLS.has(base)) {
    return null;
  }
  const isVideo = VIDEO_TOOLS.has(base) || base.includes('video') || base.includes('veo');
  const isImage = !isVideo && (IMAGE_TOOLS.has(base) || base.includes('image'));

  if (!isImage && !isVideo) {
    return null;
  }

  const parsedArgs = parseArgs(params.args);
  const aspectRatio = inferAspectRatio(parsedArgs);
  const mediaUrl = params.hasAttachment ? null : extractMediaUrl(params.output);
  const stillPending = Boolean(params.isSubmitting) || isPendingOutput(params.output);

  if (!stillPending && !mediaUrl) {
    return null;
  }

  if (params.hasAttachment && !stillPending) {
    return null;
  }

  return (
    <GeminiMediaLoader
      kind={isVideo ? 'video' : 'image'}
      aspectRatio={aspectRatio}
      src={mediaUrl}
    />
  );
}

export default GeminiMediaLoader;
