import { test, expect } from './fixtures/auth';

test.describe('Content creation flow', () => {
  // Cannot run in CI yet: it needs a connected platform in the seeded database (Next is blocked
  // without one) and a stubbed publisher so nothing is really posted. Tracked in Baton.
  test.fixme('create and publish content end-to-end', async ({ authenticatedPage: page }) => {
    // ── 1. Navigate to the new-content page ──────────────────────────
    await page.goto('/content/new');
    await expect(page).toHaveURL(/\/content\/new/);
    await expect(page.getByRole('heading', { name: /new|create|compose/i })).toBeVisible();

    // ── 2. Fill in title and body ────────────────────────────────────
    const title = `E2E Test Post ${Date.now()}`;

    await page.locator('#content-title').fill(title);

    // The body editor could be a textarea or a contenteditable div
    const bodyField = page.locator('#content-body');
    await bodyField.fill(
      'This is an automated end-to-end test post created by Playwright. ' +
        'It verifies the full content creation pipeline works correctly.'
    );

    // ── 3. Advance to the platform-adaptation step ───────────────────
    const nextButton = page.getByRole('button', { name: /next|continue|adapt/i });
    await nextButton.click();

    // ── 4. Verify platform cards render with character counts ────────
    const platformCards = page.locator(
      '[data-testid="platform-card"], [class*="platformCard"], [class*="PlatformCard"]'
    );
    await expect(platformCards.first()).toBeVisible({ timeout: 10_000 });

    const cardCount = await platformCards.count();
    expect(cardCount).toBeGreaterThanOrEqual(1);

    // At least one card should show a character count indicator
    const charCount = page.locator(
      '[data-testid="char-count"], [class*="charCount"], [class*="CharCount"]'
    );
    await expect(charCount.first()).toBeVisible();

    // ── 5. Advance to the schedule step ──────────────────────────────
    const scheduleButton = page.getByRole('button', { name: /next|continue|schedule/i });
    await scheduleButton.click();

    await expect(
      page
        .getByRole('heading', { name: /schedule|publish|when/i })
        .or(page.locator('[data-testid="schedule-step"]'))
    ).toBeVisible({ timeout: 5_000 });

    // ── 6. Click "Publish Now" ───────────────────────────────────────
    await page.getByRole('button', { name: /publish\s*now/i }).click();

    // Confirm dialog if present
    const confirmButton = page.getByRole('button', { name: /confirm|yes/i });
    if (await confirmButton.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await confirmButton.click();
    }

    // ── 7. Verify redirect to the content list ───────────────────────
    await page.waitForURL(/\/content(?:\/?)(?:\?|$)/, { timeout: 15_000 });

    // The newly created post should appear in the list
    await expect(page.getByText(title)).toBeVisible({ timeout: 10_000 });
  });

  test('content form validates required fields', async ({ authenticatedPage: page }) => {
    await page.goto('/content/new');

    // Next is off, and says why, until there is something to adapt.
    const nextButton = page.getByRole('button', { name: /^next/i });
    await expect(nextButton).toBeDisabled();
    await expect(page.getByText('Add a title and some content to continue.')).toBeVisible();

    // The inline error appears once the field has been visited and left empty.
    await page.locator('#content-title').focus();
    await page.locator('#content-title').blur();
    await expect(page.getByRole('alert').filter({ hasText: 'Enter a title.' })).toBeVisible();

    await page.locator('#content-title').fill('A title');
    await page.locator('#content-body').fill('Some body text.');
    await expect(nextButton).toBeEnabled();
  });

  test('unsaved work is restored when you come back', async ({ authenticatedPage: page }) => {
    // The unsaved-changes guard may raise a leave-page prompt; accept it so navigation proceeds.
    page.on('dialog', dialog => dialog.accept());

    await page.goto('/content/new');

    const draftTitle = `Draft ${Date.now()}`;
    await page.locator('#content-title').fill(draftTitle);
    await page.locator('#content-body').fill('Auto-save draft body text.');

    // Leave and return: the editor should have kept what was typed.
    await page.goto('/dashboard');
    await page.goto('/content/new');

    await expect(page.locator('#content-title')).toHaveValue(draftTitle, { timeout: 10_000 });
    await expect(page.locator('#content-body')).toHaveValue('Auto-save draft body text.');
  });
});
