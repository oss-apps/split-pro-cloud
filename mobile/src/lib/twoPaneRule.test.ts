/**
 * Two panes only for a wide, landscape-shaped window on an iPhone: iPhone Duo open and held
 * sideways. Everything else, iPad included for now, keeps the phone layout.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { TWO_PANE_ON_IPAD, shouldShowTwoPanes } from './twoPaneRule';

const iphone = { ios: true, isPad: false };
const ipad = { ios: true, isPad: true };

describe('shouldShowTwoPanes', () => {
  it('shows two panes on iPhone Duo open and held sideways', () => {
    assert.equal(shouldShowTwoPanes({ width: 951, height: 669, ...iphone }), true);
  });

  it('keeps the phone layout on iPhone Duo open and held upright', () => {
    assert.equal(shouldShowTwoPanes({ width: 669, height: 951, ...iphone }), false);
  });

  // iPhone apps are portrait only (app.config.ts), so an iPhone window is never landscape-shaped.
  // iPhone Duo's open display is wider than tall in its own portrait.
  it("keeps the phone layout on iPhone Duo's outer display and on iPhone", () => {
    assert.equal(shouldShowTwoPanes({ width: 466, height: 678, ...iphone }), false);
    assert.equal(shouldShowTwoPanes({ width: 402, height: 874, ...iphone }), false);
    assert.equal(shouldShowTwoPanes({ width: 440, height: 956, ...iphone }), false);
  });

  it('keeps the phone layout in Split View at half width', () => {
    assert.equal(shouldShowTwoPanes({ width: 471, height: 669, ...iphone }), false);
    assert.equal(shouldShowTwoPanes({ width: 688, height: 1032, ...ipad }), false);
  });

  it('keeps the phone layout on iPad, in landscape too (not designed for iPad yet)', () => {
    assert.equal(TWO_PANE_ON_IPAD, false);
    assert.equal(shouldShowTwoPanes({ width: 1376, height: 1032, ...ipad }), false);
    assert.equal(shouldShowTwoPanes({ width: 1032, height: 1376, ...ipad }), false);
  });

  it('keeps the phone layout on Android', () => {
    assert.equal(shouldShowTwoPanes({ width: 951, height: 669, ios: false, isPad: false }), false);
  });
});
