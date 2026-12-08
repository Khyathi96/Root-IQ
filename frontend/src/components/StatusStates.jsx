import React from 'react';

export function InlineLoadingState({ message = 'Loading...', minHeight = 'min-h-[200px]' }) {
  return (
    <div className={`flex flex-col items-center justify-center p-space-xl bg-surface-container-lowest rounded-xl border border-surface-container-high/40 ${minHeight}`}>
      <span className="inline-block w-7 h-7 border-3 border-primary border-t-transparent rounded-full animate-spin"></span>
      <span className="font-headline-sm text-headline-sm text-on-surface-variant mt-space-md text-center">
        {message}
      </span>
    </div>
  );
}

export function InlineErrorState({
  title = 'Unable to load data',
  error,
  onRetry,
  retryLabel = 'Retry'
}) {
  const errorMsg = error?.message || (typeof error === 'string' ? error : 'An unexpected error occurred.');
  return (
    <div className="flex flex-col items-center text-center p-space-xl bg-surface-container-lowest rounded-xl border border-error/30 gap-space-md">
      <div className="w-11 h-11 rounded-full bg-error-container text-on-error-container flex items-center justify-center shrink-0">
        <span className="material-symbols-outlined text-[24px]">warning</span>
      </div>
      <div className="flex flex-col gap-1 max-w-lg">
        <h3 className="font-headline-md text-headline-md text-on-surface font-semibold">
          {title}
        </h3>
        <p className="font-code-sm text-xs text-error bg-error-container/30 p-space-sm rounded-lg mt-1 break-all">
          {errorMsg}
        </p>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-space-lg py-space-xs rounded-lg bg-primary text-on-primary font-headline-sm text-headline-sm hover:bg-primary-container transition-all cursor-pointer"
          type="button"
        >
          <span className="material-symbols-outlined text-[18px]">refresh</span>
          <span>{retryLabel}</span>
        </button>
      )}
    </div>
  );
}

export function InlineEmptyState({
  icon = 'search_off',
  title = 'No data available',
  message = 'No records were returned.',
  actionLabel,
  onAction
}) {
  return (
    <div className="flex flex-col items-center text-center p-space-xl bg-surface-container-lowest rounded-xl border border-surface-container-high/40 gap-space-md">
      <div className="w-11 h-11 rounded-full bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0">
        <span className="material-symbols-outlined text-[24px]">{icon}</span>
      </div>
      <div className="flex flex-col gap-1 max-w-lg">
        <h3 className="font-headline-md text-headline-md text-on-surface font-semibold">
          {title}
        </h3>
        <p className="font-body-md text-body-md text-on-surface-variant">
          {message}
        </p>
      </div>
      {actionLabel && onAction && (
        <button
          onClick={onAction}
          className="inline-flex items-center gap-1.5 px-space-lg py-space-xs rounded-lg bg-primary text-on-primary font-headline-sm text-headline-sm hover:bg-primary-container transition-all cursor-pointer"
          type="button"
        >
          <span>{actionLabel}</span>
          <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
        </button>
      )}
    </div>
  );
}
