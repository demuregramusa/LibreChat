import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiBaseUrl } from 'librechat-data-provider';
import { Download, RefreshCw } from 'lucide-react';
import WavyOceanLoader from './WavyOceanLoader';
import { extractMediaToolOutput, isSafeMediaUrl } from './mediaCommandParser';
import type { CanonicalMediaCommand, MediaKind, MediaResolution } from './mediaCommandParser';
import type { WaveStatus } from './WavyOceanLoader';

interface JobSnapshot {
  jobId: string;
  mediaType?: MediaKind;
  status: 'queued' | 'processing' | 'complete' | 'error';
  stage?: string;
  progressPct?: number;
  assetUrl?: string | null;
  modelUsed?: string | null;
  errorStatus?: number | null;
  errorMessage?: string | null;
  stream_url?: string;
  status_url?: string;
}

export interface GenerativeMediaCardProps {
  command: CanonicalMediaCommand;
  mode: 'command' | 'job' | 'tool';
  toolOutput?: string | null;
  resolution?: MediaResolution;
  isSubmitting?: boolean;
}

const SESSION_PREFIX = 'chatdpi_media_job_';

function apiUrl(path: string): string {
  const base = apiBaseUrl().replace(/\/+$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

function cacheKeyForCommand(cmd: CanonicalMediaCommand): string {
  return `${SESSION_PREFIX}${cmd.payload.media_type}:${cmd.payload.config.aspect_ratio}:${cmd.payload.config.style}:${cmd.payload.prompt.slice(0, 120)}`;
}

function readCachedSnapshot(key: string): JobSnapshot | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as JobSnapshot) : null;
  } catch {
    return null;
  }
}

function writeCachedSnapshot(key: string, snap: JobSnapshot): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(key, JSON.stringify(snap));
  } catch {
    /* ignore storage quota failures */
  }
}

/**
 * Renders inline image/video generation right inside a LibreChat message bubble
 * with the Wavy Ocean loading overlay, SSE completion push, polling fallback,
 * and smooth Framer Motion dissolve-to-reveal.
 */
