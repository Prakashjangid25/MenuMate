/**
 * payu.js — PayU India UPI / payment gateway integration (legacy secure form).
 *
 * How it works (standard PayU flow):
 *   1. Server/client builds a parameter set (txnid, amount, productinfo, ...)
 *   2. A SHA-512 hash is computed over: key|txnid|amount|productinfo|firstname|email|udf1..udf10|salt
 *   3. Browser POSTs a hidden form to PayU's gateway
 *   4. PayU redirects back to us with ?status=success|failure&txnid=...&payuMoneyId=...&bankrefno=...
 *   5. We verify the response and update the order.
 *
 * ⚠️ SECURITY NOTE (production):
 *   The SALT must NEVER live in client code in production. For this demo we
 *   read it from Vite env vars so the flow is testable. Before going live,
 *   move `startPayuRedirect` to a serverless function (Vercel/Cloud Function)
 *   so the salt never reaches the browser.
 */

const PAYU_URLS = {
  test: import.meta.env.VITE_PAYU_TEST_URL || 'https://test.payu.in/_payment',
  live: import.meta.env.VITE_PAYU_LIVE_URL || 'https://secure.payu.in/_payment',
};

export function payuConfig(overrides = {}) {
  return {
    key: overrides.key || import.meta.env.VITE_PAYU_MERCHANT_KEY || '',
    salt: overrides.salt || import.meta.env.VITE_PAYU_SALT || '',
    env: overrides.env || import.meta.env.VITE_PAYU_ENV || 'test',
  };
}

export function isPayuConfigured(overrides = {}) {
  const c = payuConfig(overrides);
  return !!(c.key && c.salt);
}

export function getPayuEnv() {
  return payuConfig().env;
}

/** SHA-512 hex digest (WebCrypto). */
export async function computeSha512(text) {
  const buf = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Build & submit the PayU payment form.
 * Returns true once submitted (page navigates away to PayU).
 */
export async function startPayuRedirect({
  orderId,
  amount,
  productinfo,
  firstName,
  email,
  phone = '',
  restaurantId,
  returnUrl,
  credentials,
}) {
  const { key, salt, env } = payuConfig(credentials);

  // PayU expects amount with exactly 2 decimals (e.g. 350.00)
  const amt = Number(amount).toFixed(2);

  // udf1..udf10 — we use udf1 = restaurantId, udf2 = orderId (for correlation)
  const udf = ['', restaurantId, orderId, '', '', '', '', '', '', ''];

  const hashString = [key, orderId, amt, productinfo, firstName, email, ...udf, salt].join('|');
  const hash = await computeSha512(hashString);

  if (import.meta.env.DEV) {
    console.info('[PayU] env/url:', env, PAYU_URLS[env] || PAYU_URLS.test);
    console.info('[PayU] generated hash:', hash);
  }

  const action = PAYU_URLS[env] || PAYU_URLS.test;
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = action;
  form.style.display = 'none';

  const fields = {
    key,
    txnid: orderId,
    amount: amt,
    productinfo,
    firstname: firstName,
    email,
    phone,
    surl: returnUrl, // success redirect
    furl: returnUrl, // failure redirect
  };
  udf.forEach((value, i) => {
    fields[`udf${i + 1}`] = value;
  });
  fields.hash = hash;

  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
  return true;
}

/**
 * Verify a PayU return response.
 * In the legacy flow PayU sends back `hash` computed as:
 *   sha512(salt|status|unmappedstatus|addedon|txnid|amount|payuMoneyId|pginame|bankcode|bankrefno|discount|additionalCharges)
 * If PayU omits optional fields, we fall back to structural checks
 * (key match + status success + txnid present) — the caller decides.
 */
export async function verifyPayuResponse(params, salt) {
  const hash = params.get('hash');
  if (!hash) return { valid: false, reason: 'missing-hash' };

  const parts = [
    salt,
    params.get('status') || '',
    params.get('unmappedstatus') || '',
    params.get('addedon') || '',
    params.get('txnid') || '',
    params.get('amount') || '',
    params.get('payuMoneyId') || '',
    params.get('pginame') || '',
    params.get('bankcode') || '',
    params.get('bankrefno') || '',
    params.get('discount') || '',
    params.get('additionalCharges') || '',
  ];
  const expected = await computeSha512(parts.join('|'));
  return { valid: expected === hash, reason: expected === hash ? 'ok' : 'hash-mismatch' };
}

/** Map PayU return params into a friendly payment object. */
export function parsePayuReturn(params) {
  return {
    txnid: params.get('txnid') || '',
    status: params.get('status') || '',
    amount: params.get('amount') || '',
    payuMoneyId: params.get('payuMoneyId') || '',
    utr: params.get('bankrefno') || '',
    paymentMethod: 'UPI (PayU)',
  };
}
