import {
  MediaProxyStore,
  createMediaProxyHandlers,
  isValidMediaJobId,
  parseMediaCommand,
  signMediaWebhookPayload,
  validateSafeMediaAssetUrl,
  verifyMediaWebhookSignature,
} from './service';

function makeRes() {
  const out: {
    statusCode: number;
    body: unknown;
    headers: Record<string, string>;
    chunks: string[];
    ended: boolean;
  } = {
    statusCode: 200,
    body: undefined,
    headers: {},
    chunks: [],
    ended: false,
  };
  const res = {
    status(code: number) {
      out.statusCode = code;
      return res;
    },
    setHeader(name: string, val: string) {
      out.headers[name.toLowerCase()] = val;
      return res;
    },
    type(val: string) {
      out.headers['content-type'] = val;
      return res;
    },
    json(data: unknown) {
      out.body = data;
      out.ended = true;
      return res;
    },
    send(data: unknown) {
      out.body = data;
      out.ended = true;
      return res;
    },
    write(chunk: string | Buffer) {
      out.chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk);
      return true;
    },
    flushHeaders() {},
    end() {
      out.ended = true;
      return res;
    },
  };
  return { res, out };
}

describe('mediaProxy service', () => {
  it('validates rigid GENERATE_MEDIA envelope and normalizes Edge shorthand', () => {
    const rigid = parseMediaCommand({
      command: 'GENERATE_MEDIA',
      payload: {
        media_type: 'video',
        prompt: 'Turquoise Pacific swell at dawn',
        config: { aspect_ratio: '16:9', motion_score: 7, style: 'cinematic' },
        ui_instruction: 'trigger_wave_loading_animation',
      },
    });
    expect(rigid.ok).toBe(true);
    if (rigid.ok) {
      expect(rigid.value.payload.config.motion_score).toBe(7);
      expect(rigid.value.payload.ui_instruction).toBe('trigger_wave_loading_animation');
    }

    const edge = parseMediaCommand({
      tool: 'generate_media',
      type: 'image',
      prompt: 'Glass lighthouse in fog',
    });
    expect(edge.ok).toBe(true);
    if (edge.ok) {
      expect(edge.value.command).toBe('GENERATE_MEDIA');
      expect(edge.value.payload.media_type).toBe('image');
      expect(edge.value.payload.config.aspect_ratio).toBe('16:9');
    }

    const bad = parseMediaCommand({ tool: 'generate_media', type: 'audio', prompt: 'beep' });
    expect(bad.ok).toBe(false);
  });

  it('blocks SSRF/unsafe URLs while allowing HTTPS and relative media assets', () => {
    expect(validateSafeMediaAssetUrl('https://platform.demuregram.org/api/media/assets/img_1').ok).toBe(true);
    expect(validateSafeMediaAssetUrl('/api/media/assets/img_1').ok).toBe(true);
    expect(validateSafeMediaAssetUrl('http://platform.demuregram.org/x.png').ok).toBe(false);
    expect(validateSafeMediaAssetUrl('https://127.0.0.1/secret').ok).toBe(false);
    expect(validateSafeMediaAssetUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateSafeMediaAssetUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateSafeMediaAssetUrl('/api/media/assets/../../etc/passwd').ok).toBe(false);
    expect(isValidMediaJobId('gm_abc123')).toBe(true);
    expect(isValidMediaJobId('../etc')).toBe(false);
  });

  it('verifies HMAC-SHA256 webhook signatures strictly and pushes updates', () => {
    const store = new MediaProxyStore();
    const parsed = parseMediaCommand({
      tool: 'generate_media',
      type: 'image',
      prompt: 'Editorial coffee portrait',
    });
    if (!parsed.ok) throw new Error('expected valid command');
    const job = store.create(parsed.value, 'user-1');

    const secret = 'test-webhook-secret';
    const raw = Buffer.from(
      JSON.stringify({
        job_id: job.jobId,
        status: 'complete',
        asset_url: 'https://platform.demuregram.org/api/media/assets/img_99',
        mime_type: 'image/jpeg',
      }),
      'utf8',
    );
    const sig = signMediaWebhookPayload(raw, secret);
    expect(verifyMediaWebhookSignature(raw, sig, secret)).toBe(true);
    expect(verifyMediaWebhookSignature(raw, 'sha256=' + '0'.repeat(64), secret)).toBe(false);

    const handlers = createMediaProxyHandlers({
      store,
      getConfig: () => ({
        upstreamUrl: 'https://platform.demuregram.org',
        apiKey: 'sk-dpi-test',
        webhookSecret: secret,
        publicBaseUrl: 'https://chat.demuregram.org/chat',
      }),
    });

    const { res: badRes, out: badOut } = makeRes();
    handlers.webhook(
      { body: raw, header: () => 'sha256=' + 'f'.repeat(64) } as never,
      badRes as never,
    );
    expect(badOut.statusCode).toBe(401);

    const { res: okRes, out: okOut } = makeRes();
    handlers.webhook({ body: raw, header: () => sig } as never, okRes as never);
    expect(okOut.statusCode).toBe(200);
    expect(store.get(job.jobId)?.status).toBe('complete');
    expect(store.get(job.jobId)?.assetUrl).toBe('https://platform.demuregram.org/api/media/assets/img_99');
  });

  it('enforces 503 when webhook secret is unset and 403 on cross-user job reads', async () => {
    const store = new MediaProxyStore();
    const parsed = parseMediaCommand({
      tool: 'generate_media',
      type: 'video',
      prompt: 'Ocean waves',
    });
    if (!parsed.ok) throw new Error('expected valid command');
    const job = store.create(parsed.value, 'owner-1');

    const handlers = createMediaProxyHandlers({
      store,
      getConfig: () => ({
        upstreamUrl: null,
        apiKey: null,
        webhookSecret: null,
        publicBaseUrl: null,
      }),
    });

    const { res: whRes, out: whOut } = makeRes();
    handlers.webhook({ body: Buffer.from('{}'), header: () => undefined } as never, whRes as never);
    expect(whOut.statusCode).toBe(503);

    const { res: jobRes, out: jobOut } = makeRes();
    await handlers.getJob(
      { user: { id: 'other-user', role: 'USER' }, params: { jobId: job.jobId } } as never,
      jobRes as never,
    );
    expect(jobOut.statusCode).toBe(403);
  });
});
