import { useEffect, useState } from 'react';
import { Link, usePath } from '../lib/router.tsx';
import { useAuth } from '../lib/auth.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { usePrefs } from '../lib/prefs.tsx';
import { socket } from '../lib/socket.ts';
import { Avatar } from './Avatar.tsx';
import { FestiveGreeting, Garland } from './Festive.tsx';
import { IconBook, IconLogout, IconMute, IconSound, IconTrophy, IconUsers, IconWifiOff } from './Icons.tsx';

export function Logo({ size = 40 }: { size?: number }) {
  const { theme } = usePrefs();
  return (
    <span className="logo" style={{ width: size * 1.35, height: size }} aria-hidden="true">
      <svg viewBox="0 0 54 40" width={size * 1.35} height={size}>
        <g transform="rotate(-14 16 22)">
          <rect x="3" y="9" width="26" height="26" rx="6" fill="#fffdf6" stroke="rgba(0,0,0,.18)" />
          <circle cx="16" cy="22" r="4.4" fill="#e0244f" />
        </g>
        <g transform="rotate(12 37 20)">
          <rect x="24" y="7" width="26" height="26" rx="6" fill="#fffdf6" stroke="rgba(0,0,0,.18)" />
          {[
            [30.5, 13.5],
            [43.5, 13.5],
            [30.5, 20],
            [43.5, 20],
            [30.5, 26.5],
            [43.5, 26.5],
          ].map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="2.4" fill="#1f1630" />
          ))}
        </g>
        {theme === 'christmas' && (
          <g transform="rotate(-14 16 10)">
            <path d="M4 11 C 8 0, 22 -4, 30 6 L 27 11 Z" fill="#d62839" />
            <rect x="2" y="9" width="27" height="5" rx="2.5" fill="#fff" />
            <circle cx="31" cy="6" r="3" fill="#fff" />
          </g>
        )}
        {theme === 'newyear' && <path d="M48 2l1.6 4.2L54 7.8l-4.4 1.6L48 14l-1.6-4.6L42 7.8l4.4-1.6z" fill="#f5c542" />}
      </svg>
    </span>
  );
}

function useConnection(): boolean {
  const [state, setState] = useState({ connected: socket.connected, everConnected: socket.connected });
  useEffect(() => {
    const on = () => setState({ connected: true, everConnected: true });
    const off = () => setState((s) => ({ ...s, connected: false }));
    socket.on('connect', on);
    socket.on('disconnect', off);
    return () => {
      socket.off('connect', on);
      socket.off('disconnect', off);
    };
  }, []);
  return !state.connected && state.everConnected;
}

export function Header() {
  const { user, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const { sound, setSound, theme } = usePrefs();
  const path = usePath();
  const lost = useConnection();
  const nav = [
    { to: '/', label: t('nav.lobby'), icon: <IconUsers size={18} />, active: path === '/' || path.startsWith('/game/') },
    { to: '/hall', label: t('nav.hall'), icon: <IconTrophy size={18} />, active: path === '/hall' },
    { to: '/rules', label: t('nav.rules'), icon: <IconBook size={18} />, active: path === '/rules' },
  ];
  return (
    <header className="topbar">
      {theme === 'christmas' && <Garland />}
      <div className="topbar-inner">
        <Link to="/" className="brand">
          <Logo size={34} />
          <span className="brand-name">{t('app.name')}</span>
        </Link>
        {user && (
          <nav className="nav">
            {nav.map((n) => (
              <Link key={n.to} to={n.to} className={`nav-link${n.active ? ' active' : ''}`} title={n.label}>
                {n.icon}
                <span className="nav-label">{n.label}</span>
              </Link>
            ))}
          </nav>
        )}
        <div className="topbar-greeting">
          <FestiveGreeting />
        </div>
        <div className="topbar-actions">
          <button type="button" className="icon-btn lang-btn" onClick={() => setLang(lang === 'de' ? 'en' : 'de')} title={t('nav.language')}>
            {lang === 'de' ? 'EN' : 'DE'}
          </button>
          <button type="button" className="icon-btn" onClick={() => setSound(!sound)} title={sound ? t('nav.soundOff') : t('nav.soundOn')} aria-label={sound ? t('nav.soundOff') : t('nav.soundOn')}>
            {sound ? <IconSound /> : <IconMute />}
          </button>
          {user && (
            <>
              <Link to="/profile" className={`me-chip${path === '/profile' ? ' active' : ''}`} title={t('nav.profile')}>
                <Avatar userId={user.id} version={user.avatar} name={user.nickname} size={30} />
                <span className="me-name">{user.nickname}</span>
              </Link>
              <button type="button" className="icon-btn logout-btn" onClick={() => void logout()} title={t('nav.logout')} aria-label={t('nav.logout')}>
                <IconLogout />
              </button>
            </>
          )}
        </div>
      </div>
      {lost && (
        <div className="connection-lost">
          <IconWifiOff size={16} /> {t('error.network')} …
        </div>
      )}
    </header>
  );
}
