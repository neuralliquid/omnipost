/**
 * Public support address. It comes from config rather than a literal because a placeholder address
 * (support@example.com) shipped to real users was the previous behaviour. When it is not set the
 * UI says nothing rather than linking to a mailbox nobody reads.
 *
 * Must be read as a literal `process.env.NEXT_PUBLIC_*` expression so Next inlines it for client code.
 */
export const SUPPORT_EMAIL: string | null = process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || null;
