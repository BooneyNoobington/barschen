import { useEffect, useState } from 'react';
import type { FinishedGame, HallPlayer } from '../../../shared/protocol.ts';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { Link } from '../lib/router.tsx';
import { Avatar } from '../components/Avatar.tsx';
import { SettingsSummary } from '../components/SettingsSummary.tsx';

export function Hall() {
  const { t, n, n1, date } = useI18n();
  const { user } = useAuth();
  const [data, setData] = useState<{ players: HallPlayer[]; recent: FinishedGame[] } | null>(null);

  useEffect(() => {
    api<{ players: HallPlayer[]; recent: FinishedGame[] }>('GET', '/hall')
      .then(setData)
      .catch(() => setData({ players: [], recent: [] }));
  }, []);

  if (!data) return <div className="loading">{t('common.loading')}</div>;

  return (
    <div className="hall">
      <h1 className="page-title">🏆 {t('hall.title')}</h1>
      {data.players.length === 0 ? (
        <p className="card empty-note">{t('hall.empty')}</p>
      ) : (
        <section className="card">
          <div className="table-scroll">
            <table className="hall-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('hall.player')}</th>
                  <th>{t('hall.games')}</th>
                  <th>{t('hall.wins')}</th>
                  <th>{t('hall.oles')}</th>
                  <th>{t('hall.best')}</th>
                  <th>{t('hall.avg')}</th>
                </tr>
              </thead>
              <tbody>
                {data.players.map((p, i) => (
                  <tr key={p.id} className={p.id === user?.id ? 'me' : ''}>
                    <td>{i < 3 && p.wins > 0 ? ['🥇', '🥈', '🥉'][i] : i + 1}</td>
                    <td>
                      <span className="hall-player">
                        <Avatar userId={p.id} version={p.avatar} name={p.nickname} size={30} />
                        {p.nickname}
                      </span>
                    </td>
                    <td>{n(p.games)}</td>
                    <td>
                      <strong>{n(p.wins)}</strong>
                    </td>
                    <td>{p.oles > 0 ? `💃 ${n(p.oles)}` : '–'}</td>
                    <td>{p.bestTurn === null ? '–' : n(p.bestTurn)}</td>
                    <td>{p.avgTurn === null ? '–' : n1(p.avgTurn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">{t('hall.note')}</p>
        </section>
      )}

      {data.recent.length > 0 && (
        <>
          <h2 className="section-title">{t('hall.recent')}</h2>
          <div className="recent-games">
            {data.recent.map((g) => (
              <Link key={g.id} to={`/game/${g.id}`} className="card recent-game">
                <div className="recent-head">
                  <strong>{g.name}</strong>
                  <span className="muted small">{date(g.finishedAt)}</span>
                </div>
                <SettingsSummary settings={g.settings} compact />
                <ol className="recent-players">
                  {g.players.map((p, i) => (
                    <li key={i} className={p.winner ? 'winner' : p.left ? 'left' : ''}>
                      {p.winner ? '🏆' : `${i + 1}.`} {p.name} <span className="muted">{n(p.total)}</span>
                    </li>
                  ))}
                </ol>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
