import { describe, expect, test } from '@jest/globals';
import { formatHashtags, parseHashtags } from '../../lib/content/hashtags';

describe('parseHashtags', () => {
  test('accepts commas, spaces and mixed # usage', () => {
    expect(parseHashtags('#launch, Product  #AI').tags).toEqual(['#launch', '#Product', '#AI']);
  });

  test('strips characters a hashtag cannot hold and de-duplicates case-insensitively', () => {
    expect(parseHashtags('#a-b, #A_B, ##a_b!, a_b').tags).toEqual(['#ab', '#A_B']);
  });

  test('reports entries with nothing usable', () => {
    const result = parseHashtags('#, !!!, ok');
    expect(result.tags).toEqual(['#ok']);
    expect(result.dropped).toEqual(['#', '!!!']);
  });

  test('keeps non-latin letters', () => {
    expect(parseHashtags('#café #日本').tags).toEqual(['#café', '#日本']);
  });

  test('empty input', () => {
    expect(parseHashtags('').tags).toEqual([]);
    expect(formatHashtags('  ')).toBe('');
  });
});
