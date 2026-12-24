import { readFileSync } from 'fs';
import path from 'path';
import { metadata as homeMetadata } from '@/app/(marketing)/page';
import { metadata as pricingMetadata } from '@/app/(marketing)/pricing/layout';
import { SHARE_IMAGE } from '@/lib/config/share-image';

const readPublic = (file: string) => readFileSync(path.join(process.cwd(), 'public', file));

// Width and height are the first two fields of a PNG's opening chunk.
const pngSize = (file: string) => {
  const data = readPublic(file);
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
};

describe('Site images', () => {
  it('ships the share image at the size the metadata promises', () => {
    expect(pngSize(SHARE_IMAGE.url)).toEqual([SHARE_IMAGE.width, SHARE_IMAGE.height]);
  });

  it('ships the icons the root layout links to', () => {
    // An .ico file starts with 0, 0, 1, 0.
    expect(Array.from(readPublic('favicon.ico').subarray(0, 4))).toEqual([0, 0, 1, 0]);
    expect(pngSize('apple-touch-icon.png')).toEqual([180, 180]);
  });

  it('keeps the share image on pages that set their own sharing text', () => {
    expect(homeMetadata.openGraph?.images).toEqual([SHARE_IMAGE]);
    expect(pricingMetadata.openGraph?.images).toEqual([SHARE_IMAGE]);
    expect(pricingMetadata.twitter?.images).toEqual([SHARE_IMAGE]);
  });
});
