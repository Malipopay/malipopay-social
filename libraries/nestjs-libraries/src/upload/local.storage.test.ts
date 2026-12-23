import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator', async (original) => ({
  ...(await original<object>()),
  isSafePublicHttpsUrl: async () => true,
}));
import { LocalStorage } from './local.storage';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

describe('LocalStorage.uploadSimple', () => {
  let dir: string;
  const saved = () => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.\w+$/.test(f));
  const answer = (body: any, type: string, status = 200) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: { 'content-type': type } })));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'uploads-'));
    process.env.FRONTEND_URL = 'https://social.example';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (existsSync(dir)) rmSync(dir, { recursive: true });
  });

  it('keeps a real picture', async () => {
    answer(PNG, 'image/png');
    expect(await new LocalStorage(dir).uploadSimple('https://a.example/x')).toMatch(
      /^https:\/\/social\.example\/uploads\/\d{4}\/\d\d\/\d\d\/\w+\.png$/
    );
    expect(saved()).toHaveLength(1);
  });

  it.each([
    ['json', '{"cluster_name":"docker-cluster"}', 'application/json'],
    ['a page', '<html>RabbitMQ Management</html>', 'text/html'],
    ['json that claims to be a picture', '{"droplet_id":1}', 'image/png'],
    ['an empty answer', '', 'image/png'],
  ])('saves nothing for %s', async (_n, body, type) => {
    answer(body, type);
    await expect(new LocalStorage(dir).uploadSimple('https://a.example/x.png')).rejects.toThrow('Unsupported file type.');
    expect(saved()).toEqual([]);
  });

  it('saves nothing when the sender answers with an error', async () => {
    answer(PNG, 'image/png', 404);
    await expect(new LocalStorage(dir).uploadSimple('https://a.example/x.png')).rejects.toThrow('Could not load the file.');
    expect(saved()).toEqual([]);
  });
});
