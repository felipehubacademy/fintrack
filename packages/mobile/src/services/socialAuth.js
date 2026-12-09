import { Platform } from 'react-native';
import { supabase } from './supabase';

let AppleAuthentication;
try {
  AppleAuthentication = require('expo-apple-authentication');
} catch (_) {
  AppleAuthentication = null;
}

let Crypto;
try {
  Crypto = require('expo-crypto');
} catch (_) {
  Crypto = null;
}

let AuthSession;
let WebBrowser;
try {
  AuthSession = require('expo-auth-session');
  WebBrowser = require('expo-web-browser');
} catch (_) {
  AuthSession = null;
  WebBrowser = null;
}

export function isAppleAvailable() {
  return (
    Platform.OS === 'ios' &&
    AppleAuthentication !== null &&
    typeof AppleAuthentication.isAvailableAsync === 'function'
  );
}

export function isGoogleAvailable() {
  return AuthSession !== null && WebBrowser !== null;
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

export async function signInWithGoogle() {
  if (!AuthSession || !WebBrowser || !supabase) throw new Error('unavailable');

  const redirectUri = AuthSession.makeRedirectUri({ scheme: 'meuazulao' });
  const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '';
  const androidClientId = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || '';
  const useAndroidFlow = Platform.OS === 'android' && androidClientId;

  if (!webClientId && !androidClientId) throw new Error('unavailable');

  WebBrowser.maybeCompleteAuthSession();

  const discovery = {
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
  };

  let idToken;

  if (useAndroidFlow) {
    const request = new AuthSession.AuthRequest({
      clientId: androidClientId,
      redirectUri,
      scopes: ['openid', 'email', 'profile'],
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
    });

    const result = await request.promptAsync(discovery);

    if (result.type !== 'success') {
      if (result.type === 'cancel' || result.type === 'dismiss') {
        const err = new Error('The user canceled the sign-in flow.');
        err.code = '1001';
        throw err;
      }
      throw new Error('no_token');
    }

    const code = result.params?.code;
    if (!code) throw new Error('no_token');

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: [
        `code=${encodeURIComponent(code)}`,
        `client_id=${encodeURIComponent(androidClientId)}`,
        `redirect_uri=${encodeURIComponent(redirectUri)}`,
        'grant_type=authorization_code',
        `code_verifier=${encodeURIComponent(request.codeVerifier)}`,
      ].join('&'),
    });
    const tokens = await tokenRes.json();
    if (!tokens.id_token) throw new Error('no_token');
    idToken = tokens.id_token;
  } else {
    const request = new AuthSession.AuthRequest({
      clientId: webClientId,
      redirectUri,
      scopes: ['openid', 'email', 'profile'],
      responseType: AuthSession.ResponseType.IdToken,
      usePKCE: false,
      extraParams: { nonce: `${Date.now()}-${Math.random()}` },
    });

    const result = await request.promptAsync(discovery);

    if (result.type !== 'success') {
      if (result.type === 'cancel' || result.type === 'dismiss') {
        const err = new Error('The user canceled the sign-in flow.');
        err.code = '1001';
        throw err;
      }
      throw new Error('no_token');
    }

    idToken = result.params?.id_token;
    if (!idToken) throw new Error('no_token');
  }

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'google',
    token: idToken,
  });

  if (error) throw error;
  await ensureUserHasOrganization(data?.session);
  return data;
}
