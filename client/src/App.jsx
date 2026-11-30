import { useCallback, useEffect, useState } from 'react';
import Home from './pages/Home.jsx';
import Guard from './pages/Guard.jsx';
import Dashboard from './pages/Dashboard.jsx';

const ROUTES = new Set(['/', '/guard', '/dashboard']);

function normalizePath(value) {
  if (!value) return '/';
  const clean = value.split('#')[0].split('?')[0];
  if (clean.length > 1 && clean.endsWith('/')) {
    return clean.replace(/\/+$/, '') || '/';
  }
  return clean || '/';
}

function App() {
  const [path, setPath] = useState(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const handlePopState = () => setPath(normalizePath(window.location.pathname));
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((nextPath, options = {}) => {
    const target = normalizePath(nextPath);
    if (options.replace) {
      window.history.replaceState({}, '', target);
    } else {
      window.history.pushState({}, '', target);
    }
    setPath(target);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!ROUTES.has(path)) navigate('/', { replace: true });
  }, [navigate, path]);

  let page;
  if (path === '/guard') {
    page = <Guard navigate={navigate} />;
  } else if (path === '/dashboard') {
    page = <Dashboard navigate={navigate} />;
  } else {
    page = <Home navigate={navigate} />;
  }

  return <div className="min-h-screen bg-night text-zinc-100">{page}</div>;
}

export default App;