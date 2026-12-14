import { getFirestore, doc, collection, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore/lite';
import { app } from '../firebaseApp.js';

// A menu scan needs one-off reads, not the full realtime SDK. Avoid importing
// the admin catalog and initializing its local caches on the customer path.
const db = getFirestore(app);
const restaurant = id => doc(db, 'restaurants', id);
const orderRef = (id, orderId) => doc(restaurant(id), 'orders', orderId);
const record = snap => snap.exists() ? { ...snap.data(), id: snap.id } : null;

async function rows(rest, name) {
  const result = await getDocs(collection(rest, name));
  return result.docs.map(record);
}

export async function loadMenu(id, tableId, cached, payuEnabled) {
  const rest = restaurant(id);
  const table = cached?.tables?.find(item => item.id === tableId);
  const tableRead = table || (tableId ? getDoc(doc(rest, 'tables', tableId)).then(record) : null);
  const paymentRead = payuEnabled
    ? getDoc(doc(rest, 'paymentSettings', 'payu')).then(record).catch(() => null)
    : null;
  try {
    const [r, categories, products, coupons, selected, payment] = await Promise.all([
      cached?.restaurant || getDoc(rest).then(record),
      cached?.categories || rows(rest, 'categories'),
      cached?.products || rows(rest, 'products'),
      cached?.coupons || rows(rest, 'coupons'),
      tableRead, paymentRead
    ]);
    if (r) {
      categories.sort((a, b) => (a.order || 0) - (b.order || 0));
      return [r, categories, products, coupons, selected, payment];
    }
  } catch (error) {
    console.warn('Menu read failed, trying the catalog fallback.', error);
  }

  // Preserve the existing sample menus and previously stored offline catalogs.
  const store = await import('../dbService.js');
  return Promise.all([
    cached?.restaurant || store.getRestaurant(id),
    cached?.categories || store.getCategories(id),
    cached?.products || store.getProducts(id),
    cached?.coupons || store.getCoupons(id),
    table || store.getTable(id, tableId),
    paymentRead
  ]);
}

export async function getOrder(id, orderId) {
  return record(await getDoc(orderRef(id, orderId)));
}

// A single commit avoids opening a streaming write channel at checkout.
// The kitchen cannot see a local-only order, so wait for server confirmation.
export async function createOrder(id, order) {
  await setDoc(orderRef(id, order.id), order);
  return order;
}

export async function updateOrderPayment(id, orderId, data) {
  const fields = Object.fromEntries(Object.entries(data).filter(([, value]) => value != null));
  await updateDoc(orderRef(id, orderId), fields);
}
