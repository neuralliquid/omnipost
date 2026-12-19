import { test, expect } from './fixtures/auth';

/**
 * First-time-user happy path: the dashboard tells you what to do next, and the content editor's
 * AI controls are honest about whether they are set up.
 *
 * Assumes a fresh account (no connected platforms), so "Connect a platform" is the next step.
 */
test.describe('Guided onboarding', () => {
  test('dashboard points to the first step and the editor shows the AI hint', async ({
    authenticatedPage: page,
  }) => {
    await page.goto('/dashboard');

    const panel = page.getByRole('region', { name: 'Get started with OmniPost' });
    await expect(panel).toBeVisible();

    const firstItem = panel.getByRole('listitem').first();
    await expect(firstItem).toContainText('Connect a platform');
    await expect(firstItem.getByText('Do this next')).toBeVisible();

    await firstItem.getByRole('link', { name: /connect a platform/i }).click();
    await expect(page).toHaveURL(/\/settings\/platforms/);

    await page.goto('/content/new');
    await page.locator('#content-title').fill('My first post');
    await page.locator('#content-body').fill('A rough first draft of what I want to say.');

    // Without a Sluice connection the controls explain themselves instead of failing on click.
    // Skipped when the server was started with a Sluice stub (see the block below).
    test.skip(
      Boolean(process.env.SLUICE_STUB_URL),
      'AI is configured for this run, so the "not set up" hint is not shown'
    );
    await expect(page.getByText(/AI suggestions are not set up yet/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Suggest a title' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Improve my draft' })).toHaveCount(0);
  });
});

test.describe('with a Sluice stub', () => {
  // Playwright's page.route only intercepts browser requests, and the AI call is made by the Next
  // server. So this block needs the app server started against the stub:
  //   SLUICE_STUB_PORT=4010 node e2e/fixtures/sluice-stub.mjs
  //   SLUICE_GATEWAY_URL=http://localhost:4010 SLUICE_API_KEY=test pnpm dev
  //   SLUICE_STUB_URL=http://localhost:4010 pnpm exec playwright test e2e/guided-onboarding.spec.ts
  test.skip(!process.env.SLUICE_STUB_URL, 'Set SLUICE_STUB_URL (and start the app against it)');

  test('Improve my draft shows the suggestion and "Use this" fills the body', async ({
    authenticatedPage: page,
  }) => {
    await page.goto('/content/new');
    await page.locator('#content-title').fill('My first post');
    const body = page.locator('#content-body');
    await body.fill('A rough first draft of what I want to say.');

    await page.getByRole('button', { name: 'Improve my draft' }).click();

    await expect(page.getByText('AI suggestion. Review it before you use it.')).toBeVisible();
    await expect(page.getByText('A tighter, clearer version of your draft.')).toBeVisible();
    // Nothing changes until the member accepts.
    await expect(body).toHaveValue('A rough first draft of what I want to say.');

    await page.getByRole('button', { name: 'Use this' }).click();
    await expect(body).toHaveValue('A tighter, clearer version of your draft.');
  });
});
