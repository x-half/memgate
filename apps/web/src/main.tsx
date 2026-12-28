import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Brand } from './components/Icon';
import { Shell } from './components/Shell';
import { ToastProvider } from './components/ui';
import { I18nProvider, useI18n } from './i18n';
import { AppStateProvider, Link, useApp, useLocation } from './lib';
import { Audit } from './pages/Audit';
import { Dashboard } from './pages/Dashboard';
import { Landing } from './pages/Landing';
import { Login } from './pages/Login';
import { Tokens } from './pages/Tokens';
import './styles.css';

function NotFound() {
  const { t } = useI18n();
  const { user } = useApp();
  return (
    <div className="flex min-h-screen flex-col bg-paper">
      <header className="mx-auto flex h-14 w-full max-w-[1200px] items-center px-5 sm:px-8">
        <Link href="/" className="rounded-sm">
          <Brand />
        </Link>
      </header>
      <main className="mx-auto w-full max-w-[1200px] flex-1 px-5 pt-[14vh] sm:px-8">
        <p className="label">404</p>
        <h1 className="mt-3 text-[28px] font-semibold">{t.notFound.title}</h1>
        <p className="mt-2 max-w-[480px] text-[15px] leading-[1.7] text-ink-2">{t.notFound.sub}</p>
        <p className="mt-2 font-mono text-[13px] break-all text-muted">{location.pathname}</p>
        <div className="mt-8 flex flex-wrap gap-2">
          <Link href="/" className="btn btn-primary">
            {t.notFound.back}
          </Link>
          {user && (
            <Link href="/dashboard" className="btn btn-secondary">
              {t.notFound.console}
            </Link>
          )}
        </div>
      </main>
    </div>
  );
}

function Router() {
  const { path } = useLocation();
  const clean = path.replace(/\/+$/, '') || '/';
  switch (clean) {
    case '/':
      return <Landing />;
    case '/login':
      return <Login />;
    case '/dashboard':
      return (
        <Shell>
          <Dashboard />
        </Shell>
      );
    case '/tokens':
      return (
        <Shell>
          <Tokens />
        </Shell>
      );
    case '/audit':
      return (
        <Shell>
          <Audit />
        </Shell>
      );
    default:
      return <NotFound />;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <AppStateProvider>
        <ToastProvider>
          <Router />
        </ToastProvider>
      </AppStateProvider>
    </I18nProvider>
  </StrictMode>,
);
