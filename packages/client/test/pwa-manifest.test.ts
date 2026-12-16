import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(clientDir, 'public');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.length).toBeGreaterThan(24);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('PWA manifest and app icons', () => {
  it('configures standalone install mode and complete icon set in manifest.json', () => {
    const manifestPath = path.join(publicDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    expect(manifest.name).toBe('Big Walking');
    expect(manifest.short_name).toBe('Big Walking');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');

    const expectedIcons = [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-1024.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ];

    for (const entry of expectedIcons) {
      expect(manifest.icons).toContainEqual(entry);
    }

    for (const icon of manifest.icons) {
      const localPath = path.join(publicDir, icon.src.replace(/^\//, ''));
      expect(fs.existsSync(localPath), `missing manifest icon ${icon.src}`).toBe(true);
    }
  });

  it('links favicon, manifest, and apple-touch-icon in index.html', () => {
    const html = fs.readFileSync(path.join(clientDir, 'index.html'), 'utf8');
    const matches = [...html.matchAll(/<link\b[^>]*rel=["']([^"']+)["'][^>]*href=["']([^"']+)["'][^>]*>/gi)];
    const byHref = new Set<string>();
    for (const [, rel, href] of matches) {
      if (rel.includes('icon') || rel === 'manifest') {
        byHref.add(href);
        const localPath = path.join(publicDir, href.replace(/^\//, ''));
        expect(fs.existsSync(localPath), `missing index.html asset ${href}`).toBe(true);
      }
    }
    expect(byHref).toEqual(new Set([
      '/manifest.json',
      '/icon.svg',
      '/icons/favicon-32.png',
      '/icons/icon-192.png',
      '/icons/apple-touch-icon.png',
    ]));
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Big Walking" />');
  });

  it('ships valid PNG files whose IHDR dimensions match declared sizes', () => {
    const expectedSizes: Record<string, [number, number]> = {
      'icons/favicon-32.png': [32, 32],
      'icons/apple-touch-icon.png': [180, 180],
      'icons/icon-192.png': [192, 192],
      'icons/icon-512.png': [512, 512],
      'icons/icon-maskable-512.png': [512, 512],
      'icons/icon-1024.png': [1024, 1024],
    };
    for (const [relPath, [w, h]] of Object.entries(expectedSizes)) {
      const dims = readPngDimensions(path.join(publicDir, relPath));
      expect(dims, relPath).toEqual({ width: w, height: h });
    }
  });
});
