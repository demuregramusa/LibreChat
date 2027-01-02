import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  GeminiMediaLoader,
  isMediaShimmerToolName,
  renderMediaToolShimmer,
} from '../GeminiMediaLoader';

describe('GeminiMediaLoader', () => {
  it('renders image shimmer placeholder with exact copy, rounded-3xl, and aspect-square', () => {
    render(<GeminiMediaLoader kind="image" />);
    expect(screen.getByText('Creating your image...')).toBeInTheDocument();
    const status = screen.getByRole('status', { name: 'Generating image' });
    expect(status).toHaveClass('gemini-media-skeleton', 'rounded-3xl', 'max-w-[420px]', 'aspect-square');
    expect(status).toHaveAttribute('aria-busy', 'true');
  });

  it('renders video shimmer placeholder with aspect-video and max-w-[560px]', () => {
    render(<GeminiMediaLoader kind="video" aspectRatio="16:9" />);
    expect(screen.getByText('Generating your video...')).toBeInTheDocument();
    const status = screen.getByRole('status', { name: 'Generating video' });
    expect(status).toHaveClass('gemini-media-skeleton', 'rounded-3xl', 'max-w-[560px]', 'aspect-video');
  });

  it('applies 9:16 portrait width cap without colliding with max-w-[560px]', () => {
    render(<GeminiMediaLoader kind="video" aspectRatio="9:16" />);
    const status = screen.getByRole('status', { name: 'Generating video' });
    expect(status).toHaveClass('aspect-[9/16]', 'max-w-[320px]');
    expect(status).not.toHaveClass('max-w-[560px]');
  });

  it('fades in image and removes loading status once media URL is provided', () => {
    render(
      <GeminiMediaLoader
        kind="image"
        aspectRatio="4:3"
        src="https://platform.demuregram.org/api/media/assets/img_123"
        alt="Sunset harbor"
      />,
    );
    expect(screen.queryByText('Creating your image...')).not.toBeInTheDocument();
    const img = screen.getByAltText('Sunset harbor');
    expect(img).toHaveClass('opacity-0', 'transition-opacity', 'duration-500', 'ease-out');
    fireEvent.load(img);
    expect(img).toHaveAttribute('data-loaded', 'true');
  });

  it('fades in video on loadedData', () => {
    const { container } = render(
      <GeminiMediaLoader
        kind="video"
        src="https://platform.demuregram.org/api/media/assets/vid_456.mp4"
      />,
    );
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    if (video) {
      fireEvent.loadedData(video);
      expect(video).toHaveAttribute('data-loaded', 'true');
    }
  });

  it('shows honest error alert and retry button', () => {
    const onRetry = jest.fn();
    render(
      <GeminiMediaLoader
        kind="image"
        errorMessage="Quota exhausted"
        errorStatus={402}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Credits required for this generation');
    expect(screen.getByRole('alert')).toHaveTextContent('Quota exhausted');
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
    expect(screen.getByRole('status', { name: 'Generating video' })).toHaveClass('aspect-[9/16]');

    const duplicate = renderMediaToolShimmer({
      name: 'dalle',
      args: '{"aspect_ratio":"1:1"}',
      output: 'https://platform.demuregram.org/api/media/assets/img_dup',
      isSubmitting: false,
      hasAttachment: true,
    });
    expect(duplicate).toBeNull();
  });

  it('extracts completed URLs when no attachment card is rendered', () => {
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
