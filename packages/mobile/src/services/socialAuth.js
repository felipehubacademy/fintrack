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
  return GoogleSignin !== null;
}

export async function signInWithApple() {
  if (!AppleAuthentication || !supabase) throw new Error('unavailable');

  const available = await AppleAuthentication.isAvailableAsync();
  if (!available) throw new Error('unavailable');

  const rawNonce = Crypto
    ? await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        `${Date.now()}-${Math.random()}`,
      )
    : undefined;

  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [
      AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      AppleAuthentication.AppleAuthenticationScope.EMAIL,
    ],
    ...(rawNonce ? { nonce: rawNonce } : {}),
  });

  if (!credential.identityToken) throw new Error('no_token');

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: credential.identityToken,
    ...(rawNonce ? { nonce: rawNonce } : {}),
  });

  if (error) throw error;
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
  return data;
}
