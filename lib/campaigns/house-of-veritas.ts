import { z } from 'zod';
import { sha256 } from './contracts';
import { createEmptyMetrics, DEFAULT_PLATFORM_CONFIGS, type Campaign } from '@/types/campaign';

const opaqueRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
// These labels are never interpreted as URLs, file paths or attachments.
const mediaRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/);
const publicText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine(
      value =>
        !/[<>]/.test(value) &&
        !value.includes('{{tracked_link}}') &&
        !/(?:https?:\s*\/\/|www\.|\b(?:mailto|file|data):|\bwa\.me\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\/api\/|<\/?[a-z])/i.test(
          value
        ) &&
        Array.from(value).every(character => {
          const code = character.charCodeAt(0);
          return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
        }) &&
        !/\b(?:0\d|[1-9]\d{1,2})(?:[\s().-]*\d){7,12}\b/.test(value),
      'Use plain public listing text without raw contact details or links'
    );

const destinations = [
  'facebook',
  'instagram',
  'facebook-marketplace',
  'gumtree',
  'whatsapp',
] as const;
const destinationNames = {
  facebook: 'Facebook Page',
  instagram: 'Instagram',
  'facebook-marketplace': 'Facebook Marketplace (manual)',
  gumtree: 'Gumtree (manual)',
  whatsapp: 'WhatsApp Business (manual)',
} as const;

export const HOV_IMPORT_MAX_BYTES = 24_000;

export const houseOfVeritasSaleSchema = z
  .object({
    schemaVersion: z.literal(1),
    source: z.literal('house-of-veritas'),
    assetId: opaqueRef,
    listingId: opaqueRef,
    saleVersion: z.string().regex(/^[a-f0-9]{64}$/),
    businessContextRef: opaqueRef,
    publicReference: z.string().regex(/^S-[A-F0-9]{16}$/),
    title: publicText(100),
    description: publicText(5000),
    priceCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    currency: z.literal('ZAR'),
    condition: publicText(100),
    publicCta: z
      .string()
      .regex(/^https:\/\/wa\.me\/(?:message\/[A-Za-z0-9]{6,64}|[1-9][0-9]{6,14})\/?$/)
      .optional(),
    mediaRefs: z.array(mediaRef).max(20).default([]),
    allowedDestinations: z.array(z.enum(destinations)).min(1).max(destinations.length),
  })
  .strict()
  .refine(
    value => new Set(value.allowedDestinations).size === value.allowedDestinations.length,
    'Destinations must not repeat'
  );

export type HouseOfVeritasSale = z.infer<typeof houseOfVeritasSaleSchema>;

export function houseOfVeritasReceipt(sale: HouseOfVeritasSale): string {
  return sha256(sale);
}

export function buildHouseOfVeritasDraft(sale: HouseOfVeritasSale, now = new Date()): Campaign {
  const identity = sha256({
    source: sale.source,
    businessContextRef: sale.businessContextRef,
    assetId: sale.assetId,
    listingId: sale.listingId,
    saleVersion: sale.saleVersion,
  }).slice('sha256:'.length);
  const id = `hov-${identity}`;
  const stamp = now.toISOString();
  const rands = Math.floor(sale.priceCents / 100);
  const cents = String(sale.priceCents % 100).padStart(2, '0');
  const text = [
    sale.title,
    `R${rands}.${cents} · ${sale.condition}`,
    sale.description,
    `Item ref: ${sale.publicReference}`,
    sale.publicCta ? `Enquire on WhatsApp: ${sale.publicCta}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  // Manual destinations are notes only. Never map a marketplace listing to a Page post.
  const hosted = sale.allowedDestinations.filter(
    (destination): destination is 'facebook' | 'instagram' =>
      destination === 'facebook' || destination === 'instagram'
  );
  return {
    id,
    name: `${sale.title} (${sale.publicReference})`,
    description: [
      'House of Veritas manual import. Confirm price and availability before any distribution.',
      `Source asset: ${sale.assetId}`,
      `Source listing: ${sale.listingId}`,
      `Business context (informational): ${sale.businessContextRef}`,
      `Sale revision: ${sale.saleVersion}`,
      `Allowed destinations at import: ${sale.allowedDestinations.map(destination => destinationNames[destination]).join(', ')}`,
      `Approved media labels (not attached): ${sale.mediaRefs.join(', ') || 'none'}`,
      'Any older revision must be reviewed separately and withdrawn manually if no longer current.',
    ].join('\n'),
    status: 'draft',
    seriesIds: [],
    contentItems: [
      {
        id: `${id}-item`,
        type: 'standalone',
        sourceId: houseOfVeritasReceipt(sale),
        sourceType: 'external',
        title: sale.title,
        body: text,
        // A human still needs to attach separately approved media, edit, and approve before queueing.
        adaptations: hosted.map(platformId => ({
          variantId: `${id}-${platformId}`,
          platformId,
          platformName: destinationNames[platformId],
          content: text,
          status: 'pending',
        })),
        createdAt: stamp,
        updatedAt: stamp,
      },
    ],
    platforms: hosted.map(platformId => ({
      platformId,
      platformName: destinationNames[platformId],
      enabled: true,
      config: DEFAULT_PLATFORM_CONFIGS[platformId],
    })),
    schedule: { startDate: stamp, timezone: 'Africa/Johannesburg', posts: [] },
    metrics: createEmptyMetrics(),
    createdAt: stamp,
    updatedAt: stamp,
    tags: ['house-of-veritas', sale.publicReference],
  };
}
