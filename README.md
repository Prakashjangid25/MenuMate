# MenuMate
Online Table Order Food App

MenuMate is a premium, production-ready SaaS platform for Restaurant QR Menu & Ordering, featuring dashboards for platform Super Admins, Restaurant Admins, Kitchen panels, and a seamless checkout experience for customers.

## Payments (UPI via PayU)

MenuMate supports UPI payments through **PayU India** (legacy secure form integration).

- **Setup:** add `VITE_PAYU_MERCHANT_KEY`, `VITE_PAYU_SALT` and `VITE_PAYU_ENV` (test/live) to your `.env.local`
- **Flow:** customer checks out → order is created as *pending* → redirect to PayU UPI checkout → on return, the order is verified and marked *paid*
- **Dev mode:** without credentials, a **"Simulate PayU UPI Success"** button appears (dev build only) so you can test the full flow locally
- ⚠️ **Production security:** the salt must be kept server-side. Move `startPayuRedirect` into a serverless function (Vercel / Cloud Functions) before going live — see `src/lib/payu.js` for details.

## Run Locally

**Prerequisites:** Node.js

1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`
EOF