/**
 * Public origin of this deployment. It differs per environment (omnipost.dev, the Celladore host),
 * so it comes from config. Read as a literal `process.env.NEXT_PUBLIC_*` so Next inlines it.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://omnipost.dev').replace(
  /\/+$/,
  ''
);
