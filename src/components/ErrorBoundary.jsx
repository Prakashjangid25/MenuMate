import React from 'react';

/**
 * Simple error boundary — catches unexpected render crashes and shows a
 * friendly fallback instead of a blank white screen. In development it also
 * shows the underlying error message/stack so bugs are easy to report.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, info: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    this.setState({ info });
    console.error('[ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      const message = this.state.error?.message || String(this.state.error || 'Unknown error');
      const stack = this.state.info?.componentStack || this.state.error?.stack || '';
      const showDetails = import.meta.env.DEV || (this.props.showDetails && true);
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="text-center space-y-3 max-w-md w-full">
            <div className="mx-auto w-14 h-14 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center text-2xl">
              ⚠️
            </div>
            <h2 className="text-lg font-bold text-slate-900">Kuch galat ho gaya</h2>
            {showDetails && (
              <div className="text-left bg-white border border-slate-200 rounded-xl p-3 max-h-64 overflow-auto">
                <p className="text-[11px] font-mono text-rose-600 break-words">{message}</p>
                {stack && (
                  <pre className="text-[10px] font-mono text-slate-500 mt-2 whitespace-pre-wrap break-words">{stack.slice(0, 1500)}</pre>
                )}
              </div>
            )}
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
