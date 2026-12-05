import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  Auth,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  memoryLocalCache,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

// Primary ERP Firebase project (hosts Firestore DB ai-studio-omnicampuserp-4e76130e-d37a-4a19-a5af-4a9e6a020950 and ERP user accounts)
const appletConfigWithDb = firebaseAppletConfig as typeof firebaseAppletConfig & {
  firestoreDatabaseId?: string;
};

const isAppletConfigErpProject = firebaseAppletConfig.projectId === 'erp-system-4c6a0';

export const firebaseConfig = isAppletConfigErpProject
  ? {
      apiKey: firebaseAppletConfig.apiKey,
      authDomain: firebaseAppletConfig.authDomain,
      projectId: firebaseAppletConfig.projectId,
      storageBucket: firebaseAppletConfig.storageBucket,
      messagingSenderId: firebaseAppletConfig.messagingSenderId,
      appId: firebaseAppletConfig.appId,
      measurementId: firebaseAppletConfig.measurementId,
    }
  : {
      apiKey: 'AIzaSyBXUV6nx4LNIza2jiqFsje1dy0z65-njQY',
      authDomain: 'erp-system-4c6a0.firebaseapp.com',
      projectId: 'erp-system-4c6a0',
      storageBucket: 'erp-system-4c6a0.firebasestorage.app',
      messagingSenderId: '449072295693',
      appId: '1:449072295693:web:1e7031275819f8ceb58a44',
      measurementId: 'G-39VK93P392',
    };

// Initialize primary ERP Firebase app once
export const app = getApps().some((a) => a.name === '[DEFAULT]')
  ? getApp()
  : initializeApp(firebaseConfig);

// Cross-browser resilient Firebase Authentication initialization:
// Cascades cleanly from IndexedDB -> localStorage -> sessionStorage -> in-memory
// so Safari (ITP/Private), Firefox (ETP/Private), Brave Shields, Edge Strict, and iframes
// never crash with auth/web-storage-unsupported or hang on locked IndexedDB.
function getResilientPrimaryAuth(targetApp: ReturnType<typeof initializeApp>): Auth {
  try {
    return initializeAuth(targetApp, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
        inMemoryPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(targetApp);
  }
}

// Initialize primary ERP Firebase Authentication
export const auth = getResilientPrimaryAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});
export { browserPopupRedirectResolver };

/**
 * Waits safely for Firebase Auth initial state restoration with a bounded timeout
 * so browsers with restricted/slow storage never stall auth-dependent calls.
 */
export async function waitForAuthReady(timeoutMs = 5000): Promise<void> {
  if (typeof auth.authStateReady !== 'function') return;
  try {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // Proceed gracefully if storage layer rejected readiness check
  }
}

/**
 * Forces a Firebase ID token refresh on the primary ERP Auth session when available.
 * Prevents intermittent permission-denied / unauthenticated errors after idle tabs or OAuth popups.
 */
export async function ensureFreshFirebaseToken(forceRefresh = false): Promise<string | null> {
  await waitForAuthReady(3000);
  const current = auth.currentUser;
  if (!current) return null;
  try {
    return await current.getIdToken(forceRefresh);
  } catch {
    if (!forceRefresh) {
      try {
        return await current.getIdToken(true);
      } catch {
        return null;
      }
    }
    return null;
  }
}

function getIsolatedInMemoryAuth(targetApp: ReturnType<typeof initializeApp>): Auth {
  try {
    return initializeAuth(targetApp, {
      persistence: inMemoryPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(targetApp);
  }
}

// Dedicated Workspace OAuth app (uses provisioned OAuth client from firebase-applet-config.json for Google Forms + Gmail)
// Strictly uses inMemoryPersistence so Google Forms OAuth popups never collide with primary ERP Auth storage.
const workspaceOAuthConfig = {
  apiKey: firebaseAppletConfig.apiKey,
  authDomain: firebaseAppletConfig.authDomain,
  projectId: firebaseAppletConfig.projectId,
  storageBucket: firebaseAppletConfig.storageBucket,
  messagingSenderId: firebaseAppletConfig.messagingSenderId,
  appId: firebaseAppletConfig.appId,
  measurementId: firebaseAppletConfig.measurementId || undefined,
};

const WORKSPACE_APP_NAME = 'workspace-oauth';
const workspaceApp = getApps().some((a) => a.name === WORKSPACE_APP_NAME)
  ? getApp(WORKSPACE_APP_NAME)
  : initializeApp(workspaceOAuthConfig, WORKSPACE_APP_NAME);

export const workspaceAuth = getIsolatedInMemoryAuth(workspaceApp);

// Secondary Auth instance on the primary ERP project used to provision new student logins without signing out Admin
// Strictly uses inMemoryPersistence so provisioning never alters the primary Admin session or IndexedDB state.
const PROVISIONER_APP_NAME = 'student-provisioner';
let cachedProvisionerAuth: Auth | null = null;
export function getStudentProvisionerAuth() {
  if (cachedProvisionerAuth) return cachedProvisionerAuth;
  const provisionerApp = getApps().some((a) => a.name === PROVISIONER_APP_NAME)
    ? getApp(PROVISIONER_APP_NAME)
    : initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  cachedProvisionerAuth = getIsolatedInMemoryAuth(provisionerApp);
  return cachedProvisionerAuth;
}

// Database ID configured for this application instance
export const databaseId =
  appletConfigWithDb.firestoreDatabaseId ||
  'ai-studio-omnicampuserp-4e76130e-d37a-4a19-a5af-4a9e6a020950';

// Initialize Cloud Firestore with forced HTTP long-polling and in-memory cache
// to prevent WebChannel streaming failures (code=unavailable) and IndexedDB lock stalls in sandboxed iframes
let firestoreDb;
try {
  firestoreDb = initializeFirestore(
    app,
    {
      experimentalForceLongPolling: true,
      localCache: memoryLocalCache(),
      ignoreUndefinedProperties: true,
    },
    databaseId
  );
} catch {
  firestoreDb = getFirestore(app, databaseId);
}

export const db = firestoreDb;

// Validate Firestore server connectivity on startup
async function testConnection() {
  const attempt = async () => {
    await getDocFromServer(doc(db, 'test', 'connection'));
  };

  try {
    await attempt();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline') || msg.includes('unavailable')) {
      // Retry once after a short delay to avoid false positives from cold-start network hiccups
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        await attempt();
      } catch (retryError) {
        if (
          retryError instanceof Error &&
          retryError.message.includes('the client is offline')
        ) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}
testConnection();

export default app;
