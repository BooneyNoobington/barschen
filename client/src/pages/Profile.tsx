import { type FormEvent, useState } from 'react';
import type { PublicUser } from '../../../shared/protocol.ts';
import { api, errorCode } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { imageToAvatar } from '../lib/avatar.ts';
import { type Lang, errorKey, useI18n } from '../lib/i18n.tsx';
import { type ThemePref, usePrefs } from '../lib/prefs.tsx';
import { Avatar } from '../components/Avatar.tsx';
import { useToast } from '../components/Toasts.tsx';

export function Profile() {
  const { user, setUser, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const { themePref, setThemePref, sound, setSound } = usePrefs();
  const toast = useToast();
  const [nickname, setNickname] = useState(user?.nickname ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  const fail = (e: unknown) => toast(t(errorKey(errorCode(e))), 'error');

  const saveAccount = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ user: PublicUser }>('PATCH', '/me', { nickname, email });
      setUser(r.user);
      toast(t('profile.saved'), 'success');
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const changeLang = async (l: Lang) => {
    setLang(l);
    try {
      const r = await api<{ user: PublicUser }>('PATCH', '/me', { lang: l });
      setUser(r.user);
    } catch {
      /* language still switched locally */
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await imageToAvatar(file);
      const r = await api<{ user: PublicUser }>('PUT', '/me/avatar', { dataUrl });
      setUser(r.user);
      toast(t('profile.saved'), 'success');
    } catch (err) {
      fail(err instanceof Error && err.message === 'invalidImage' ? new Error() : err);
    }
  };

  const removeAvatar = async () => {
    try {
      const r = await api<{ user: PublicUser }>('DELETE', '/me/avatar');
      setUser(r.user);
    } catch (err) {
      fail(err);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('POST', '/me/password', { current, next });
      setCurrent('');
      setNext('');
      toast(t('profile.passwordChanged'), 'success');
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const themes: ThemePref[] = ['auto', 'classic', 'christmas', 'newyear'];

  return (
    <div className="profile">
      <div className="page-head">
        <h1 className="page-title">{t('profile.title')}</h1>
        <button type="button" className="btn btn-ghost" onClick={() => void logout()}>
          {t('nav.logout')}
        </button>
      </div>
      <div className="profile-grid">
        <section className="card">
          <h3>{t('profile.picture')}</h3>
          <div className="avatar-editor">
            <Avatar userId={user.id} version={user.avatar} name={user.nickname} size={112} />
            <div className="stack">
              <label className="btn btn-primary file-btn">
                {t('profile.upload')}
                <input type="file" accept="image/*" hidden onChange={(e) => void upload(e.target.files?.[0])} />
              </label>
              {user.avatar > 0 && (
                <button type="button" className="btn btn-ghost" onClick={() => void removeAvatar()}>
                  {t('profile.remove')}
                </button>
              )}
            </div>
          </div>
        </section>

        <form className="card" onSubmit={saveAccount}>
          <h3>{t('profile.account')}</h3>
          <label className="field">
            <span className="field-label">{t('auth.nickname')}</span>
            <input className="input" value={nickname} maxLength={24} onChange={(e) => setNickname(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">{t('auth.email')}</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <span className="field-hint">{t('auth.emailHint')}</span>
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || (nickname === user.nickname && email === user.email)}>
            {t('common.save')}
          </button>
        </form>

        <section className="card">
          <h3>{t('profile.appearance')}</h3>
          <div className="field">
            <span className="field-label">{t('profile.language')}</span>
            <div className="segmented">
              {(['de', 'en'] as Lang[]).map((l) => (
                <button key={l} type="button" className={lang === l ? 'active' : ''} onClick={() => void changeLang(l)}>
                  {l === 'de' ? 'Deutsch' : 'English'}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">{t('profile.theme')}</span>
            <div className="radio-list">
              {themes.map((th) => (
                <label key={th} className="radio">
                  <input type="radio" name="theme" checked={themePref === th} onChange={() => setThemePref(th)} />
                  <span>{t(`theme.${th}`)}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="toggle">
            <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
            <span className="toggle-track" aria-hidden="true" />
            <span className="toggle-label">{t('profile.sound')}</span>
          </label>
        </section>

        <form className="card" onSubmit={changePassword}>
          <h3>{t('profile.password')}</h3>
          <label className="field">
            <span className="field-label">{t('profile.currentPassword')}</span>
            <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">{t('profile.newPassword')}</span>
            <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || !current || !next}>
            {t('common.save')}
          </button>
        </form>
      </div>
    </div>
  );
}
