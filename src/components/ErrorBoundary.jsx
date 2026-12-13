import React from 'react';

/**
 * Simple error boundary — catches unexpected render crashes and shows a
 * friendly fallback instead of a blank white screen.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="text-center space-y-3 max-w-md">
            <div className="mx-auto w-14 h-14 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center text-2xl">
              ⚠️
            </div>
            <h2 className="text-lg font-bold text-slate-900">Kuch galat ho gaya</h2>
            <p className="text-sm text-slate-500">
              Ek unexpected error aayi. Page refresh karke dobara try karo.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
            >
              Refresh Page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
