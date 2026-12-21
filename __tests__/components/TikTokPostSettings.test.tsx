import { describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { TikTokPostSettings } from '../../components/campaigns/TikTokPostSettings';
import {
  EMPTY_TIKTOK_POST_DRAFT,
  type TikTokCreatorSummary,
  type TikTokPostDraft,
} from '../../lib/platforms/tiktok/post-settings';

const creator: TikTokCreatorSummary = {
  nickname: 'Yolandi',
  username: 'yolandi',
  privacyLevelOptions: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'],
  commentDisabled: false,
  duetDisabled: true,
  stitchDisabled: false,
};

function renderSettings(draft: TikTokPostDraft, extra: { mediaKind?: 'video' | 'photo' } = {}) {
  const onChange = jest.fn<(draft: TikTokPostDraft) => void>();
  render(
    <TikTokPostSettings
      id="t"
      creator={creator}
      audited={false}
      draft={draft}
      onChange={onChange}
      mediaKind={extra.mediaKind ?? 'video'}
      mediaUrls={[]}
      caption="Launch day"
    />
  );
  return onChange;
}

describe('TikTokPostSettings', () => {
  test('shows the account, an unchosen privacy and unticked interactions', () => {
    renderSettings(EMPTY_TIKTOK_POST_DRAFT);
    expect(screen.getByText(/TikTok post settings for Yolandi \(@yolandi\)/)).toBeTruthy();
    const select = screen.getByLabelText('Who can see this post') as HTMLSelectElement;
    expect(select.value).toBe('');
    const everyone = screen.getByRole('option', { name: /Everyone/ }) as HTMLOptionElement;
    expect(everyone.disabled).toBe(true);
    expect((screen.getByLabelText(/Comment/) as HTMLInputElement).checked).toBe(false);
    const duet = screen.getByLabelText(/Duet/) as HTMLInputElement;
    expect(duet.disabled).toBe(true);
    expect(screen.getByText(/Music Usage Confirmation/)).toBeTruthy();
    expect(screen.queryByText(/Branded Content Policy/)).toBeNull();
  });

  test('hides Duet and Stitch for photo posts', () => {
    renderSettings(EMPTY_TIKTOK_POST_DRAFT, { mediaKind: 'photo' });
    expect(screen.queryByLabelText(/Duet/)).toBeNull();
    expect(screen.queryByLabelText(/Stitch/)).toBeNull();
  });

  test('labels branded content and names the Branded Content Policy', () => {
    renderSettings({
      ...EMPTY_TIKTOK_POST_DRAFT,
      commercialContent: { enabled: true, yourBrand: false, brandedContent: true },
    });
    expect(screen.getByText(/Paid partnership/)).toBeTruthy();
    expect(screen.getByText('Branded Content Policy')).toBeTruthy();
  });

  test('clears a private choice when branded content is ticked', () => {
    const onChange = renderSettings({
      ...EMPTY_TIKTOK_POST_DRAFT,
      privacyLevel: 'SELF_ONLY',
      commercialContent: { enabled: true, yourBrand: false, brandedContent: false },
    });
    expect(screen.getByText(/promotes yourself, a third party, or both/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Branded content:/));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        privacyLevel: '',
        commercialContent: { enabled: true, yourBrand: false, brandedContent: true },
      })
    );
  });
});
