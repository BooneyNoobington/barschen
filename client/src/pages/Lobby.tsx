import { useEffect, useState } from 'react';
import type { FinishedGame, LobbyGame } from '../../../shared/protocol.ts';
import { type GameSettings, defaultSettings, sanitizeSettings } from '../../../shared/rules.ts';
import { errorCode } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { errorKey, useI18n } from '../lib/i18n.tsx';
import { Link, navigate } from '../lib/router.tsx';
import { request, socket } from '../lib/socket.ts';
import { Avatar } from '../components/Avatar.tsx';
import { IconEye, IconPlus, IconTrophy, IconUsers } from '../components/Icons.tsx';
import { Modal } from '../components/Modal.tsx';
import { SettingsForm } from '../components/SettingsForm.tsx';
import { SettingsSummary } from '../components/SettingsSummary.tsx';
import { useToast } from '../components/Toasts.tsx';
import { Logo } from '../components/Header.tsx';

const LAST_SETTINGS = 'barschen.lastSettings';

function loadLastSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(LAST_SETTINGS);
    if (raw) return sanitizeSettings(JSON.parse(raw), defaultSettings());
  } catch {
    /* ignore */
  }
  return defaultSettings();
}

function PlayerStack({ game }: { game: LobbyGame }) {
  const players = game.players.filter((p) => !p.left);
  return (
    <div className="avatar-stack">
      {players.slice(0, 7).map((p) => (
        <Avatar key={p.id} userId={p.userId} version={p.avatar} name={p.name} bot={p.bot} size={32} />
      ))}
      {players.length > 7 && <span className="avatar avatar-more">+{players.length - 7}</span>}
    </div>
  );
}

function GameCard({ game, meId, onJoin }: { game: LobbyGame; meId: number; onJoin: (g: LobbyGame) => void }) {
  const { t } = useI18n();
  const seated = game.players.some((p) => p.userId === meId && !p.left);
  const full = game.players.length >= game.settings.maxPlayers;
  const running = game.status !== 'lobby';
  return (
    <article className={`game-card${seated ? ' mine' : ''}${running ? ' running' : ''}`}>
      <div className="game-card-head">
        <h3>{game.name}</h3>
        {running ? (
          <span className="badge badge-live">{game.status === 'tiebreak' ? t('lobby.tiebreak') : t('lobby.roundOf', { r: Math.min(game.round + 1, game.settings.rounds), n: game.settings.rounds })}</span>
        ) : (
          <span className="badge">{t('lobby.players', { n: game.players.length, max: game.settings.maxPlayers })}</span>
        )}
      </div>
      <p className="muted small">{t('lobby.host', { name: game.hostName })}</p>
      <PlayerStack game={game} />
      <SettingsSummary settings={game.settings} compact />
      <div className="game-card-foot">
        {game.online > 0 && (
          <span className="muted small">
            <IconUsers size={14} /> {t('lobby.online', { n: game.online })}
          </span>
        )}
        {seated ? (
          <Link to={`/game/${game.id}`} className="btn btn-primary">
            {t('lobby.enter')}
          </Link>
        ) : running ? (
          <Link to={`/game/${game.id}`} className="btn btn-ghost">
            <IconEye size={18} /> {t('lobby.watch')}
          </Link>
        ) : (
          <button type="button" className="btn btn-primary" disabled={full} onClick={() => onJoin(game)}>
            {full ? t('lobby.full') : t('lobby.join')}
          </button>
        )}
      </div>
    </article>
  );
}

