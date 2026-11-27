import { AuthProvider, useAuth } from './lib/auth.tsx';
import { I18nProvider, useI18n } from './lib/i18n.tsx';
import { PrefsProvider } from './lib/prefs.tsx';
import { usePath } from './lib/router.tsx';
import { ToastProvider } from './components/Toasts.tsx';
import { Header } from './components/Header.tsx';
import { FestiveLayer } from './components/Festive.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { Lobby } from './pages/Lobby.tsx';
import { GamePage } from './pages/GamePage.tsx';
import { Profile } from './pages/Profile.tsx';
import { Hall } from './pages/Hall.tsx';
import { Rules } from './pages/Rules.tsx';

function Shell() {
  const { user, loading } = useAuth();
  const { t } = useI18n();
  const path = usePath();
  let page;
  if (loading) page = <div className="loading">{t('common.loading')}</div>;
  else if (path === '/rules') page = <Rules />;
  else if (!user) page = <AuthPage mode={path === '/register' ? 'register' : 'login'} />;
  else if (path.startsWith('/game/')) {
    const id = decodeURIComponent(path.slice('/game/'.length));
    page = <GamePage key={id} id={id} />;
  } else if (path === '/profile') page = <Profile />;
  else if (path === '/hall') page = <Hall />;
  else page = <Lobby />;
  return (
    <div className="app">
      <FestiveLayer />
      <Header />
      <main className="main">{page}</main>
      <footer className="footer">
        🎲 {t('app.name')} · {t('app.tagline')}
      </footer>
    </div>
  );
}

export function App() {
  return (
    <I18nProvider>
      <PrefsProvider>
        <AuthProvider>
          <ToastProvider>
            <Shell />
          </ToastProvider>
        </AuthProvider>
      </PrefsProvider>
    </I18nProvider>
  );
}
