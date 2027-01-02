import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiBaseUrl } from 'librechat-data-provider';
import { GeminiMediaCard } from '../GeminiMediaLoader';
import {
  extractMediaToolOutput,
  isPlaceholderMediaPrompt,
  isSafeMediaUrl,
} from './mediaCommandParser';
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

const LEGACY_SESSION_PREFIX = 'chatdpi_media_job_';
const MAX_TRANSIENT_POLL_ERRORS = 4;

function apiUrl(path: string): string {
  const base = apiBaseUrl().replace(/\/+$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

/** Purge legacy prompt-prefix cache entries so prior stale/wrong assets never reappear. */
function purgeLegacyPromptCache(): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(LEGACY_SESSION_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    /* ignore storage access failures */
  }
}

function requestSignatureForCommand(cmd: CanonicalMediaCommand): string {
  if (cmd.job_id) {
    return `job:${cmd.job_id}`;
  }
  if (cmd.isPlaceholder || isPlaceholderMediaPrompt(cmd.payload.prompt)) {
    return 'placeholder';
  }
  return `cmd:${cmd.payload.media_type}:${cmd.payload.config.aspect_ratio}:${cmd.payload.config.style}:${cmd.payload.prompt}`;
}

/**
 * Renders inline image/video generation right inside a LibreChat message bubble
 * with the Gemini shimmer loading frame, SSE completion push, honest polling
 * error handling, and zero prompt-prefix client caching.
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
  const isPlaceholder = Boolean(
    command.isPlaceholder ||
      (mode !== 'job' && isPlaceholderMediaPrompt(command.payload.prompt)),
  );
  const requestSignature = useMemo(() => requestSignatureForCommand(command), [command]);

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
    mediaType === 'video' ? 'Generating your video...' : 'Creating your image...',
  );
  const [assetUrl, setAssetUrl] = useState<string | null>(
    resolved?.assetUrl && isSafeMediaUrl(resolved.assetUrl) ? resolved.assetUrl : null,
  );
  const [errorStatus, setErrorStatus] = useState<number | null>(resolved?.errorStatus ?? null);
  const [errorMessage, setErrorMessage] = useState<string | null>(resolved?.errorMessage ?? null);

  const esRef = useRef<EventSource | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    purgeLegacyPromptCache();
  }, []);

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
      if (snap.stage) {
        setStage(snap.stage);
      }
      if (snap.status === 'complete') {
        if (snap.assetUrl && isSafeMediaUrl(snap.assetUrl)) {
          setStatus('complete');
          setAssetUrl(snap.assetUrl);
          setErrorMessage(null);
          setErrorStatus(null);
        } else {
          setStatus('error');
          setAssetUrl(null);
          setErrorStatus(502);
          setErrorMessage('Media generation completed without a valid asset URL.');
        }
        cleanup();
      } else if (snap.status === 'error') {
        setStatus('error');
        setAssetUrl(null);
        setErrorStatus(snap.errorStatus ?? null);
        setErrorMessage(snap.errorMessage ?? 'Media generation did not complete.');
        cleanup();
      } else {
        setStatus(snap.status);
        if (snap.assetUrl && isSafeMediaUrl(snap.assetUrl)) {
          setAssetUrl(snap.assetUrl);
        }
      }
    },
    [cleanup],
  );

  const startPolling = useCallback(
    (statusPath: string) => {
      if (pollRef.current) {
        return;
      }
      let transientErrors = 0;
      pollRef.current = setInterval(async () => {
        try {
          const res = await fetch(apiUrl(statusPath), {
            credentials: 'include',
            cache: 'no-store',
            headers: { 'Cache-Control': 'no-cache' },
          });
          if (!res.ok) {
            if (res.status === 401 || res.status === 403 || res.status === 404) {
              setStatus('error');
              setAssetUrl(null);
              setErrorStatus(res.status);
              setErrorMessage(`Media job status check failed (HTTP ${res.status}).`);
              cleanup();
              return;
            }
            transientErrors += 1;
            if (transientErrors >= MAX_TRANSIENT_POLL_ERRORS) {
              setStatus('error');
              setAssetUrl(null);
              setErrorStatus(res.status);
              setErrorMessage(`Media job polling failed repeatedly (HTTP ${res.status}).`);
              cleanup();
            }
            return;
          }
          transientErrors = 0;
          const snap = (await res.json()) as JobSnapshot;
          applySnapshot(snap);
        } catch {
          transientErrors += 1;
          if (transientErrors >= MAX_TRANSIENT_POLL_ERRORS) {
            setStatus('error');
            setAssetUrl(null);
            setErrorStatus(502);
            setErrorMessage('Lost connection to LibreChat media-proxy while polling job status.');
            cleanup();
          }
        }
      }, 2000);
    },
    [applySnapshot, cleanup],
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

  const triggerGeneration = useCallback(async () => {
    if (isPlaceholder || isPlaceholderMediaPrompt(command.payload.prompt)) {
      setStatus('error');
      setAssetUrl(null);
      setErrorStatus(400);
      setErrorMessage('Cannot generate media from an empty or incomplete prompt.');
      return;
    }

    cleanup();
    setStatus('queued');
    setStage(mediaType === 'video' ? 'Generating your video...' : 'Creating your image...');
    setAssetUrl(null);
    setErrorMessage(null);
    setErrorStatus(null);

    try {
      const res = await fetch(apiUrl('/api/media-proxy/generate'), {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
          'X-Request-Nonce': `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        },
        body: JSON.stringify({
          command: command.command,
          payload: command.payload,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as JobSnapshot & {
        error?: { message?: string };
      };
      if (!res.ok || !data.jobId) {
        setStatus('error');
        setAssetUrl(null);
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
      setAssetUrl(null);
      setErrorStatus(502);
      setErrorMessage('Could not reach LibreChat media-proxy.');
    }
  }, [applySnapshot, cleanup, command, isPlaceholder, mediaType, subscribeToJob]);

  // Sync resolved props (trailing markdown resolution or completed MCP tool output).
  useEffect(() => {
    if (!resolved) {
      if (mode === 'tool' && !isSubmitting && toolOutput !== undefined && toolOutput !== '') {
        setStatus('error');
        setAssetUrl(null);
        setErrorMessage('Tool returned an unrecognized media output.');
      }
      return;
    }
    if (resolved.status === 'complete' && resolved.assetUrl && isSafeMediaUrl(resolved.assetUrl)) {
      cleanup();
      setStatus('complete');
      setAssetUrl(resolved.assetUrl);
      setErrorMessage(null);
      setErrorStatus(null);
    } else if (resolved.status === 'error') {
      cleanup();
      setStatus('error');
      setAssetUrl(null);
      setErrorStatus(resolved.errorStatus ?? null);
      setErrorMessage(resolved.errorMessage ?? 'Media generation did not complete.');
    }
  }, [cleanup, isSubmitting, mode, resolved, toolOutput]);

  // Attach SSE stream for backend-issued jobs (`mode="job"`) or submit real JSON commands (`mode="command"`).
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
    if (mode === 'command' && !isPlaceholder && startedSignatureRef.current !== requestSignature) {
      startedSignatureRef.current = requestSignature;
      void triggerGeneration();
    }
    return cleanup;
  }, [
    cleanup,
    command.job_id,
    isPlaceholder,
    mode,
    requestSignature,
    resolved,
    subscribeToJob,
    triggerGeneration,
  ]);

  const handleDownload = useCallback(() => {
    if (!assetUrl || typeof document === 'undefined') {
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = assetUrl;
    const ext = mediaType === 'video' ? 'mp4' : 'png';
    anchor.download = `chatdpi-${mediaType}-${Date.now()}.${ext}`;
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [assetUrl, mediaType]);

  return (
    <div
      className="my-2 w-full"
      data-media-wave-card={mediaType}
      data-wave-status={status}
    >
      <GeminiMediaCard
        kind={mediaType}
        aspectRatio={aspectRatio}
        src={status === 'complete' && assetUrl ? assetUrl : null}
        alt={isPlaceholder ? 'Preparing media request' : command.payload.prompt}
        isLoading={status === 'queued' || status === 'processing'}
        statusText={stage || undefined}
        errorMessage={status === 'error' ? errorMessage : null}
        errorStatus={errorStatus}
        onRetry={mode === 'tool' || isPlaceholder ? undefined : () => void triggerGeneration()}
        onRegenerate={
          status === 'complete' && assetUrl && mode !== 'tool' && !isPlaceholder
            ? () => void triggerGeneration()
            : undefined
        }
        onDownload={status === 'complete' && assetUrl ? handleDownload : undefined}
      />
    </div>
  );
}
