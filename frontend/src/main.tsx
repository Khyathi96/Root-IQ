import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary';
import './index.css';

if (typeof window !== 'undefined' && window.location.search.includes('selftest=1')) {
  import('./dev/selfTest.js').then(m => m.runSelfTest?.()).catch(err => console.error('SelfTest error:', err));
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary screenName="RootIQ App">
    <App />
  </ErrorBoundary>
);
