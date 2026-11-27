import { useState } from 'react';
import type { GameState } from '../../../shared/engine.ts';
import type { GameSettings } from '../../../shared/rules.ts';
import { errorCode } from '../lib/api.ts';
import { errorKey, useI18n } from '../lib/i18n.tsx';
import { navigate } from '../lib/router.tsx';
import { request } from '../lib/socket.ts';
import { Avatar } from './Avatar.tsx';
import { IconCheck, IconCopy, IconCrown, IconPlus, IconRobot, IconWifiOff, IconX } from './Icons.tsx';
import { Modal } from './Modal.tsx';
import { SettingsForm } from './SettingsForm.tsx';
import { SettingsSummary } from './SettingsSummary.tsx';
import { useToast } from './Toasts.tsx';

export function WaitingRoom({ state, online, meId }: { state: GameState; online: number[]; meId: number }) {
  const { t } = useI18n();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{ settings: GameSettings; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const isHost = state.hostId === meId;
  const seated = state.players.some((p) => p.userId === meId);
  const full = state.players.length >= state.settings.maxPlayers;
  const host = state.players.find((p) => p.userId === state.hostId);
  const link = `${location.origin}/game/${state.id}`;

  const call = async (event: string, payload: object = {}) => {
    setBusy(true);
    try {
      await request(event, { id: state.id, ...payload });
      return true;
    } catch (e) {
      toast(t(errorKey(errorCode(e))), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const input = document.getElementById('invite-link') as HTMLInputElement | null;
      input?.select();
      document.execCommand?.('copy');
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const emptySeats = Math.max(0, Math.min(state.settings.maxPlayers, 8) - state.players.length);

  return (
    <section className="card waiting">
      <header className="waiting-head">
        <div>
          <h2>{state.name}</h2>
          <p className="muted">{isHost ? t('wait.title') : t('wait.waitHost', { name: host?.name ?? '…' })}</p>
        </div>
        <SettingsSummary settings={state.settings} />
      </header>

      <div className="invite">
        <span className="invite-label">{t('wait.invite')}</span>
        <div className="invite-row">
          <input id="invite-link" className="input" readOnly value={link} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn btn-ghost" onClick={() => void copy()}>
            {copied ? <IconCheck size={18} /> : <IconCopy size={18} />} {copied ? t('wait.copied') : t('wait.copy')}
          </button>
        </div>
      </div>

      <h3 className="seats-title">
        {t('wait.seats')} <span className="muted">({state.players.length}/{state.settings.maxPlayers})</span>
      </h3>
      <ul className="seats">
        {state.players.map((p) => {
          const isOnline = p.bot || (p.userId !== null && online.includes(p.userId));
          return (
            <li key={p.id} className={`seat${p.userId === meId ? ' me' : ''}`}>
              <div className="seat-avatar">
                <Avatar userId={p.userId} version={p.avatar} name={p.name} bot={p.bot} size={64} />
                {p.userId === state.hostId && (
                  <span className="seat-crown" title={t('board.host')}>
                    <IconCrown size={18} />
                  </span>
                )}
                {!isOnline && (
                  <span className="seat-offline" title={t('game.offline')}>
                    <IconWifiOff size={14} />
                  </span>
                )}
              </div>
              <span className="seat-name">
                {p.bot && <IconRobot size={14} />} {p.name}
              </span>
              {isHost && p.userId !== meId && (
                <button type="button" className="seat-kick" onClick={() => void call('game:kick', { playerId: p.id })} title={t('wait.kick')} aria-label={`${t('wait.kick')} ${p.name}`}>
                  <IconX size={14} />
                </button>
              )}
            </li>
          );
        })}
        {Array.from({ length: emptySeats }, (_, i) => (
          <li key={`empty-${i}`} className="seat empty" aria-hidden="true">
            <div className="seat-avatar">
              <span className="avatar empty-chair">🪑</span>
            </div>
          </li>
        ))}
      </ul>

      {!seated && <p className="muted center">{t('wait.spectator')}</p>}
      {isHost && state.players.length === 1 && <p className="muted center">{t('wait.solo')}</p>}

      <div className="waiting-actions">
        {!seated && (
          <button type="button" className="btn btn-primary btn-big" disabled={busy || full} onClick={() => void call('game:join')}>
            {full ? t('lobby.full') : t('wait.join')}
          </button>
        )}
        {isHost && (
          <>
            <button type="button" className="btn btn-primary btn-big btn-roll" disabled={busy || state.players.length === 0} onClick={() => void call('game:start')}>
              🎲 {t('wait.start')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy || full} onClick={() => void call('game:addBot')}>
              <IconPlus size={18} /> {t('wait.addBot')}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setDraft({ settings: state.settings, name: state.name });
                setEditing(true);
              }}
            >
              {t('wait.editRules')}
            </button>
          </>
        )}
        {seated && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={async () => {
              if (await call('game:leave')) navigate('/');
            }}
          >
            {t('wait.leave')}
          </button>
        )}
      </div>

      <Modal
        open={editing && !!draft}
        onClose={() => setEditing(false)}
        title={t('settings.title')}
        wide
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={async () => {
                if (draft && (await call('game:settings', { settings: draft.settings, name: draft.name }))) setEditing(false);
              }}
            >
              {t('common.save')}
            </button>
          </>
        }
      >
        {draft && (
          <SettingsForm
            settings={draft.settings}
            name={draft.name}
            minPlayers={state.players.length}
            onChange={(settings) => setDraft({ ...draft, settings })}
            onName={(name) => setDraft({ ...draft, name })}
          />
        )}
      </Modal>
    </section>
  );
}
