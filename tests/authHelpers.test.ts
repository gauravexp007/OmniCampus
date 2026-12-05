import test from 'node:test';
import assert from 'node:assert/strict';
import {
  safeStorageGet,
  safeStorageSet,
  safeStorageRemove,
  getFirebaseAuthErrorCode,
  isDismissedPopupError,
  isTransientFirestoreAuthSyncError,
  formatCrossBrowserAuthError,
} from '../src/utils/authHelpers';

test('safeStorage helpers do not throw when window/storage is unavailable', () => {
  assert.equal(safeStorageGet('omnicampus_remember_email'), null);
  assert.equal(safeStorageSet('omnicampus_remember_email', 'test@university.edu'), false);
  assert.equal(safeStorageRemove('omnicampus_remember_email'), false);
});

test('getFirebaseAuthErrorCode extracts codes from Firebase error objects and messages', () => {
  assert.equal(getFirebaseAuthErrorCode({ code: 'auth/popup-blocked' }), 'auth/popup-blocked');
  assert.equal(
    getFirebaseAuthErrorCode(new Error('Firebase: Error (auth/unauthorized-domain).')),
    'auth/unauthorized-domain'
  );
  assert.equal(getFirebaseAuthErrorCode(new Error('Generic failure')), '');
});

test('isDismissedPopupError identifies user-dismissed popup without hiding real errors', () => {
  assert.equal(isDismissedPopupError({ code: 'auth/popup-closed-by-user' }), true);
  assert.equal(isDismissedPopupError({ code: 'auth/popup-blocked' }), false);
  assert.equal(isDismissedPopupError({ code: 'auth/internal-error' }), false);
});

test('isTransientFirestoreAuthSyncError catches post-login Firestore permission/unauthenticated handoff races', () => {
  assert.equal(isTransientFirestoreAuthSyncError({ code: 'permission-denied' }), true);
  assert.equal(
    isTransientFirestoreAuthSyncError(new Error('Missing or insufficient permissions.')),
    true
  );
  assert.equal(isTransientFirestoreAuthSyncError({ code: 'auth/wrong-password' }), false);
});

test('formatCrossBrowserAuthError maps Safari/Firefox/Brave/Edge auth errors cleanly', () => {
  const popupBlocked = formatCrossBrowserAuthError({ code: 'auth/popup-blocked' }, 'google');
  assert.match(popupBlocked, /popup was blocked/i);
  assert.match(popupBlocked, /Safari|Firefox|Brave|Edge/i);

  const storageBlocked = formatCrossBrowserAuthError(
    { code: 'auth/web-storage-unsupported' },
    'signin'
  );
  assert.match(storageBlocked, /storage is blocked/i);

  const unauthorizedDomain = formatCrossBrowserAuthError(
    { code: 'auth/unauthorized-domain' },
    'google'
  );
  assert.match(unauthorizedDomain, /Authorized Domains/i);

  const internalErr = formatCrossBrowserAuthError({ code: 'auth/internal-error' }, 'workspace');
  assert.match(internalErr, /tracking protection|popups/i);

  const rawFirebaseErr = formatCrossBrowserAuthError(
    new Error('Firebase: Error (auth/unknown-code).'),
    'google'
  );
  assert.doesNotMatch(rawFirebaseErr, /Firebase: Error/);
});
