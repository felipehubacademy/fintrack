import { Platform } from 'react-native';
import { supabase } from './supabase';

let AppleAuthentication;
let GoogleSignin;

try {
  AppleAuthentication = require('expo-apple-authentication');
} catch (_) {
  AppleAuthentication = null;
}

try {
  const mod = require('@react-native-google-signin/google-signin');
  GoogleSignin = mod.GoogleSignin || mod.default?.GoogleSignin;
} catch (_) {
  GoogleSignin = null;
}

let Crypto;
try {
  Crypto = require('expo-crypto');
} catch (_) {
  Crypto = null;
}

export function isAppleAvailable() {
  return (
    Platform.OS === 'ios' &&
    AppleAuthentication !== null &&
    typeof AppleAuthentication.isAvailableAsync === 'function'
  );
}

export function isGoogleAvailable() {
  if (Platform.OS === 'android') return false;
  return GoogleSignin !== null;
}

export class NoAccountError extends Error {
  constructor() {
    super('no_account');
    this.name = 'NoAccountError';
  }
}

async function ensureUserHasOrganization(session) {
  if (!session?.user?.id || !supabase) return;
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', session.user.id)
    .limit(1);
  if (!data || data.length === 0) {
    await supabase.auth.signOut();
    throw new NoAccountError();
  }
}

export async function signInWithApple() {
  if (!AppleAuthentication || !supabase) throw new Error('unavailable');

  const available = await AppleAuthentication.isAvailableAsync();
  if (!available) throw new Error('unavailable');

  let rawNonce;
  let hashedNonce;
  if (Crypto) {
    rawNonce = `${Date.now()}-${Math.random()}`;
    hashedNonce = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      rawNonce,
    );
  }

  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
    ...(hashedNonce ? { nonce: hashedNonce } : {}),
  });

  if (!credential.identityToken) throw new Error('no_token');

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: credential.identityToken,
    ...(rawNonce ? { nonce: rawNonce } : {}),
  });

  if (error) throw error;
  await ensureUserHasOrganization(data?.session);
  return data;
}

let googleConfigured = false;

function ensureGoogleConfigured() {
  if (googleConfigured || !GoogleSignin) return;
  GoogleSignin.configure({
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '',
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '',
    scopes: ['email', 'profile'],
  });
  googleConfigured = true;
}

export async function signInWithGoogle() {
  if (!GoogleSignin || !supabase) throw new Error('unavailable');

  ensureGoogleConfigured();

  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const response = await GoogleSignin.signIn();
  const idToken = response?.data?.idToken || response?.idToken;

  if (!idToken) throw new Error('no_token');

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'google',
    token: idToken,
  });

  if (error) throw error;
  await ensureUserHasOrganization(data?.session);
  return data;
}
