import React, { useId, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Pause, Play, RefreshCw, Waves } from 'lucide-react';
import type { MediaAspectRatio, MediaKind } from './mediaCommandParser';
import './wavy-ocean.css';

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

const ASPECT_CLASS: Record<MediaAspectRatio, string> = {
  '16:9': 'aspect-video',
  '9:16': 'aspect-[9/16] max-w-[320px]',
  '1:1': 'aspect-square max-w-[440px]',
  '4:5': 'aspect-[4/5] max-w-[360px]',
  '3:2': 'aspect-[3/2]',
};

/**
 * Full-bleed Wavy Ocean SVG displacement overlay for LibreChat chat bubbles.
 * Dissolves smoothly via Framer Motion when `status === 'complete'`.
 */
export default function WavyOceanLoader({
  status,
  mediaType,
  stageLabel,
  progressPct = 0,
  aspectRatio = '16:9',
  errorMessage,
  errorStatus,
  onRetry,
  children,
}: WavyOceanLoaderProps) {
  const reactId = useId();
  const filterId = `lc-wave-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [paused, setPaused] = useState(false);

  const loading = status === 'queued' || status === 'processing';
  const clamped = Math.max(0, Math.min(100, Math.round(progressPct)));
  const label =
    stageLabel ||
    (status === 'queued'
      ? 'Queued for ChatDPI orchestrator…'
      : mediaType === 'video'
        ? 'Synthesizing cinematic video…'
        : 'Rendering photorealistic image…');

  return (
    <div
      className={`relative w-full overflow-hidden rounded-2xl border border-sky-400/25 bg-[#062847] shadow-md ${ASPECT_CLASS[aspectRatio]}`}
      data-wave-status={status}
    >
      <motion.div
        className="h-full w-full"
        initial={false}
        animate={{
          opacity: status === 'complete' ? 1 : 0,
          scale: status === 'complete' ? 1 : 1.03,
        }}
        transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </motion.div>

      <AnimatePresence>
        {loading ? (
          <motion.div
            key="wavy-overlay"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.02 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className={`wavy-ocean-surface flex flex-col justify-between p-4 ${paused ? 'wavy-paused' : ''}`}
          >
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute h-0 w-0"
              focusable="false"
            >
              <defs>
                <filter id={filterId} x="-15%" y="-15%" width="130%" height="130%">
                  <feTurbulence
                    type="fractalNoise"
                    baseFrequency="0.012 0.032"
                    numOctaves="2"
                    seed="7"
                    result="waveNoise"
                  >
                    {!paused ? (
                      <animate
                        attributeName="baseFrequency"
                        dur="9s"
                        values="0.012 0.032;0.018 0.044;0.012 0.032"
                        repeatCount="indefinite"
                      />
                    ) : null}
                  </feTurbulence>
                  <feDisplacementMap
                    in="SourceGraphic"
                    in2="waveNoise"
                    scale="18"
                    xChannelSelector="R"
                    yChannelSelector="G"
                  />
                </filter>
              </defs>
            </svg>

            <div
              className="wavy-ocean-layer wavy-ocean-caustic"
              style={{ filter: `url(#${filterId})` }}
            />

            <svg
              aria-hidden="true"
              viewBox="0 0 1200 320"
              preserveAspectRatio="none"
              className="wavy-ocean-layer wavy-ocean-band-a"
            >
              <path
                fill="rgba(56, 189, 248, 0.34)"
                d="M0,160 C180,90 340,230 560,155 C780,80 960,210 1200,130 L1200,320 L0,320 Z"
              />
            </svg>
            <svg
              aria-hidden="true"
              viewBox="0 0 1200 320"
              preserveAspectRatio="none"
              className="wavy-ocean-layer wavy-ocean-band-b"
            >
              <path
                fill="rgba(125, 211, 252, 0.28)"
                d="M0,185 C220,250 420,95 660,175 C900,255 1040,120 1200,170 L1200,320 L0,320 Z"
              />
            </svg>
            <svg
              aria-hidden="true"
              viewBox="0 0 1200 320"
              preserveAspectRatio="none"
              className="wavy-ocean-layer wavy-ocean-band-c"
            >
              <path
                fill="rgba(224, 242, 254, 0.22)"
                d="M0,210 C200,145 440,270 700,190 C920,125 1080,225 1200,185 L1200,320 L0,320 Z"
              />
            </svg>

            <div className="wavy-ocean-sheen" />

            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200/30 bg-[#062847]/70 px-3 py-1 text-xs font-semibold text-sky-50 backdrop-blur-md">
                <Waves className="size-3.5 text-sky-300" aria-hidden="true" />
                Generating {mediaType}
              </span>
              <button
                type="button"
                onClick={() => setPaused((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-200/30 bg-[#062847]/75 px-3 py-1 text-xs font-medium text-sky-50 backdrop-blur-md transition hover:bg-[#0b4a6f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
              >
                {paused ? (
                  <>
                    <Play className="size-3" aria-hidden="true" />
                    Play
                  </>
                ) : (
                  <>
                    <Pause className="size-3" aria-hidden="true" />
                    Pause
                  </>
                )}
              </button>
            </div>

            <div className="relative z-10 space-y-2 rounded-xl border border-sky-200/20 bg-[#041b30]/65 p-3 backdrop-blur-md">
              <div className="flex items-center justify-between gap-3 text-xs text-sky-50">
                <span className="truncate font-medium">{label}</span>
                <span className="shrink-0 font-mono text-sky-200">{clamped}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-sky-100/15">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-sky-400 via-cyan-300 to-sky-200"
                  initial={{ width: '10%' }}
                  animate={{ width: `${Math.max(10, clamped)}%` }}
                  transition={{ duration: 0.45, ease: 'easeOut' }}
                />
              </div>
            </div>
          </motion.div>
        ) : null}

        {status === 'error' ? (
          <motion.div
            key="wavy-error"
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0f172a] p-6 text-center text-white"
          >
            <div className="flex size-11 items-center justify-center rounded-full bg-rose-500/20 text-rose-300">
              <AlertCircle className="size-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">
                {errorStatus === 402
                  ? 'Credits required for this generation'
                  : errorStatus === 503
                    ? 'Worker capacity unavailable'
                    : 'Generation did not complete'}
              </p>
              <p className="max-w-md text-xs leading-relaxed text-slate-300">
                {errorMessage || 'Please check provider configuration and try again.'}
              </p>
            </div>
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Try again
              </button>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
