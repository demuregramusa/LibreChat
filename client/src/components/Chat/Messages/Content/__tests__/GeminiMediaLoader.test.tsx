import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  GeminiMediaCard,
  GeminiMediaLoader,
  aspectStyle,
  isMediaShimmerToolName,
  renderMediaToolShimmer,
} from '../GeminiMediaLoader';

describe('GeminiMediaCard & GeminiMediaLoader', () => {
  it('computes dynamic CSS aspectRatio without max-width box traps', () => {
    expect(aspectStyle('image')).toEqual({ aspectRatio: '1 / 1' });
    expect(aspectStyle('video')).toEqual({ aspectRatio: '16 / 9' });
    expect(aspectStyle('image', '4:3')).toEqual({ aspectRatio: '4 / 3' });
    expect(aspectStyle('image', '21:9')).toEqual({ aspectRatio: '21 / 9' });
    expect(aspectStyle('video', '9:16')).toEqual({ aspectRatio: '9 / 16' });
    expect(aspectStyle('image', 'invalid')).toEqual({ aspectRatio: '1 / 1' });
  });

  it('renders full-width loading frame with data-state="loading" and zero max-w-[420px] clamp', () => {
    render(<GeminiMediaCard kind="image" />);
    expect(screen.getByText('Creating your image...')).toBeInTheDocument();
    const frame = screen.getByRole('status', { name: 'Generating image' });
    expect(frame).toHaveClass('gemini-media-frame');
    expect(frame).toHaveAttribute('data-state', 'loading');
    expect(frame).not.toHaveClass('max-w-[420px]');
    expect(frame).toHaveStyle({ aspectRatio: '1 / 1' });
  });

  it('switches frame to data-state="ready" on image load and shows compact external actions', () => {
    const onRegenerate = jest.fn();
    const onDownload = jest.fn();
    render(
      <GeminiMediaCard
        kind="image"
        aspectRatio="16:9"
        src="https://platform.demuregram.org/api/media/assets/img_123"
        alt="Sunset harbor"
        onRegenerate={onRegenerate}
        onDownload={onDownload}
      />,
    );
    const img = screen.getByAltText('Sunset harbor');
    const frame = img.parentElement as HTMLElement;
    expect(frame).toHaveAttribute('data-state', 'loading');
    fireEvent.load(img);
    expect(frame).toHaveAttribute('data-state', 'ready');
    expect(img).toHaveClass('opacity-100');
    expect(screen.queryByText('Creating your image...')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('switches video frame to data-state="ready" on loadedData', () => {
    const { container } = render(
      <GeminiMediaCard
        kind="video"
        src="https://platform.demuregram.org/api/media/assets/vid_456.mp4"
      />,
    );
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    if (video) {
      fireEvent.loadedData(video);
      expect(video.parentElement).toHaveAttribute('data-state', 'ready');
      expect(video).toHaveClass('opacity-100');
    }
  });

  it('renders error alert with flat error state and retry button', () => {
    const onRetry = jest.fn();
    render(
      <GeminiMediaLoader
        kind="image"
        errorMessage="Quota exhausted"
        errorStatus={402}
        onRetry={onRetry}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('data-state', 'error');
    expect(alert).toHaveTextContent('Credits required for this generation');
    expect(alert).toHaveTextContent('Quota exhausted');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('renderMediaToolShimmer', () => {
  it('matches image/video/veo tool names and excludes vision read tools', () => {
    expect(isMediaShimmerToolName('dalle')).toBe(true);
    expect(isMediaShimmerToolName('image_gen')).toBe(true);
    expect(isMediaShimmerToolName('veo')).toBe(true);
    expect(isMediaShimmerToolName('gemini_video_mcp_demure')).toBe(true);
    expect(isMediaShimmerToolName('image_vision')).toBe(false);
    expect(isMediaShimmerToolName('view_image')).toBe(false);
    expect(isMediaShimmerToolName('web_search')).toBe(false);
  });

  it('keeps shimmer mounted across async pending polls and prevents duplicate attachment media', () => {
    const pending = renderMediaToolShimmer({
      name: 'veo',
      args: '{"aspectRatio":"9:16"}',
      output: '{"status":"processing"}',
      isSubmitting: false,
    });
    expect(pending).not.toBeNull();
    render(<>{pending}</>);
    expect(screen.getByRole('status', { name: 'Generating video' })).toHaveStyle({
      aspectRatio: '9 / 16',
    });

    const duplicate = renderMediaToolShimmer({
      name: 'dalle',
      args: '{"aspect_ratio":"1:1"}',
      output: 'https://platform.demuregram.org/api/media/assets/img_dup',
      isSubmitting: false,
      hasAttachment: true,
    });
    expect(duplicate).toBeNull();
  });

  it('extracts completed URLs cleanly when no attachment card is rendered', () => {
    const done = renderMediaToolShimmer({
      name: 'gemini_image',
      args: { aspect_ratio: '4:3' },
      output: { imageUrl: 'https://platform.demuregram.org/api/media/assets/img_ok' },
      isSubmitting: false,
    });
    expect(done).not.toBeNull();
    render(<>{done}</>);
    expect(screen.getByAltText('Generated media')).toHaveAttribute(
      'src',
      'https://platform.demuregram.org/api/media/assets/img_ok',
    );
  });
});
