/**
 * The brand palette keeps text readable: WCAG AA (4.5:1) for text on the page and on cells, in
 * light and dark, including the Increased Contrast variants on iOS.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { NATIVE_COLORS } from '../../app.config';
import {
  ANDROID_NAVIGATION_BAR,
  BRAND,
  BRAND_CONTAINER,
  BRAND_FILL,
  BRAND_PROMINENT,
  BRAND_STRONG,
  DESTRUCTIVE,
  FILLS,
  NEGATIVE,
  ON_TINT,
  POSITIVE,
  type SchemeColor,
  SIGNAL,
  SURFACES,
  TAB_ICON,
  TEXT,
  TINT_WASH_OPACITY,
  blend,
  contrast,
} from './palette';

type Scheme = 'light' | 'dark';

const SCHEMES: Scheme[] = ['light', 'dark'];

const surfacesOf = (scheme: Scheme) => [SURFACES.background[scheme], SURFACES.cell[scheme]];

/** The plain value and its Increased Contrast variant, for one scheme. */
const variantsOf = (color: SchemeColor, scheme: Scheme) =>
  [color[scheme], 'light' === scheme ? color.highContrastLight : color.highContrastDark].filter(
    (value): value is string => !!value,
  );

const assertReadable = (name: string, color: SchemeColor, minimum = 4.5) => {
  SCHEMES.forEach((scheme) => {
    variantsOf(color, scheme).forEach((value) => {
      surfacesOf(scheme).forEach((surface) => {
        const ratio = contrast(value, surface);
        assert.ok(
          ratio >= minimum,
          `${name} ${value} on ${surface} (${scheme}) is ${ratio.toFixed(2)}:1`,
        );
      });
    });
  });
};

describe('brand palette', () => {
  describe('text on the page and on cells', () => {
    it('keeps selected icons and titles legible on the tab bar and its indicator', () => {
      SCHEMES.forEach((scheme) => {
        const { background, indicator } = ANDROID_NAVIGATION_BAR[scheme];
        assert.ok(contrast(TAB_ICON[scheme], indicator) >= 3);
        assert.ok(contrast(TAB_ICON[scheme], background) >= 3);
        assert.ok(contrast(TEXT.label[scheme], background) >= 4.5);
      });
    });

    it('keeps labels readable', () => {
      assertReadable('label', TEXT.label, 7);
      assertReadable('secondaryLabel', TEXT.secondaryLabel);
    });

    it('keeps placeholders readable in plain and filled inputs', () => {
      assertReadable('placeholder', TEXT.placeholder);
      SCHEMES.forEach((scheme) => {
        const opacity = Number(FILLS.tertiaryFill[scheme].split(',').pop()?.replace(')', ''));
        surfacesOf(scheme).forEach((surface) => {
          const field = blend(TEXT.label[scheme], surface, opacity);
          const ratio = contrast(TEXT.placeholder[scheme], field);
          assert.ok(ratio >= 4.5, `placeholder on ${field} (${scheme}) is ${ratio}`);
        });
      });
    });

    it('keeps the tint readable as text', () => {
      assertReadable('tint', BRAND);
    });

    it('keeps money and errors readable', () => {
      assertReadable('positive', POSITIVE);
      assertReadable('negative', NEGATIVE);
      assertReadable('destructive', DESTRUCTIVE);
    });

    it('keeps you get and you owe apart', () => {
      SCHEMES.forEach((scheme) => {
        assert.notEqual(POSITIVE[scheme], NEGATIVE[scheme]);
      });
    });
  });

  describe('text on brand fills', () => {
    it('puts ink on the signal orange', () => {
      SCHEMES.forEach((scheme) => {
        assert.ok(contrast(ON_TINT, BRAND_FILL[scheme]) >= 4.5);
      });
    });

    it('keeps the white content of iOS prominent buttons readable', () => {
      SCHEMES.forEach((scheme) => {
        variantsOf(BRAND_PROMINENT, scheme).forEach((fill) => {
          assert.ok(contrast('#ffffff', fill) >= 4.5, `white on ${fill}`);
        });
      });
    });

    it('keeps labels readable on the selected container', () => {
      SCHEMES.forEach((scheme) => {
        const ratio = contrast(TEXT.label[scheme], BRAND_CONTAINER[scheme]);
        assert.ok(ratio >= 4.5, `label on ${BRAND_CONTAINER[scheme]} (${scheme}) is ${ratio}`);
      });
    });

    it('keeps tinted button labels readable on their wash', () => {
      SCHEMES.forEach((scheme) => {
        surfacesOf(scheme).forEach((surface) => {
          const wash = blend(BRAND[scheme], surface, TINT_WASH_OPACITY);

          variantsOf(BRAND_STRONG, scheme).forEach((label) => {
            assert.ok(contrast(label, wash) >= 4.5, `${label} on ${wash} (${scheme})`);
          });
        });
      });
    });
  });

  it('gives the native icon, splash and accent the same colors (app.config.ts)', () => {
    assert.equal(NATIVE_COLORS.iconBackground, SIGNAL);
    assert.deepEqual(NATIVE_COLORS.splashBackground, SURFACES.background);
    assert.deepEqual(NATIVE_COLORS.tint, { light: BRAND.light, dark: BRAND.dark });
  });
});
