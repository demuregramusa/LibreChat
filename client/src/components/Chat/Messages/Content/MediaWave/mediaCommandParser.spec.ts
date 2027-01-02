import {
  extractMediaToolOutput,
  hasGenerateMediaFence,
  inferMediaTypeFromToolName,
  isMediaToolName,
  isPlaceholderMediaPrompt,
  isSafeMediaUrl,
  parseMediaCommand,
  splitGenerateMediaMessage,
} from './mediaCommandParser';

describe('mediaCommandParser', () => {
  it('matches built-in and MCP-prefixed media tool names', () => {
    expect(isMediaToolName('generate_media')).toBe(true);
    expect(isMediaToolName('generate_media_mcp_demure-platform')).toBe(true);
    expect(isMediaToolName('generate_image_mcp_demure-platform')).toBe(true);
    expect(isMediaToolName('generate_video_mcp_demure-platform')).toBe(true);
    expect(isMediaToolName('web_search')).toBe(false);
    expect(inferMediaTypeFromToolName('generate_video_mcp_demure-platform')).toBe('video');
    expect(inferMediaTypeFromToolName('generate_image_mcp_demure-platform')).toBe('image');
  });

  it('parses rigid GENERATE_MEDIA envelopes and Edge shorthand tool calls', () => {
    const rigid = parseMediaCommand(
      JSON.stringify({
        command: 'GENERATE_MEDIA',
        job_id: 'gm_123456',
        status: 'processing',
        payload: {
          media_type: 'video',
          prompt: 'Bioluminescent ocean waves at dusk',
          config: { aspect_ratio: '16:9', motion_score: 6, style: 'cinematic' },
          ui_instruction: 'trigger_wave_loading_animation',
        },
      }),
    );
    expect(rigid?.job_id).toBe('gm_123456');
    expect(rigid?.payload.media_type).toBe('video');
    expect(rigid?.payload.config.motion_score).toBe(6);

    const edge = parseMediaCommand('{ "tool": "generate_media", "type": "image", "prompt": "Sunset lighthouse" }');
    expect(edge?.command).toBe('GENERATE_MEDIA');
    expect(edge?.payload.media_type).toBe('image');
    expect(edge?.payload.prompt).toBe('Sunset lighthouse');
    expect(parseMediaCommand('{ "hello": "world" }')).toBeNull();
  });

  it('extracts completed assets and honest errors while blocking unsafe URLs', () => {
    expect(isSafeMediaUrl('https://platform.demuregram.org/api/media/assets/img_1')).toBe(true);
    expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeMediaUrl('http://insecure.example.com/a.jpg')).toBe(false);

    const jsonOk = extractMediaToolOutput(
      JSON.stringify({
        ok: true,
        status: 'complete',
        media_type: 'image',
        url: 'https://platform.demuregram.org/api/media/assets/img_abc',
        model_used: 'flux-2-klein',
      }),
    );
    expect(jsonOk?.status).toBe('complete');
    expect(jsonOk?.assetUrl).toBe('https://platform.demuregram.org/api/media/assets/img_abc');

    const jsonErr = extractMediaToolOutput(
      JSON.stringify({
        ok: false,
        status: 402,
        media_type: 'video',
        error: 'CLOUDFLARE_AI_GATEWAY_CREDITS_REQUIRED',
        message: 'Add billing credits.',
      }),
    );
    expect(jsonErr?.status).toBe('error');
    expect(jsonErr?.errorStatus).toBe(402);

    const mdImg = extractMediaToolOutput(
      '![Generated image](https://platform.demuregram.org/api/media/assets/img_xyz)',
    );
    expect(mdImg?.status).toBe('complete');
    expect(mdImg?.mediaType).toBe('image');
  });

  it('merges streaming generate-media fences with trailing markdown assets cleanly and marks partial placeholders', () => {
    const streaming =
      '```generate-media\n{"command":"GENERATE_MEDIA","job_id":"gm_999","payload":{"media_type":"video","prompt":"Waves"}}\n```';
    expect(hasGenerateMediaFence(streaming)).toBe(true);
    const segsLive = splitGenerateMediaMessage(streaming);
    expect(segsLive).toHaveLength(1);
    expect(segsLive?.[0].kind).toBe('media');
    if (segsLive?.[0].kind === 'media') {
      expect(segsLive[0].command.job_id).toBe('gm_999');
      expect(segsLive[0].command.isPlaceholder).toBeUndefined();
      expect(segsLive[0].resolution).toBeUndefined();
    }

    const done =
      `${streaming}\n\n![Generated image](https://platform.demuregram.org/api/media/assets/img_done)`;
    const segsDone = splitGenerateMediaMessage(done);
    expect(segsDone).toHaveLength(1);
    if (segsDone?.[0].kind === 'media') {
      expect(segsDone[0].resolution?.status).toBe('complete');
      expect(segsDone[0].resolution?.assetUrl).toContain('img_done');
    }

    const partial = '```generate-media\n{"command":"GENERATE_MEDIA","payload":{"media_type":"video"';
    const segsPartial = splitGenerateMediaMessage(partial);
    expect(segsPartial).toHaveLength(1);
    if (segsPartial?.[0].kind === 'media') {
      expect(segsPartial[0].command.payload.media_type).toBe('video');
      expect(segsPartial[0].command.isPlaceholder).toBe(true);
      expect(isPlaceholderMediaPrompt(segsPartial[0].command.payload.prompt)).toBe(true);
    }

    expect(isPlaceholderMediaPrompt('   ')).toBe(true);
    expect(isPlaceholderMediaPrompt('Generating media…')).toBe(true);
    expect(isPlaceholderMediaPrompt('A golden retriever running on wet sand at dusk')).toBe(false);
  });
});
