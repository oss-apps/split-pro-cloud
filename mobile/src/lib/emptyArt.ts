// Bundle one full-density cut for common and offline states. The rest load on demand.
export const emptyArt: Partial<Record<string, { light: number; dark: number }>> = {
  chair: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/chair/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/chair/dark-3x.webp') as number,
  },
  cheers: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/cheers/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/cheers/dark-3x.webp') as number,
  },
  coffee: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/coffee/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/coffee/dark-3x.webp') as number,
  },
  garland: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/garland/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/garland/dark-3x.webp') as number,
  },
  handshake: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/handshake/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/handshake/dark-3x.webp') as number,
  },
  kite: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/kite/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/kite/dark-3x.webp') as number,
  },
  lens: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/lens/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/lens/dark-3x.webp') as number,
  },
  'open-table': {
    light: require('../../../public/paper/v3/thumbs/empty-v2/open-table/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/open-table/dark-3x.webp') as number,
  },
  picnic: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/picnic/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/picnic/dark-3x.webp') as number,
  },
  'place-setting': {
    light:
      require('../../../public/paper/v3/thumbs/empty-v2/place-setting/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/place-setting/dark-3x.webp') as number,
  },
  postbox: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/postbox/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/postbox/dark-3x.webp') as number,
  },
  rain: {
    light: require('../../../public/paper/v3/thumbs/empty-v2/rain/light-3x.webp') as number,
    dark: require('../../../public/paper/v3/thumbs/empty-v2/rain/dark-3x.webp') as number,
  },
};
