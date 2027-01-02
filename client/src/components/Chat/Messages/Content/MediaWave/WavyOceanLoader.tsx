import React from 'react';
import type { ReactElement } from 'react';
import GeminiMediaLoader from '../GeminiMediaLoader';
import type { MediaAspectRatio, MediaKind } from './mediaCommandParser';

export type WaveStatus = 'idle' | 'queued' | 'processing' | 'complete' | 'error';

export interface WavyOceanLoaderProps {
  status: WaveStatus;
  mediaType: MediaKind;
  stageLabel?: string;
  progressPct?: number;
  aspectRatio?: MediaAspectRatio;
  errorMessage?: string | null;
  errorStatus?: number | null;
  onRetry?: () => void;
  children?: React.ReactNode;
}

/**
 * Compatibility wrapper that now renders the Gemini Material You shimmer loader
 * while preserving the `data-wave-status` attribute and props for existing callers.
 */
export default function WavyOceanLoader({
  status,
  mediaType,
  stageLabel,
  aspectRatio = '16:9',
  errorMessage,
  errorStatus,
  onRetry,
  children,
}: WavyOceanLoaderProps): ReactElement {
  return (
    <div data-wave-status={status}>
      <GeminiMediaLoader
        kind={mediaType}
        aspectRatio={aspectRatio}
        statusText={stageLabel}
        errorMessage={status === 'error' ? (errorMessage ?? 'Generation did not complete.') : null}
        errorStatus={errorStatus}
        onRetry={onRetry}
      >
        {children}
      </GeminiMediaLoader>
    </div>
  );
}
