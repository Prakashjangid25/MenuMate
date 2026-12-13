import React, { useEffect, lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { seedDatabaseIfEmpty } from './dbService.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';

// Route-level code splitting — loads each page only when needed (faster first paint)
const LandingPage = lazy(() => import('./components/LandingPage.jsx'));
const Onboarding = lazy(() => import('./components/Onboarding.jsx'));
const SuperAdmin = lazy(() => import('./components/SuperAdmin.jsx'));
const RestaurantAdmin = lazy(() => import('./components/RestaurantAdmin.jsx'));
const KitchenPanel = lazy(() => import('./components/KitchenPanel.jsx'));
const CustomerMenu = lazy(() => import('./components/CustomerMenu.jsx'));
const SupportCenter = lazy(() => import('./components/SupportCenter.jsx'));

const PageFallback = () => (
  <div className="min-h-screen bg-slate-50 flex items-center justify-center">
    <div className="w-10 h-10 border-4 border-fuchsia-500 border-t-transparent rounded-full animate-spin" />
  </div>
);

export default function App() {
  useEffect(() => {
    // Attempt to seed Firestore with initial premium catalogs if they do not exist
    seedDatabaseIfEmpty();
  }, []);

  return (
    <ErrorBoundary>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/onboarding" element={<Onboarding />} />
          <Route path="/super-admin" element={<SuperAdmin />} />
          <Route path="/admin" element={<RestaurantAdmin />} />
          <Route path="/kitchen" element={<KitchenPanel />} />
          <Route path="/customer" element={<CustomerMenu />} />
          <Route path="/support" element={<SupportCenter />} />
          <Route path="*" element={<LandingPage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
