import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import { SuccessModalProvider } from './context/SuccessModalContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <SuccessModalProvider>
        <App />
      </SuccessModalProvider>
    </ErrorBoundary>
  </StrictMode>
);
