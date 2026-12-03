import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { CityProvider } from './context/CityContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { SavedProvider } from './context/SavedContext.jsx';
import './styles.css';
import './design.css';
import './motion/motion.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <CityProvider>
            <SavedProvider>
            <App />
            </SavedProvider>
          </CityProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
