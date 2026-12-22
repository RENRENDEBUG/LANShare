import { describe, expect, it } from 'vitest';
import { en, zh, translate } from '../../src/i18n';
import { fileCategory, extensionOf, formatMegabytes } from '../../src/utils/format';

describe('i18n', () => {
  it('has the same key set in Chinese and English', () => {
    const zhKeys = Object.keys(zh).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys).toEqual(zhKeys);
    for (const key of zhKeys) {
      expect((zh as Record<string, string>)[key]).toBeTruthy();
      expect((en as Record<string, string>)[key]).toBeTruthy();
    }
  });

  it('interpolates named parameters in both languages', () => {
    expect(translate('zh', 'send.sendButton', { count: 3 })).toBe('发送 3 个文件');
    expect(translate('en', 'send.sendButton', { count: 3 })).toBe('Send 3 files');
    expect(translate('en', 'toast.requestSent', { name: 'Pixel 9' })).toBe('Transfer request sent to Pixel 9');
    expect(translate('zh', 'toast.requestSent', { name: 'Pixel 9' })).toBe('已向 Pixel 9 发送传输请求');
  });

  it('keeps unknown placeholders instead of silently dropping data', () => {
    expect(translate('en', 'toast.requestSent', {})).toBe('Transfer request sent to {name}');
  });
});

describe('file visual helpers', () => {
  it('detects extension and category', () => {
    expect(extensionOf('holiday.photo.JPG')).toBe('jpg');
    expect(fileCategory('holiday.jpg')).toBe('image');
    expect(fileCategory('clip.mp4')).toBe('video');
    expect(fileCategory('song.flac')).toBe('audio');
    expect(fileCategory('manual.pdf')).toBe('pdf');
    expect(fileCategory('backup.tar.gz')).toBe('archive');
    expect(fileCategory('notes.md')).toBe('code');
    expect(fileCategory('report.docx')).toBe('document');
    expect(fileCategory('payload.bin')).toBe('other');
    expect(fileCategory('noext', 'image/png')).toBe('image');
  });

  it('formats megabytes for the settings form', () => {
    expect(formatMegabytes(5 * 1024 * 1024 * 1024)).toBe('5120');
    expect(formatMegabytes(1536 * 1024)).toBe('1.5');
  });
});
