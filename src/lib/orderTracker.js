import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase.js';

export function watchOrder(restaurantId, orderId, onChange, onError) {
  return onSnapshot(doc(db, 'restaurants', restaurantId, 'orders', orderId), { includeMetadataChanges: true }, snap => {
    if (snap.exists()) onChange({ ...snap.data(), id: snap.id });
    // A cache miss while offline must neither erase the saved ticket nor
    // leave a returning customer on an indefinite loading screen.
    else onChange(snap.metadata.fromCache ? undefined : null);
  }, onError);
}

