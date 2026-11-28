import { afterEach, describe, expect, it, vi } from 'vitest';
import { isCloudinaryConfigured } from './cloudinary';

describe('isCloudinaryConfigured', () => {
  afterEach(() => vi.unstubAllEnvs());

  const set = (name: string, key: string, secret: string, url = '') => {
    vi.stubEnv('CLOUDINARY_CLOUD_NAME', name);
    vi.stubEnv('CLOUDINARY_API_KEY', key);
    vi.stubEnv('CLOUDINARY_API_SECRET', secret);
    vi.stubEnv('CLOUDINARY_URL', url);
  };

  it('is true with real-looking credentials', () => {
    set('acme', '123456789012345', 'abcDEF123');
    expect(isCloudinaryConfigured()).toBe(true);
  });

  it('treats the .env.example placeholders as missing', () => {
    set('your_cloud_name', 'your_api_key', 'your_api_secret');
    expect(isCloudinaryConfigured()).toBe(false);
    set('', '', '', 'cloudinary://your_api_key:your_api_secret@your_cloud_name');
    expect(isCloudinaryConfigured()).toBe(false);
  });

  it('accepts a real CLOUDINARY_URL', () => {
    set('', '', '', 'cloudinary://123456789012345:abcDEF123@acme');
    expect(isCloudinaryConfigured()).toBe(true);
  });
});
