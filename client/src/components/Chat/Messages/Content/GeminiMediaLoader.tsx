import React, { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactElement } from 'react';

export type MediaKind = 'image' | 'video';

export interface GeminiMediaCardProps {
  kind: MediaKind;
  src?: string | null;
  alt?: string;
  aspectRatio?: string;
  isLoading?: boolean;
  statusText?: string;
  errorMessage?: string | null;
  errorStatus?: number | null;
  onRegenerate?: () => void;
  onDownload?: () => void;
  onRetry?: () => void;
  hideHeader?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export type GeminiMediaLoaderProps = GeminiMediaCardProps;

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

/**
 * Matches Gemini API / Veo aspect ratio tokens (1:1, 16:9, 9:16, 4:3, 3:4, 3:2,
 * 2:3, 4:5, 5:4, 21:9, 1:4, 4:1, 1:8, 8:1, etc.) dynamically with zero box traps.
 */
export function aspectStyle(kind: MediaKind, aspectRatio?: string): CSSProperties {
  const ratio =
    aspectRatio && /^\d+:\d+$/.test(aspectRatio.trim())
      ? aspectRatio.trim().replace(':', ' / ')
      : kind === 'video'
        ? '16 / 9'
        : '1 / 1';

  return { aspectRatio: ratio };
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

export function GeminiMediaCard({
  kind,
  src,
  alt = 'Generated media',
  aspectRatio,
  isLoading = false,
  statusText,
  errorMessage,
  errorStatus,
  onRegenerate,
  onDownload,
  onRetry,
  hideHeader = false,
  className = '',
  children,
}: GeminiMediaCardProps): ReactElement {
  const safeSrc = src && isSafeShimmerUrl(src) ? src : null;
  const hasError = Boolean(errorMessage);
  const [loaded, setLoaded] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!safeSrc) {
      setLoaded(false);
      return;
    }
    if (kind === 'image' && imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
      return;
    }
    if (kind === 'video' && videoRef.current && videoRef.current.readyState >= 2) {
      setLoaded(true);
      return;
    }
    setLoaded(false);
  }, [kind, safeSrc]);

  const isReady = Boolean(safeSrc && loaded && !hasError);
  const showShimmer = !hasError && (isLoading || !safeSrc || !loaded);
  const frameState = hasError ? 'error' : isReady ? 'ready' : 'loading';
  const handleRetry = onRetry ?? onRegenerate;

  return (
    <div className={`my-2 w-full ${className}`.trim()}>
      {showShimmer && !hideHeader && (
        <div className="text-text-secondary mb-2 flex items-center gap-2 text-sm">
          <span className="inline-block h-2 w-2 rounded-full bg-blue-500 motion-safe:animate-pulse" />
          <span>
            {statusText ?? (kind === 'video' ? 'Generating your video...' : 'Creating your image...')}
          </span>
        </div>
      )}

      <div
        className="gemini-media-frame relative"
        data-state={frameState}
        data-gemini-media-loader={kind}
        style={aspectStyle(kind, aspectRatio)}
        role={showShimmer ? 'status' : hasError ? 'alert' : undefined}
        aria-busy={showShimmer ? true : undefined}
        aria-live={showShimmer ? 'polite' : undefined}
        aria-label={showShimmer ? (kind === 'video' ? 'Generating video' : 'Generating image') : undefined}
      >
        {safeSrc && kind === 'image' && !hasError && (
          <img
            ref={imgRef}
            src={safeSrc}
            alt={alt}
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(false)}
            className={`block h-full w-full object-cover transition-opacity duration-300 ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {safeSrc && kind === 'video' && !hasError && (
          <video
            ref={videoRef}
            src={safeSrc}
            controls
            playsInline
            onLoadedData={() => setLoaded(true)}
            onError={() => setLoaded(false)}
            className={`block h-full w-full object-cover transition-opacity duration-300 ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {!safeSrc && !hasError && children}

        {hasError && (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#161b26] p-6 text-center text-white">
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
            {handleRetry ? (
              <button
                type="button"
                onClick={handleRetry}
                className="rounded-full bg-blue-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-400"
              >
                Try again
              </button>
            ) : null}
          </div>
        )}
      </div>

      {isReady && (onRegenerate || onDownload) && (
        <div className="mt-2 flex items-center gap-2">
          {onRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              className="border-border-light hover:bg-surface-hover rounded-full border px-3 py-1 text-xs font-medium"
            >
              Regenerate
            </button>
          )}
          {onDownload && (
            <button
              type="button"
              onClick={onDownload}
              className="border-border-light hover:bg-surface-hover rounded-full border px-3 py-1 text-xs font-medium"
            >
              Download
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Backwards-compatible alias delegating to the full-width GeminiMediaCard. */
export function GeminiMediaLoader(props: GeminiMediaLoaderProps): ReactElement {
  return <GeminiMediaCard {...props} />;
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
  if (typeof args.aspectRatio === 'string' && /^\d+:\d+$/.test(args.aspectRatio.trim())) {
    return args.aspectRatio.trim();
  }
  if (typeof args.aspect_ratio === 'string' && /^\d+:\d+$/.test(args.aspect_ratio.trim())) {
    return args.aspect_ratio.trim();
  }
  if (typeof args.size === 'string') {
    const [rawW, rawH] = args.size.toLowerCase().split('x');
    const w = Number.parseInt(rawW ?? '', 10);
    const h = Number.parseInt(rawH ?? '', 10);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      const ratio = w / h;
      if (Math.abs(ratio - 21 / 9) < 0.15) return '21:9';
      if (Math.abs(ratio - 16 / 9) < 0.12) return '16:9';
      if (Math.abs(ratio - 9 / 16) < 0.08) return '9:16';
      if (Math.abs(ratio - 4 / 3) < 0.1) return '4:3';
      if (Math.abs(ratio - 3 / 4) < 0.08) return '3:4';
      if (Math.abs(ratio - 3 / 2) < 0.1) return '3:2';
      if (Math.abs(ratio - 2 / 3) < 0.08) return '2:3';
      if (Math.abs(ratio - 5 / 4) < 0.08) return '5:4';
      if (Math.abs(ratio - 4 / 5) < 0.08) return '4:5';
      if (Math.abs(ratio - 1) < 0.1) return '1:1';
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
    <GeminiMediaCard
      kind={isVideo ? 'video' : 'image'}
      aspectRatio={aspectRatio}
      src={mediaUrl}
      isLoading={stillPending}
    />
  );
}

export default GeminiMediaCard;
