import React, { memo, useRef, useEffect } from 'react';
import { FADE_HYDRATION_THRESHOLD } from '@librechat/chat/components';
import { getRemarkPlugins, getRehypePlugins, getMarkdownComponents } from './markdownConfig';
import { useMessagePartsHost } from '~/Providers/MessagePartsHostContext';
import MarkdownErrorBoundary from './MarkdownErrorBoundary';
import MarkdownBlocks from './MarkdownBlocks';
import { useRehypeModules } from './rehype';
import GenerativeMediaCard from './MediaWave/GenerativeMediaCard';
import {
  hasGenerateMediaFence,
  splitGenerateMediaMessage,
} from './MediaWave/mediaCommandParser';

type TContentProps = {
  content: string;
  isLatestMessage: boolean;
};

function hashPromptKey(prompt: string): string {
  let hash = 5381;
  for (let i = 0; i < prompt.length; i += 1) {
    hash = ((hash << 5) + hash) ^ prompt.charCodeAt(i);
  }
  return `${prompt.length}-${(hash >>> 0).toString(36)}`;
}

const Markdown = memo(function Markdown({ content = '', isLatestMessage }: TContentProps) {
  const { useMessage, useLaTeXParsing, useSmoothStreaming } = useMessagePartsHost();
  const { isSubmitting = false } = useMessage();
  const smoothStreaming = useSmoothStreaming();
  const LaTeXParsing = useLaTeXParsing();
  const rehypeModules = useRehypeModules(content);
  const isInitializing = content === '';

  const streaming = isLatestMessage && isSubmitting;
  const animate = smoothStreaming && streaming;

  // Hydration signal for the fade: substantial content already present at the
  // render where `animate` flips on means resumed/switched-to/follow-up
  // content, which becomes the fade baseline instead of re-animating. The flag
  // is cleared after that render commits, so blocks mounting later in the same
  // stream (new paragraphs, however large) always animate.
  const prevAnimateRef = useRef(false);
  const hydratedRef = useRef(false);
  if (animate && !prevAnimateRef.current) {
    hydratedRef.current = content.length > FADE_HYDRATION_THRESHOLD;
  }
  prevAnimateRef.current = animate;
  useEffect(() => {
    if (animate) {
      hydratedRef.current = false;
    }
  }, [animate]);

  if (isInitializing) {
    return (
      <div className="absolute">
        <p className="relative">
          <span className={isLatestMessage ? 'result-thinking' : ''} />
        </p>
      </div>
    );
  }

  const mediaSegments = hasGenerateMediaFence(content)
    ? splitGenerateMediaMessage(content)
    : null;

  if (mediaSegments) {
    return (
      <div className="space-y-2">
        {mediaSegments.map((seg, idx) =>
          seg.kind === 'media' ? (
            <GenerativeMediaCard
              key={
                seg.command.job_id ??
                (seg.command.isPlaceholder
                  ? `media-pending-${idx}`
                  : `media-${idx}-${seg.command.payload.media_type}-${hashPromptKey(seg.command.payload.prompt)}`)
              }
              command={seg.command}
              mode={seg.command.job_id ? 'job' : 'command'}
              resolution={seg.resolution}
              isSubmitting={streaming}
            />
          ) : (
            <MarkdownErrorBoundary key={`md-${idx}`} content={seg.text} codeExecution={true}>
              <MarkdownBlocks
                content={seg.text}
                streaming={streaming}
                remarkPlugins={getRemarkPlugins(LaTeXParsing)}
                rehypePlugins={getRehypePlugins(rehypeModules)}
                components={getMarkdownComponents()}
                animate={animate}
                hydrated={hydratedRef.current}
              />
            </MarkdownErrorBoundary>
          ),
        )}
      </div>
    );
  }

  return (
    <MarkdownErrorBoundary content={content} codeExecution={true}>
      <MarkdownBlocks
        content={content}
        streaming={streaming}
        remarkPlugins={getRemarkPlugins(LaTeXParsing)}
        rehypePlugins={getRehypePlugins(rehypeModules)}
        components={getMarkdownComponents()}
        animate={animate}
        hydrated={hydratedRef.current}
      />
    </MarkdownErrorBoundary>
  );
});
Markdown.displayName = 'Markdown';

export default Markdown;
