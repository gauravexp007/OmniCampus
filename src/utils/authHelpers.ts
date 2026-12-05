export type AuthErrorContext = 'signin' | 'signup' | 'google' | 'workspace';

/**
 * Safely reads from Web Storage (localStorage / sessionStorage) without throwing
 * SecurityError or QuotaExceededError in Safari Private Mode, Firefox ETP,
 * Brave Shields, Edge Strict Tracking Prevention, or sandboxed iframes.
 */
export function safeStorageGet(
  key: string,
  kind: 'local' | 'session' = 'local'
): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const store = kind === 'session' ? window.sessionStorage : window.localStorage;
    return store.getItem(key);
  } catch {
    return null;
  }
}

export function safeStorageSet(
  key: string,
  value: string,
  kind: 'local' | 'session' = 'local'
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const store = kind === 'session' ? window.sessionStorage : window.localStorage;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeStorageRemove(
  key: string,
  kind: 'local' | 'session' = 'local'
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const store = kind === 'session' ? window.sessionStorage : window.localStorage;
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reliably extracts a Firebase Auth error code (e.g. "auth/popup-blocked")
 * whether exposed on `err.code` or embedded inside `err.message`.
 */
export function getFirebaseAuthErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const rawCode = String((err as { code?: unknown }).code || '').trim();
    if (rawCode) return rawCode;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/\b(auth\/[a-z0-9-]+)\b/i);
  return match ? match[1].toLowerCase() : '';
}

export function isDismissedPopupError(err: unknown): boolean {
  const code = getFirebaseAuthErrorCode(err);
  return code === 'auth/popup-closed-by-user';
}

export function isTransientFirestoreAuthSyncError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    code === 'permission-denied' ||
    code === 'unauthenticated' ||
    code === 'unavailable' ||
    msg.includes('permission-denied') ||
    msg.includes('insufficient permissions') ||
    msg.includes('unauthenticated')
  );
}

/**
 * Formats Firebase Auth and cross-browser OAuth popup/storage errors into clear,
 * actionable user messages that work across Chrome, Safari, Firefox, Edge, Brave, and mobile browsers.
 */
export function formatCrossBrowserAuthError(
  err: unknown,
  context: AuthErrorContext = 'signin'
): string {
  const code = getFirebaseAuthErrorCode(err);
  const rawMessage = err instanceof Error ? err.message : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Double-check your credentials, sign in with Google if you registered using Google, or use Forgot Password.';

    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign In to log in.';

    case 'auth/weak-password':
      return 'Password should be at least 6 characters.';

    case 'auth/invalid-email':
      return 'Please provide a valid email address.';

    case 'auth/too-many-requests':
      return 'Too many failed sign-in attempts. Please wait a moment or click Forgot Password.';

    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact your campus administrator.';

    case 'auth/popup-blocked':
      return context === 'workspace'
        ? 'Google sign-in popup was blocked by your browser (common in Safari, Firefox, Brave, or Edge). Please allow popups for this site and click again.'
        : 'Google sign-in popup was blocked by your browser (common in Safari, Firefox, Brave, or Edge). Allow popups for this site and try again, or sign in with your Email & Password above.';

    case 'auth/popup-closed-by-user':
      return 'Google sign-in window was closed before completing authorization. Please try again.';

    case 'auth/cancelled-popup-request':
      return 'Another Google sign-in window was already open. Please close extra popups and click Sign in with Google once.';

    case 'auth/operation-not-supported-in-this-environment':
      return context === 'workspace'
        ? 'Your browser environment restricted the Google sign-in popup. Try opening the app directly in a standard browser tab with cookies/popups enabled.'
        : 'Google popup sign-in is restricted in this browser or private window. Sign in using Email & Password above, or open the app in a standard browser tab with popups enabled.';

    case 'auth/web-storage-unsupported':
      return 'Browser storage is blocked by strict privacy settings or Private Browsing. Enable site storage/cookies for this site, or try Email & Password sign-in.';

    case 'auth/unauthorized-domain':
      return context === 'workspace'
        ? 'This app domain is not authorized for Google OAuth sign-in. Open the app from its authorized URL or add this host in Firebase Authorized Domains.'
        : 'Google Sign-In is not yet authorized for this host domain. You can sign in immediately with Email & Password above, or add this domain under Firebase Authentication Authorized Domains.';

    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Please sign in with Email & Password instead.';

    case 'auth/network-request-failed':
      return 'Network error while connecting to authentication servers. Check your internet connection (or disable strict ad/tracker blockers for googleapis.com) and try again.';

    case 'auth/internal-error':
      return context === 'workspace'
        ? 'Your browser blocked or interrupted the Google sign-in popup (often caused by Safari/Firefox/Brave tracking protection). Allow popups and disable strict shields for this site, then retry.'
        : 'Browser privacy or popup protection interrupted Google Sign-In. Allow popups for this site and retry, or use Email & Password sign-in above.';

    case 'auth/operation-not-allowed':
      return 'This sign-in method is currently disabled in Firebase Authentication settings. Please contact your administrator.';

    default:
      if (rawMessage && !rawMessage.startsWith('Firebase: Error (auth/')) {
        return rawMessage;
      }
      if (context === 'workspace') {
        return 'Unable to authenticate with Google. Please allow popups for this site and try again.';
      }
      if (context === 'google') {
        return 'Google Sign-In could not be completed in this browser. Allow popups for this site or sign in using Email & Password above.';
      }
      return 'Authentication failed. Please verify your credentials and try again.';
  }
}
