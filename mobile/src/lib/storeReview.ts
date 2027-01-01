import { Linking, Platform } from 'react-native';

import { createReviewPrompt } from './reviewPrompt';
import { storage } from './storage';

export const reviewPrompt = createReviewPrompt(storage);

const urls = Platform.select({
  ios: {
    store: 'itms-apps://apps.apple.com/app/id6829118222?action=write-review',
    fallback: 'https://apps.apple.com/app/id6829118222?action=write-review',
  },
  android: {
    store: 'market://details?id=app.splitpro',
    fallback: 'https://play.google.com/store/apps/details?id=app.splitpro',
  },
});

export const canReview = !!urls;

export const openStoreReview = (userId: number) => {
  if (!urls) return;
  void reviewPrompt.record(userId, 'rate');
  Linking.openURL(urls.store)
    .catch(() => Linking.openURL(urls.fallback))
    .catch(console.warn);
};
