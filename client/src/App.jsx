import { useCallback, useEffect, useState } from 'react';
import HomeGuard from './pages/HomeGuard.jsx';
import ViewEvidence from './pages/ViewEvidence.jsx';

function normalizePath(value) {
  if (!value) return '/';
  const clean = value.split('#')[0].split('?')[0];
  if (clean.length > 1 && clean.endsWith('/')) {
    return clean.replace(/\/+$/, '') || '/';
  }
  return clean || '/';
}

function matchRoute(path) {
  if (path === '/') return { name: 'home' };

  const viewMatch = path.match(/^\/view\/([A-Za-z0-9_-]{1,100})$/);
  if (viewMatch) return { name: 'view', sessionId: viewMatch[1] };

  return { name: 'unknown' };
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

  const route = matchRoute(path);

  useEffect(() => {
    if (route.name === 'unknown') navigate('/', { replace: true });
  }, [navigate, route.name]);

  const page =
    route.name === 'view' ? (
      <ViewEvidence key={route.sessionId} sessionId={route.sessionId} />
    ) : (
      <HomeGuard />
    );

  return <div className="min-h-screen bg-night text-zinc-100">{page}</div>;
}

export default App;
