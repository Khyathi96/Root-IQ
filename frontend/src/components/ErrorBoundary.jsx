import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[RootIQ UI ErrorBoundary caught error]:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-space-lg bg-error-container/40 border border-error/30 rounded-xl m-space-lg text-on-error-container">
          <div className="flex items-center gap-space-sm mb-space-xs font-semibold text-error text-headline-sm">
            <span className="material-symbols-outlined text-[20px]">warning</span>
            <span>Render Error in {this.props.screenName || 'Component'}</span>
          </div>
          <p className="text-body-md mb-space-sm">
            {this.state.error?.message || 'An unexpected rendering error occurred.'}
          </p>
          <button
            onClick={() => this.setState({ hasError: false, error: null })}
            className="px-space-md py-space-xs bg-surface-container-lowest hover:bg-surface-container rounded-lg border border-outline-variant text-label-md transition-colors cursor-pointer"
          >
            Reset view
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
