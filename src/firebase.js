import { initializeFirestore } from 'firebase/firestore';
import { app } from './firebaseApp.js';

// Prefer streaming. The SDK automatically falls back on buffering proxies.
const db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });

export { app, db };
