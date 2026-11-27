import { type FormEvent, useState } from 'react';
import type { PublicUser } from '../../../shared/protocol.ts';
import { emailError, nicknameError, normalizeEmail, normalizeNickname, passwordError } from '../../../shared/validate.ts';
import { api, errorCode } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { imageToAvatar } from '../lib/avatar.ts';
import { errorKey, useI18n } from '../lib/i18n.tsx';
import { Link, navigate, usePath } from '../lib/router.tsx';
import { Die } from '../components/Die.tsx';
import { Logo } from '../components/Header.tsx';

function FunDice() {
  const [faces, setFaces] = useState([1, 1, 1]);
  const [keys, setKeys] = useState([0, 0, 0]);
  const roll = () => {
    setFaces(faces.map(() => 1 + Math.floor(Math.random() * 6)));
    setKeys(keys.map((k) => k + 1));
  };
  return (
    <button type="button" className="fun-dice" onClick={roll} aria-label="🎲">
      {faces.map((f, i) => (
        <Die key={i} face={f} rollKey={keys[i]!} animate look="idle" label={String(f)} size={58} delay={i * 80} />
      ))}
    </button>
  );
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { t } = useI18n();
  const { setUser, inviteRequired } = useAuth();
  const path = usePath();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [invite, setInvite] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { lang } = useI18n();

  const done = (user: PublicUser) => {
    setUser(user);
    // Stay on deep links like /game/abc, otherwise go to the lobby.
    if (path === '/login' || path === '/register') navigate('/', { replace: true });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'register') {
      const err = nicknameError(normalizeNickname(nickname)) ?? emailError(normalizeEmail(email)) ?? passwordError(password);
      if (err) {
        setError(err);
        return;
      }
    }
    setBusy(true);
    try {
      const r =
        mode === 'login'
          ? await api<{ user: PublicUser }>('POST', '/auth/login', { login, password })
          : await api<{ user: PublicUser }>('POST', '/auth/register', { nickname, email, password, avatar, lang, invite });
      done(r.user);
    } catch (err) {
      setError(errorCode(err));
    } finally {
      setBusy(false);
    }
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setAvatar(await imageToAvatar(file));
      setError(null);
    } catch {
      setError('invalidImage');
    }
  };

  return (
    <div className="auth">
      <section className="auth-hero">
        <Logo size={72} />
        <h1>{t('app.name')}</h1>
        <p>{t('app.tagline')}</p>
        <FunDice />
      </section>
      <form className="card auth-card" onSubmit={submit} noValidate>
        <h2>{mode === 'login' ? t('auth.login') : t('auth.welcome')}</h2>
        {mode === 'login' ? (
          <>
            <label className="field">
              <span className="field-label">{t('auth.loginField')}</span>
              <input className="input" autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} required autoFocus />
            </label>
            <label className="field">
              <span className="field-label">{t('auth.password')}</span>
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
          </>
        ) : (
          <>
            <div className="avatar-picker">
              <label className="avatar-drop" title={t('auth.chooseImage')}>
                {avatar ? <img src={avatar} alt="" className="avatar" /> : <span className="avatar avatar-fallback avatar-placeholder">📷</span>}
                <input type="file" accept="image/*" onChange={(e) => void pick(e.target.files?.[0])} hidden />
              </label>
              <div>
                <span className="field-label">{t('auth.avatar')}</span>
                <label className="btn btn-ghost btn-small file-btn">
                  {t('auth.chooseImage')}
                  <input type="file" accept="image/*" onChange={(e) => void pick(e.target.files?.[0])} hidden />
                </label>
              </div>
            </div>
            <label className="field">
              <span className="field-label">{t('auth.nickname')}</span>
              <input className="input" autoComplete="nickname" maxLength={24} value={nickname} onChange={(e) => setNickname(e.target.value)} required autoFocus />
            </label>
            <label className="field">
              <span className="field-label">{t('auth.email')}</span>
              <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              <span className="field-hint">{t('auth.emailHint')}</span>
            </label>
            <label className="field">
              <span className="field-label">{t('auth.password')}</span>
              <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            {inviteRequired && (
              <label className="field">
                <span className="field-label">{t('auth.invite')}</span>
                <input className="input" value={invite} onChange={(e) => setInvite(e.target.value)} required />
              </label>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {t(errorKey(error))}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-big" disabled={busy}>
          {mode === 'login' ? t('auth.login') : t('auth.createAccount')}
        </button>
        <p className="auth-switch">
          {mode === 'login' ? (
            <>
              {t('auth.noAccount')} <Link to="/register">{t('auth.register')}</Link>
            </>
          ) : (
            <>
              {t('auth.haveAccount')} <Link to="/login">{t('auth.login')}</Link>
            </>
          )}
        </p>
        {mode === 'login' && <p className="muted small center">{t('auth.forgot')}</p>}
        <p className="center small">
          <Link to="/rules">{t('nav.rules')}</Link>
        </p>
      </form>
    </div>
  );
}
