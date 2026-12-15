import { isDevice } from 'expo-device';
import { Platform } from 'react-native';

import { storage } from './storage';

const PLAY_PROJECT_NUMBER = '966070190184'; // splitpro-415917
const KEY_ID = 'email.appAttestKey';

export const forgetAttestKey = () => storage.removeItem(KEY_ID).catch(() => undefined);

/** Only proof acquisition can fall back. Never retry a rejected send without its proof. */
export const emailProof = async (getChallenge: () => Promise<{ challenge: string | null }>) => {
  // Simulators and debug APKs aren't Play-recognized installs.
  if (!isDevice || 'web' === Platform.OS || ('android' === Platform.OS && __DEV__)) return;

  try {
    const integrity = await import('@expo/app-integrity');
    if (!integrity.isSupported) return;
    const { challenge } = await getChallenge();
    if (!challenge) return;

    if ('android' === Platform.OS) {
      await integrity.prepareIntegrityTokenProviderAsync(PLAY_PROJECT_NUMBER);
      const token = await integrity.requestIntegrityCheckAsync(challenge);
      return { platform: 'ANDROID', challenge, token } as const;
    }

    const saved = await storage.getItem(KEY_ID);
    const keyId = saved ?? (await integrity.generateKeyAsync());
    const attestation = saved ? undefined : await integrity.attestKeyAsync(keyId, challenge);
    const assertion = await integrity.generateAssertionAsync(keyId, challenge);
    if (!saved) await storage.setItem(KEY_ID, keyId);
    return { platform: 'IOS', challenge, keyId, attestation, assertion } as const;
  } catch (error) {
    // The Keychain may outlive the installation's Secure Enclave key.
    if (
      error instanceof Error &&
      'code' in error &&
      'ERR_APP_INTEGRITY_INVALID_KEY' === error.code
    ) {
      await forgetAttestKey();
    }
    console.warn('Email attestation unavailable; using the limited sign-in path.');
    return;
  }
};
