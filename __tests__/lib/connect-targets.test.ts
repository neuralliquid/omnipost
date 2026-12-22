import { describe, expect, test } from '@jest/globals';
import { outcomeErrorMessage } from '../../lib/platforms/connect-targets';

describe('outcomeErrorMessage', () => {
  test('says which Meta step failed and adds the code', () => {
    expect(outcomeErrorMessage('token_failed', 'Meta', '100')).toBe(
      "Meta accepted the login, but OmniPost couldn't exchange it for access. Please try again. (Meta error code 100)"
    );
  });

  test('leaves out a code that is not a short number', () => {
    const message = outcomeErrorMessage('pages_failed', 'Meta', '<script>');
    expect(message).not.toContain('error code');
    expect(message).toContain('Pages');
  });

  test("keeps a platform's plain text code, such as TikTok's", () => {
    expect(outcomeErrorMessage('profile_failed', 'TikTok', 'access_token_invalid')).toBe(
      "TikTok accepted the login, but OmniPost couldn't read your account details. Please try again. (TikTok error code access_token_invalid)"
    );
  });

  test('ignores outcomes that are not its own keys', () => {
    expect(outcomeErrorMessage('constructor', 'Meta')).toBeNull();
  });
});
