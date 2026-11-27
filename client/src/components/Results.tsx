import { useEffect, useRef, useState } from 'react';
import { type GameState, standings } from '../../../shared/engine.ts';
import { errorCode } from '../lib/api.ts';
import { errorKey, useI18n } from '../lib/i18n.tsx';
import { usePrefs } from '../lib/prefs.tsx';
import { navigate } from '../lib/router.tsx';
import { request } from '../lib/socket.ts';
import { sfx } from '../lib/sound.ts';
import { Avatar } from './Avatar.tsx';
import { burst } from './Festive.tsx';
import { IconCrown } from './Icons.tsx';
import { SettingsSummary } from './SettingsSummary.tsx';
import { useToast } from './Toasts.tsx';

export function Results({ state, meId }: { state: GameState; meId: number }) {
  const { t, n, date } = useI18n();
  const { theme } = usePrefs();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const celebrated = useRef(false);
  const rows = standings(state);
  const winners = state.winners.map((seat) => state.players[seat]!);
  const iWon = winners.some((p) => p.userId === meId);
  const abandoned = state.status === 'abandoned';

  useEffect(() => {
    if (celebrated.current || abandoned) return;
    celebrated.current = true;
    // Only make a fuss if the game just ended (not when browsing old games).
    if (state.finishedAt && Date.now() - state.finishedAt < 2 * 60 * 1000) {
      burst('win', theme);
      setTimeout(() => burst('win', theme), 700);
      sfx.win();
    }
  }, [abandoned, state.finishedAt, theme]);

  const podium = rows.filter((r) => !r.left && r.rank <= 3).slice(0, 3);
  const order = podium.length === 3 ? [podium[1]!, podium[0]!, podium[2]!] : podium.length === 2 ? [podium[1]!, podium[0]!] : podium;

  const rematch = async () => {
    setBusy(true);
    try {
      const r = await request<{ id: string }>('game:rematch', { id: state.id });
      navigate(`/game/${r.id}`);
    } catch (e) {
      toast(t(errorKey(errorCode(e))), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card results">
      <header className="results-head">
        <h2>{abandoned ? t('res.abandoned') : t('res.title')}</h2>
        {!abandoned && winners.length > 0 && (
          <p className="winner-line">
            {iWon && winners.length === 1 ? `🎉 ${t('res.youWon')}` : winners.length === 1 ? t('res.winner', { name: winners[0]!.name }) : t('res.winners', { names: winners.map((w) => w.name).join(' & ') })}
          </p>
        )}
        <p className="muted small">
          {state.name}
          {state.finishedAt ? ` · ${date(state.finishedAt)}` : ''}
        </p>
        <SettingsSummary settings={state.settings} compact />
      </header>

      {!abandoned && (
        <div className="podium">
          {order.map((r) => {
            const p = state.players[r.seat]!;
            const winner = state.winners.includes(r.seat);
            return (
              <div key={p.id} className={`podium-step place-${winner ? 1 : r.rank}`}>
                {winner && (
                  <span className="podium-crown">
                    <IconCrown size={30} />
                  </span>
                )}
                <Avatar userId={p.userId} version={p.avatar} name={p.name} bot={p.bot} size={winner ? 84 : 64} />
                <span className="podium-name">{p.name}</span>
                <span className="podium-score">{n(p.total)}</span>
                <span className="podium-block">{winner ? 1 : r.rank}</span>
              </div>
            );
          })}
        </div>
      )}

      <h3>{t('res.final')}</h3>
      <div className="rounds-wrap">
        <table className="rounds-table final">
          <thead>
            <tr>
              <th>#</th>
              <th />
              {Array.from({ length: state.settings.rounds }, (_, r) => (
                <th key={r}>{r + 1}</th>
              ))}
              <th>{t('board.total')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const p = state.players[r.seat]!;
              return (
                <tr key={p.id} className={`${p.userId === meId ? 'me' : ''}${p.left ? ' left' : ''}`}>
                  <td>{p.left ? '–' : r.rank}</td>
                  <th scope="row">
                    {p.name}
                    {p.oles > 0 && <span className="ole-count"> 💃×{p.oles}</span>}
                  </th>
                  {p.scores.map((v, i) => (
                    <td key={i}>{v === null ? '·' : n(v)}</td>
                  ))}
                  <td className="sum">{n(p.total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {state.tiebreak && (
        <div className="tb-summary">
          <h3>⚔️ {t('res.tiebreak')}</h3>
          {state.tiebreak.rounds.map((round, i) => (
            <p key={i}>
              <strong>{t('tb.round', { n: i + 1 })}:</strong>{' '}
              {round.contenders.map((seat, j) => `${state.players[seat]!.name} ${round.results[j] === null ? '–' : n(round.results[j]!)}`).join(' · ')}
            </p>
          ))}
        </div>
      )}

      <div className="results-actions">
        <button type="button" className="btn btn-primary btn-big" disabled={busy} onClick={() => void rematch()}>
          🎲 {state.rematch ? t('res.joinRematch') : t('res.rematch')}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}>
          {t('res.toLobby')}
        </button>
      </div>
    </section>
  );
}
