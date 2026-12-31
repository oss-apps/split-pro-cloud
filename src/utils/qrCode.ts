import { encode } from 'uqr';

/**
 * A QR code of `text` as one SVG path, in a square `size` wide with the 4-module margin scanners
 * need. Shared by the web and the app: draw it dark on white in both themes, or some cameras can't
 * read it.
 */
export const qrCode = (text: string) => {
  const { data, size } = encode(text, { ecc: 'M', border: 4 });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return { size, path };
};
