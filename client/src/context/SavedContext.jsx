import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from './AuthContext.jsx';
import { useToast } from './ToastContext.jsx';

// Remembers which films/events the signed-in user marked "Interested", so every heart button stays in sync.
const SavedContext = createContext(null);

export function SavedProvider({ children }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [keys, setKeys] = useState(() => new Set());

  useEffect(() => {
    if (!user) { setKeys(new Set()); return; }
    api.get('/saved').then((d) => setKeys(new Set(d.keys))).catch(() => {});
  }, [user]);

  const isSaved = useCallback((kind, id) => keys.has(`${kind}:${id}`), [keys]);

  const toggle = useCallback(async (kind, id, title = '') => {
    if (!user) {
      toast('Sign in to save films and events');
      navigate('/login', { state: { from: window.location.pathname } });
      return;
    }
    const key = `${kind}:${id}`;
    const was = keys.has(key);
    setKeys((prev) => { const next = new Set(prev); if (was) next.delete(key); else next.add(key); return next; });
    try {
      if (was) await api.del(`/saved/${kind}/${id}`);
      else await api.post('/saved', { kind, id });
      toast(was ? 'Removed from Saved' : `${title || 'Saved'} added to Saved ♥`, was ? 'info' : 'success');
    } catch (err) {
      setKeys((prev) => { const next = new Set(prev); if (was) next.add(key); else next.delete(key); return next; });
      toast(err.message, 'error');
    }
  }, [user, keys, toast, navigate]);

  const value = useMemo(() => ({ isSaved, toggle, count: keys.size }), [isSaved, toggle, keys.size]);
  return <SavedContext.Provider value={value}>{children}</SavedContext.Provider>;
}

export const useSaved = () => useContext(SavedContext);
