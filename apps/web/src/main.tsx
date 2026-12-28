import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Logo } from './components/Icon';
import { Shell } from './components/Shell';
import { ToastProvider } from './components/ui';
import { I18nProvider, useI18n } from './i18n';
import { AppStateProvider, Link, useLocation } from './lib';
import { Audit } from './pages/Audit';
import { Dashboard } from './pages/Dashboard';
import { Landing } from './pages/Landing';
import { Login } from './pages/Login';
import { Tokens } from './pages/Tokens';
import './styles.css';

function NotFound() {
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <Logo size={44} />
      <p className="mt-8 font-mono text-[13px] text-faint">404</p>
      <h1 className="font-display mt-2 text-[28px] font-semibold tracking-tight">{t.notFound.title}</h1>
      <Link href="/" className="btn btn-primary mt-8">
        {t.notFound.back}
      </Link>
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