export function Lobby() {
  const { user } = useAuth();
  const { t, date } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<{ games: LobbyGame[]; finished: FinishedGame[] } | null>(null);
  const [creating, setCreating] = useState(false);
  const [settings, setSettings] = useState<GameSettings>(loadLastSettings);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const subscribe = () => {
      request<{ games: LobbyGame[]; finished: FinishedGame[] }>('lobby:subscribe')
        .then(setData)
        .catch(() => {});
    };
    if (socket.connected) subscribe();
    socket.on('connect', subscribe);
    socket.on('lobby:update', setData);
    return () => {
      socket.off('connect', subscribe);
      socket.off('lobby:update', setData);
      if (socket.connected) socket.emit('lobby:unsubscribe', {});
    };
  }, []);

  if (!user) return null;

  const open = data?.games.filter((g) => g.status === 'lobby') ?? [];
  const running = data?.games.filter((g) => g.status !== 'lobby') ?? [];
  const mine = data?.games.find((g) => g.status !== 'lobby' && g.players.some((p) => p.userId === user.id && !p.left));

  const join = async (g: LobbyGame) => {
    try {
      await request('game:join', { id: g.id });
      navigate(`/game/${g.id}`);
    } catch (e) {
      toast(t(errorKey(errorCode(e))), 'error');
    }
  };

  const create = async () => {
    setBusy(true);
    try {
      const r = await request<{ id: string }>('game:create', { settings, name: name.trim() || t('lobby.tableName', { name: user.nickname }) });
      try {
        localStorage.setItem(LAST_SETTINGS, JSON.stringify(settings));
      } catch {
        /* ignore */
      }
      setCreating(false);
      navigate(`/game/${r.id}`);
    } catch (e) {
      toast(t(errorKey(errorCode(e))), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lobby">
      <section className="hero card">
        <div className="hero-text">
          <h1>{t('lobby.hello', { name: user.nickname })}</h1>
          <p>{t('lobby.intro')}</p>
          <button
            type="button"
            className="btn btn-primary btn-big btn-roll"
            onClick={() => {
              setName('');
              setCreating(true);
            }}
          >
            <IconPlus /> {t('lobby.newTable')}
          </button>
        </div>
        <div className="hero-art" aria-hidden="true">
          <Logo size={110} />
        </div>
      </section>

      {mine && (
        <Link to={`/game/${mine.id}`} className="card banner-rejoin">
          <span>🎲 {t('lobby.yourGame', { name: mine.name })}</span>
          <span className="btn btn-primary btn-small">{t('lobby.backToGame')}</span>
        </Link>
      )}

      <h2 className="section-title">{t('lobby.open')}</h2>
      {data && open.length === 0 && <p className="card empty-note">{t('lobby.empty')}</p>}
      {!data && <p className="muted">{t('common.loading')}</p>}
      <div className="game-grid">
        {open.map((g) => (
          <GameCard key={g.id} game={g} meId={user.id} onJoin={join} />
        ))}
      </div>

      {running.length > 0 && (
        <>
          <h2 className="section-title">{t('lobby.running')}</h2>
          <div className="game-grid">
            {running.map((g) => (
              <GameCard key={g.id} game={g} meId={user.id} onJoin={join} />
            ))}
          </div>
        </>
      )}

      {data && data.finished.length > 0 && (
        <>
          <h2 className="section-title">{t('lobby.finished')}</h2>
          <div className="finished-list card">
            {data.finished.map((g) => {
              const winners = g.players.filter((p) => p.winner).map((p) => p.name);
              return (
                <Link key={g.id} to={`/game/${g.id}`} className="finished-row">
                  <span className="finished-name">{g.name}</span>
                  <span className="finished-winner">🏆 {t('lobby.wonBy', { names: winners.join(' & ') })}</span>
                  <span className="muted small">{date(g.finishedAt)}</span>
                </Link>
              );
            })}
            <Link to="/hall" className="finished-row more">
              <IconTrophy size={18} /> {t('lobby.hallTeaser')}
            </Link>
          </div>
        </>
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title={t('lobby.newTable')}
        wide
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void create()}>
              🎲 {t('settings.create')}
            </button>
          </>
        }
      >
        <SettingsForm settings={settings} onChange={setSettings} name={name} onName={setName} />
      </Modal>
    </div>
  );
}
