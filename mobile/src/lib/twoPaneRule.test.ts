/**
 * Two panes for a wide, landscape-shaped window on iOS: iPhone Duo open and held sideways, iPad in
 * landscape. iPad otherwise shows one readable column; everything else keeps the phone layout.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { TWO_PANE_ON_IPAD, layoutModeFor, shouldShowTwoPanes } from './twoPaneRule';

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

  it('shows two panes on iPad in landscape, not in portrait', () => {
    assert.equal(TWO_PANE_ON_IPAD, true);
    assert.equal(shouldShowTwoPanes({ width: 1376, height: 1032, ...ipad }), true);
    assert.equal(shouldShowTwoPanes({ width: 1194, height: 834, ...ipad }), true);
    assert.equal(shouldShowTwoPanes({ width: 1032, height: 1376, ...ipad }), false);
  });

  it('keeps the phone layout on Android', () => {
    assert.equal(shouldShowTwoPanes({ width: 951, height: 669, ios: false, isPad: false }), false);
  });
});

describe('layoutModeFor', () => {
  it('keeps every iPhone and iPhone Duo folded or upright on the phone layout', () => {
    assert.equal(layoutModeFor({ width: 402, height: 874, ...iphone }), 'phone');
    assert.equal(layoutModeFor({ width: 466, height: 678, ...iphone }), 'phone');
    assert.equal(layoutModeFor({ width: 669, height: 951, ...iphone }), 'phone');
    assert.equal(layoutModeFor({ width: 951, height: 669, ...iphone }), 'panes');
  });

  it('gives iPad two panes in landscape and one readable column in portrait', () => {
    assert.equal(layoutModeFor({ width: 1376, height: 1032, ...ipad }), 'panes');
    assert.equal(layoutModeFor({ width: 1032, height: 1376, ...ipad }), 'column');
    assert.equal(layoutModeFor({ width: 834, height: 1194, ...ipad }), 'column');
  });

  it('keeps narrow iPad windows (Split View, Stage Manager) on the phone layout', () => {
    assert.equal(layoutModeFor({ width: 683, height: 1032, ...ipad }), 'phone');
    assert.equal(layoutModeFor({ width: 507, height: 1032, ...ipad }), 'phone');
    assert.equal(layoutModeFor({ width: 375, height: 1032, ...ipad }), 'phone');
  });

  it('keeps Android on the phone layout', () => {
    assert.equal(layoutModeFor({ width: 1376, height: 1032, ios: false, isPad: false }), 'phone');
  });
});