export default function GenerativeMediaCard({
  command,
  mode,
  toolOutput,
  resolution,
  isSubmitting = false,
}: GenerativeMediaCardProps) {
  const mediaType = resolution?.mediaType ?? command.payload.media_type;
  const aspectRatio = command.payload.config.aspect_ratio;
  const cacheKey = useMemo(() => cacheKeyForCommand(command), [command]);

  const initialToolRes = useMemo(
    () => (mode === 'tool' ? extractMediaToolOutput(toolOutput) : null),
    [mode, toolOutput],
  );
  const resolved = resolution ?? initialToolRes;

  const [status, setStatus] = useState<WaveStatus>(() => {
    if (resolved?.status === 'complete' && isSafeMediaUrl(resolved.assetUrl)) {
      return 'complete';
    }
    if (resolved?.status === 'error') {
      return 'error';
    }
    return 'processing';
  });
  const [stage, setStage] = useState<string>(
    mediaType === 'video' ? 'Synthesizing video waves…' : 'Rendering image…',
  );
  const [progressPct, setProgressPct] = useState<number>(22);
  const [assetUrl, setAssetUrl] = useState<string | null>(
    resolved?.assetUrl && isSafeMediaUrl(resolved.assetUrl) ? resolved.assetUrl : null,
  );
  const [modelUsed, setModelUsed] = useState<string | null>(resolved?.modelUsed ?? null);
  const [errorStatus, setErrorStatus] = useState<number | null>(resolved?.errorStatus ?? null);
  const [errorMessage, setErrorMessage] = useState<string | null>(resolved?.errorMessage ?? null);

  const esRef = useRef<EventSource | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedRef = useRef(false);

  const cleanup = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const applySnapshot = useCallback(
    (snap: JobSnapshot) => {
      setStatus(snap.status);
      if (snap.stage) {
        setStage(snap.stage);
      }
      if (typeof snap.progressPct === 'number') {
        setProgressPct(snap.progressPct);
      }
      if (snap.assetUrl && isSafeMediaUrl(snap.assetUrl)) {
        setAssetUrl(snap.assetUrl);
      }
      if (snap.modelUsed) {
        setModelUsed(snap.modelUsed);
      }
      if (snap.status === 'complete') {
        setErrorMessage(null);
        setErrorStatus(null);
        writeCachedSnapshot(cacheKey, snap);
        cleanup();
      } else if (snap.status === 'error') {
        setErrorStatus(snap.errorStatus ?? null);
        setErrorMessage(snap.errorMessage ?? 'Media generation did not complete.');
        writeCachedSnapshot(cacheKey, snap);
        cleanup();
      }
    },
    [cacheKey, cleanup],
  );

  const startPolling = useCallback(
    (statusPath: string) => {
      if (pollRef.current) {
        return;
      }
      pollRef.current = setInterval(async () => {
        try {
          const res = await fetch(apiUrl(statusPath), { credentials: 'include' });
          if (!res.ok) {
            return;
          }
          const snap = (await res.json()) as JobSnapshot;
          applySnapshot(snap);
        } catch {
          /* continue polling while transient errors resolve */
        }
      }, 2000);
    },
    [applySnapshot],
  );

  const subscribeToJob = useCallback(
    (streamPath: string, statusPath: string) => {
      cleanup();
      if (typeof EventSource !== 'undefined') {
        const es = new EventSource(apiUrl(streamPath), { withCredentials: true });
        esRef.current = es;
        const handleEvent = (ev: Event) => {
          try {
            applySnapshot(JSON.parse((ev as MessageEvent).data) as JobSnapshot);
          } catch {
            /* ignore malformed SSE frame */
          }
        };
        es.addEventListener('status', handleEvent);
        es.addEventListener('complete', handleEvent);
        es.addEventListener('error', () => {
          es.close();
          esRef.current = null;
          startPolling(statusPath);
        });
      } else {
        startPolling(statusPath);
      }
    },
    [applySnapshot, cleanup, startPolling],
  );

  const triggerGeneration = useCallback(
    async (force = false) => {
      if (force && typeof window !== 'undefined') {
        try {
          window.sessionStorage.removeItem(cacheKey);
        } catch {
          /* ignore */
        }
      }
      cleanup();
      setStatus('queued');
      setStage('Sending GENERATE_MEDIA command…');
      setProgressPct(14);
      setAssetUrl(null);
      setErrorMessage(null);
      setErrorStatus(null);

      try {
        const res = await fetch(apiUrl('/api/media-proxy/generate'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(command),
        });
        const data = (await res.json().catch(() => ({}))) as JobSnapshot & {
          error?: { message?: string };
        };
        if (!res.ok || !data.jobId) {
          setStatus('error');
          setErrorStatus(res.status);
          setErrorMessage(data.error?.message || `Media proxy returned HTTP ${res.status}.`);
          return;
        }
        applySnapshot(data);
        subscribeToJob(
          data.stream_url || `/api/media-proxy/events/${data.jobId}`,
          data.status_url || `/api/media-proxy/jobs/${data.jobId}`,
        );
      } catch {
        setStatus('error');
        setErrorMessage('Could not reach LibreChat media-proxy.');
      }
    },
    [applySnapshot, cacheKey, cleanup, command, subscribeToJob],
  );

  // Sync resolved props (trailing markdown resolution or completed MCP tool output).
  useEffect(() => {
    if (!resolved) {
      if (mode === 'tool' && !isSubmitting && toolOutput !== undefined && toolOutput !== '') {
        setStatus('error');
        setErrorMessage('Tool returned an unrecognized media output.');
      }
      return;
    }
    if (resolved.status === 'complete' && resolved.assetUrl && isSafeMediaUrl(resolved.assetUrl)) {
      cleanup();
      setStatus('complete');
      setAssetUrl(resolved.assetUrl);
      if (resolved.modelUsed) {
        setModelUsed(resolved.modelUsed);
      }
      setProgressPct(100);
    } else if (resolved.status === 'error') {
      cleanup();
      setStatus('error');
      setErrorStatus(resolved.errorStatus ?? null);
      setErrorMessage(resolved.errorMessage ?? 'Media generation did not complete.');
    }
  }, [cleanup, isSubmitting, mode, resolved, toolOutput]);

  // Attach SSE stream for backend-issued jobs (`mode="job"`) or submit raw JSON commands (`mode="command"`).
  useEffect(() => {
    if (resolved) {
      return cleanup;
    }
    if (mode === 'job' && command.job_id) {
      subscribeToJob(
        `/api/media-proxy/events/${command.job_id}`,
        `/api/media-proxy/jobs/${command.job_id}`,
      );
      return cleanup;
    }
    if (mode === 'command' && !startedRef.current) {
      startedRef.current = true;
      const cached = readCachedSnapshot(cacheKey);
      if (cached && (cached.status === 'complete' || cached.status === 'error')) {
        applySnapshot(cached);
        return cleanup;
      }
      if (cached?.jobId) {
        subscribeToJob(
          `/api/media-proxy/events/${cached.jobId}`,
          `/api/media-proxy/jobs/${cached.jobId}`,
        );
        return cleanup;
      }
      void triggerGeneration(false);
    }
    return cleanup;
  }, [applySnapshot, cacheKey, cleanup, command.job_id, mode, resolved, subscribeToJob, triggerGeneration]);

  return (
    <div
      className="my-2.5 w-full max-w-2xl space-y-2 rounded-2xl border border-border-light bg-surface-secondary p-3 shadow-sm"
      data-media-wave-card={mediaType}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
        <span className="font-semibold text-text-primary">
          {mediaType === 'video' ? 'Video Generation' : 'Image Generation'} &middot; {aspectRatio}{' '}
          &middot; {command.payload.config.style}
        </span>
        {modelUsed ? (
          <span className="rounded-full bg-surface-tertiary px-2.5 py-0.5 font-medium text-text-secondary">
            {modelUsed}
          </span>
        ) : null}
      </div>

      <WavyOceanLoader
        status={status}
        mediaType={mediaType}
        stageLabel={stage}
        progressPct={progressPct}
        aspectRatio={aspectRatio}
        errorMessage={errorMessage}
        errorStatus={errorStatus}
        onRetry={mode === 'tool' ? undefined : () => void triggerGeneration(true)}
      >
        {assetUrl && mediaType === 'image' ? (
          <img
            src={assetUrl}
            alt={command.payload.prompt}
            className="h-full w-full object-cover"
          />
        ) : null}
        {assetUrl && mediaType === 'video' ? (
          <video
            src={assetUrl}
            controls
            playsInline
            autoPlay
            loop
            muted
            className="h-full w-full object-cover"
          />
        ) : null}
      </WavyOceanLoader>

      {status === 'complete' && assetUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <p className="min-w-0 flex-1 truncate text-xs text-text-secondary">
            {command.payload.prompt}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            {mode !== 'tool' ? (
              <button
                type="button"
                onClick={() => void triggerGeneration(true)}
                className="inline-flex items-center gap-1 rounded-full border border-border-medium bg-surface-primary px-3 py-1 text-xs font-medium text-text-primary transition hover:bg-surface-hover"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Regenerate
              </button>
            ) : null}
            <a
              href={assetUrl}
              download
              className="inline-flex items-center gap-1 rounded-full bg-[#165FD0] px-3 py-1 text-xs font-semibold text-white transition hover:bg-[#124EB0]"
            >
              <Download className="size-3.5" aria-hidden="true" />
              Download
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
