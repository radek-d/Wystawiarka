import { describe, expect, it } from 'vitest';
import { safeHttpsUrl } from './safeUrl';

describe('safeHttpsUrl', () => {
  it('przepuszcza poprawne adresy https i odrzuca javascript:, data:, http: oraz błędne ciągi', () => {
    expect(safeHttpsUrl('https://www.amazon.pl/dp/B0ABCDEFGH')).toBe('https://www.amazon.pl/dp/B0ABCDEFGH');
    expect(safeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpsUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHttpsUrl('http://example.com')).toBeNull();
    expect(safeHttpsUrl('')).toBeNull();
    expect(safeHttpsUrl(null)).toBeNull();
  });

  it('przycina białe znaki, obsługuje undefined i odrzuca poświadczenia w adresie URL', () => {
    expect(safeHttpsUrl('  https://www.amazon.pl/dp/B0ABCDEFGH  ')).toBe('https://www.amazon.pl/dp/B0ABCDEFGH');
    expect(safeHttpsUrl(undefined)).toBeNull();
    expect(safeHttpsUrl('not a url')).toBeNull();
    expect(safeHttpsUrl('https://user@example.com/path')).toBeNull();
    expect(safeHttpsUrl('https://user:pass@example.com/path')).toBeNull();
  });
});
