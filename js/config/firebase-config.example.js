// Copy this file to js/config/firebase-config.js for local development.
// Never commit js/config/firebase-config.js to Git.
export const FIREBASE_CONFIG = {
  apiKey: 'REPLACE_WITH_API_KEY',
  authDomain: 'REPLACE_WITH_AUTH_DOMAIN',
  projectId: 'REPLACE_WITH_PROJECT_ID',
  storageBucket: 'REPLACE_WITH_STORAGE_BUCKET',
  messagingSenderId: 'REPLACE_WITH_MESSAGING_SENDER_ID',
  appId: 'REPLACE_WITH_APP_ID',
  measurementId: 'REPLACE_WITH_MEASUREMENT_ID',
};

export function isFirebaseConfigured() {
  return (
    Boolean(FIREBASE_CONFIG.apiKey) &&
    Boolean(FIREBASE_CONFIG.projectId) &&
    !FIREBASE_CONFIG.apiKey.startsWith('REPLACE_') &&
    !FIREBASE_CONFIG.projectId.startsWith('REPLACE_')
  );
}