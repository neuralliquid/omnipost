import { describe, expect, test } from '@jest/globals';
import { outcomeErrorMessage } from '../../lib/platforms/connect-targets';

describe('outcomeErrorMessage', () => {
  test('says which Meta step failed and adds the code', () => {
    expect(outcomeErrorMessage('token_failed', 'Meta', '100')).toBe(
      "Facebook accepted the login, but OmniPost couldn't exchange it for access. Please try again. (Meta error code 100)"
    );
  });

  test('leaves out a code that is not a short number', () => {
    const message = outcomeErrorMessage('pages_failed', 'Meta', '<script>');
    expect(message).not.toContain('error code');
    expect(message).toContain('Pages');
  });

  test('ignores outcomes that are not its own keys', () => {
    expect(outcomeErrorMessage('constructor', 'Meta')).toBeNull();
  });
});
