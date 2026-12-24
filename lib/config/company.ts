import { SUPPORT_EMAIL } from '@/lib/config/support';

/** The company that runs OmniPost, as registered with CIPC (South Africa) on 4 September 2026. */
export const COMPANY_NAME = 'Celladore Systems Group (Pty) Ltd';
export const COMPANY_REGISTRATION_NUMBER = '2026/710242/07';

/**
 * TO CONFIRM: copy the registered office from the CIPC registration certificate. Until it is
 * filled in, the privacy policy leaves the address out rather than showing an unchecked one.
 */
export const COMPANY_REGISTERED_ADDRESS: string | null = null;

/** Where privacy and deletion requests go. A policy always needs one, so this never is null. */
export const PRIVACY_EMAIL = SUPPORT_EMAIL ?? 'jurie@celladoresystems.com';
