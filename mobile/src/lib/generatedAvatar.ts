/**
 * The web's generated avatars, ported from boring-avatars 1.10.1 (MIT, boringdesigners) so the
 * app draws the same picture for the same seed. The web uses the "beam" variant for people
 * (seeded with `name ?? email ?? ''`) and "bauhaus" for groups (seeded with the group name), both
 * with `AVATAR_PALETTE`. See `src/components/ui/avatar.tsx` in the web app.
 *
 * Keep the arithmetic as is: any change shows a different face than the website.
 */

/** The palette the web passes to boring-avatars. */
export const AVATAR_PALETTE = ['#80C7B7', '#D9C27E', '#F4B088', '#FFA5AA', '#9D9DD3'] as const;

export const BEAM_SIZE = 36;
export const BAUHAUS_SIZE = 80;

/** boring-avatars uses this seed when `name` is undefined (not when it is ''). */
const DEFAULT_SEED = 'Clara Barton';

const hashCode = (name: string) => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash);
};

const getDigit = (number: number, ntn: number) => Math.floor((number / Math.pow(10, ntn)) % 10);

const getBoolean = (number: number, ntn: number) => !(getDigit(number, ntn) % 2);

const getUnit = (number: number, range: number, index?: number) => {
  const value = number % range;
  return index && 0 === getDigit(number, index) % 2 ? -value : value;
};

const getColor = (number: number, colors: readonly string[]) =>
  colors[number % colors.length] ?? colors[0] ?? '#000000';

const getContrast = (hex: string) => {
  const color = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = parseInt(color.slice(0, 2), 16);
  const g = parseInt(color.slice(2, 4), 16);
  const b = parseInt(color.slice(4, 6), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return 128 <= yiq ? '#000000' : '#FFFFFF';
};

export interface BeamAvatar {
  backgroundColor: string;
  wrapperColor: string;
  faceColor: string;
  wrapperTransform: string;
  wrapperRadius: number;
  faceTransform: string;
  isMouthOpen: boolean;
  mouthPath: string;
  leftEyeX: number;
  rightEyeX: number;
}

/** The "beam" face for a person. */
export const getBeamAvatar = (
  seed: string | undefined,
  colors: readonly string[] = AVATAR_PALETTE,
): BeamAvatar => {
  const num = hashCode(seed ?? DEFAULT_SEED);
  const wrapperColor = getColor(num, colors);
  const preTranslateX = getUnit(num, 10, 1);
  const wrapperTranslateX = 5 > preTranslateX ? preTranslateX + BEAM_SIZE / 9 : preTranslateX;
  const preTranslateY = getUnit(num, 10, 2);
  const wrapperTranslateY = 5 > preTranslateY ? preTranslateY + BEAM_SIZE / 9 : preTranslateY;
  const wrapperRotate = getUnit(num, 360);
  const wrapperScale = 1 + getUnit(num, BEAM_SIZE / 12) / 10;
  const isMouthOpen = getBoolean(num, 2);
  const isCircle = getBoolean(num, 1);
  const eyeSpread = getUnit(num, 5);
  const mouthSpread = getUnit(num, 3);
  const faceRotate = getUnit(num, 10, 3);
  const faceTranslateX =
    wrapperTranslateX > BEAM_SIZE / 6 ? wrapperTranslateX / 2 : getUnit(num, 8, 1);
  const faceTranslateY =
    wrapperTranslateY > BEAM_SIZE / 6 ? wrapperTranslateY / 2 : getUnit(num, 7, 2);
  const center = BEAM_SIZE / 2;

  return {
    backgroundColor: getColor(num + 13, colors),
    wrapperColor,
    faceColor: getContrast(wrapperColor),
    wrapperTransform: `translate(${wrapperTranslateX} ${wrapperTranslateY}) rotate(${wrapperRotate} ${center} ${center}) scale(${wrapperScale})`,
    wrapperRadius: isCircle ? BEAM_SIZE : BEAM_SIZE / 6,
    faceTransform: `translate(${faceTranslateX} ${faceTranslateY}) rotate(${faceRotate} ${center} ${center})`,
    isMouthOpen,
    mouthPath: isMouthOpen
      ? `M15 ${19 + mouthSpread}c2 1 4 1 6 0`
      : `M13,${19 + mouthSpread} a1,0.75 0 0,0 10,0`,
    leftEyeX: 14 - eyeSpread,
    rightEyeX: 20 + eyeSpread,
  };
};

export interface BauhausAvatar {
  backgroundColor: string;
  bar: { color: string; height: number; transform: string };
  circle: { color: string; transform: string };
  line: { color: string; transform: string };
}

/** The "bauhaus" shapes for a group. */
export const getBauhausAvatar = (
  seed: string | undefined,
  colors: readonly string[] = AVATAR_PALETTE,
): BauhausAvatar => {
  const num = hashCode(seed ?? DEFAULT_SEED);
  const center = BAUHAUS_SIZE / 2;
  const [first, bar, circle, line] = [0, 1, 2, 3].map((i) => ({
    color: getColor(num + i, colors),
    translateX: getUnit(num * (i + 1), BAUHAUS_SIZE / 2 - (i + 17), 1),
    translateY: getUnit(num * (i + 1), BAUHAUS_SIZE / 2 - (i + 17), 2),
    rotate: getUnit(num * (i + 1), 360),
    isSquare: getBoolean(num, 2),
  })) as [Element, Element, Element, Element];

  return {
    backgroundColor: first.color,
    bar: {
      color: bar.color,
      height: bar.isSquare ? BAUHAUS_SIZE : BAUHAUS_SIZE / 8,
      transform: `translate(${bar.translateX} ${bar.translateY}) rotate(${bar.rotate} ${center} ${center})`,
    },
    circle: {
      color: circle.color,
      transform: `translate(${circle.translateX} ${circle.translateY})`,
    },
    line: {
      color: line.color,
      transform: `translate(${line.translateX} ${line.translateY}) rotate(${line.rotate} ${center} ${center})`,
    },
  };
};

interface Element {
  color: string;
  translateX: number;
  translateY: number;
  rotate: number;
  isSquare: boolean;
}
