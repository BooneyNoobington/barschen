import { useState } from 'react';
import { type GameState, type Standing, standings } from '../../../shared/engine.ts';
import { useI18n } from '../lib/i18n.tsx';
import { Avatar } from './Avatar.tsx';
import { IconCrown, IconRobot, IconWifiOff } from './Icons.tsx';

const MEDALS = ['🥇', '🥈', '🥉'];

function GapLine({ state, row }: { state: GameState; row: Standing }) {
  const { t, n } = useI18n();
  const name = (seat: number) => state.players[seat]!.name;
  const parts: string[] = [];
  if (row.ahead) parts.push(row.ahead.gap === 0 ? `= ${t('board.levelWith', { name: name(row.ahead.seat) })}` : `▲ ${t('board.behindOf', { gap: n(row.ahead.gap), name: name(row.ahead.seat) })}`);
  if (row.behind && row.behind.gap > 0) parts.push(`▼ ${t('board.aheadOf', { gap: n(row.behind.gap), name: name(row.behind.seat) })}`);
  else if (row.behind && !row.ahead) parts.push(`= ${t('board.levelWith', { name: name(row.behind.seat) })}`);
  return <div className="gaps">{parts.map((p, i) => <span key={i}>{p}</span>)}</div>;
}

export function Scoreboard({
  state,
  online,
  meId,
  chances,
  projected,
}: {
  state: GameState;
  online: number[];
  meId: number;
  chances: number[] | null;
  projected: number[] | null;
}) {
  const { t, n, pct } = useI18n();
  const [details, setDetails] = useState(false);
  const rows = standings(state);
  const running = state.status === 'playing' || state.status === 'tiebreak';
  const activeSeat = running && state.turn ? state.turn.seat : -1;
  const s = state.settings;

  return (
    <section className="card scoreboard">
      <header className="card-head">
        <h3>{t('board.title')}</h3>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => setDetails(!details)} aria-expanded={details}>
          {t('board.details')}
        </button>
      </header>
      <ol className="board-list">
        {rows.map((row) => {
          const p = state.players[row.seat]!;
          const isMe = p.userId === meId;
          const offline = running && !p.bot && p.userId !== null && !online.includes(p.userId) && !p.left;
          return (
            <li key={p.id} className={`board-row${isMe ? ' me' : ''}${row.seat === activeSeat ? ' active' : ''}${p.left ? ' left' : ''}`}>
              <span className="rank">{p.left ? '–' : row.rank <= 3 && state.status !== 'lobby' ? MEDALS[row.rank - 1] : row.rank}</span>
              <Avatar userId={p.userId} version={p.avatar} name={p.name} bot={p.bot} size={38} />
              <div className="who">
                <div className="who-name">
                  <span className="name">{p.name}</span>
                  {isMe && <span className="tag tag-me">{t('board.you')}</span>}
                  {p.userId === state.hostId && (
                    <span className="tag-icon" title={t('board.host')}>
                      <IconCrown size={14} />
                    </span>
                  )}
                  {(p.bot || p.autopilot) && (
                    <span className="tag-icon" title={t('board.robot')}>
                      <IconRobot size={14} />
                    </span>
                  )}
                  {offline && (
                    <span className="tag-icon offline" title={t('game.offline')}>
                      <IconWifiOff size={14} />
                    </span>
                  )}
                  {row.seat === activeSeat && <span className="rolling-dot" aria-hidden="true" />}
                </div>
                {p.left ? <div className="gaps">{t('board.left')}</div> : <GapLine state={state} row={row} />}
              </div>
              <div className="total">
                <span className="total-num">{n(p.total)}</span>
                {row.clinched && <span className="clinched">👑 {t('board.clinched')}</span>}
                {chances && !p.left && (
                  <span className="chance" title={t('board.winChance')}>
                    {pct(chances[row.seat] ?? 0)}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {details && (
        <div className="rounds-wrap">
          <table className="rounds-table">
            <thead>
              <tr>
                <th />
                {Array.from({ length: s.rounds }, (_, r) => (
                  <th key={r} className={r === state.round && running ? 'current' : ''}>
                    {r + 1}
                  </th>
                ))}
                <th>{t('board.total')}</th>
                {projected && <th title={t('board.projection')}>Ø</th>}
              </tr>
            </thead>
            <tbody>
              {state.players.map((p, seat) => (
                <tr key={p.id} className={p.left ? 'left' : ''}>
                  <th scope="row">{p.name}</th>
                  {Array.from({ length: s.rounds }, (_, r) => {
                    const v = p.scores[r];
                    return (
                      <td key={r} className={r === state.round && running ? 'current' : ''}>
                        {v === null || v === undefined ? '·' : n(v)}
                      </td>
                    );
                  })}
                  <td className="sum">{n(p.total)}</td>
                  {projected && <td className="proj">{p.left ? '–' : n(Math.round(projected[seat] ?? 0))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The "where am I" card: place plus the distance to the players directly ahead and behind. */
export function MyStanding({ state, meId }: { state: GameState; meId: number }) {
  const { t, n } = useI18n();
  const rows = standings(state);
  const mine = rows.find((r) => state.players[r.seat]!.userId === meId && !r.left);
  if (!mine) return null;
  const active = rows.filter((r) => !r.left).length;
  const name = (seat: number) => state.players[seat]!.name;
  const leading = mine.rank === 1;
  const shared = leading && rows.some((r) => r !== mine && !r.left && r.rank === 1);
  return (
    <section className={`card my-standing${leading ? ' leading' : ''}`}>
      <div className="my-place">
        <span className="my-rank">{mine.rank}.</span>
        <span>{leading ? (shared ? t('me.sharedLead') : t('me.leading')) : t('me.place', { rank: mine.rank, n: active })}</span>
      </div>
      <div className="my-gaps">
        {mine.ahead && (
          <div className="gap gap-ahead">
            <span className="arrow">▲</span>
            {mine.ahead.gap === 0 ? t('me.levelWith', { name: name(mine.ahead.seat) }) : t('me.behindOf', { gap: n(mine.ahead.gap), name: name(mine.ahead.seat) })}
          </div>
        )}
        {mine.behind && (
          <div className="gap gap-behind">
            <span className="arrow">▼</span>
            {mine.behind.gap === 0 ? t('me.levelWith', { name: name(mine.behind.seat) }) : t('me.aheadOf', { gap: n(mine.behind.gap), name: name(mine.behind.seat) })}
          </div>
        )}
      </div>
    </section>
  );
}
