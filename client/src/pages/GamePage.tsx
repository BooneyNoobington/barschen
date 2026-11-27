import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, Reaction, Snapshot } from '../../../shared/protocol.ts';
import { errorCode } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { errorKey, useI18n } from '../lib/i18n.tsx';
import { Link, navigate } from '../lib/router.tsx';
import { request, socket } from '../lib/socket.ts';
import { sfx } from '../lib/sound.ts';
import { projections, seatOfUser, tableWinChances } from '../lib/view.ts';
import { Feed } from '../components/Feed.tsx';
import { IconArrowLeft, IconDoor, IconEye } from '../components/Icons.tsx';
import { Confirm } from '../components/Modal.tsx';
import { Results } from '../components/Results.tsx';
import { MyStanding, Scoreboard } from '../components/Scoreboard.tsx';
import { type FloatingReaction, Table } from '../components/Table.tsx';
import { useToast } from '../components/Toasts.tsx';
import { WaitingRoom } from '../components/WaitingRoom.tsx';

export function GamePage({ id }: { id: string }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const reactionId = useRef(0);

  useEffect(() => {
    let alive = true;
    const watch = () => {
      request<{ snapshot: Snapshot; chat: ChatMessage[] }>('game:watch', { id })
        .then((r) => {
          if (!alive) return;
          setSnap(r.snapshot);
          setChat(r.chat);
          setError(null);
        })
        .catch((e) => alive && setError(errorCode(e)));
    };
    const onState = (s: Snapshot) => {
      if (s.state.id === id) setSnap((prev) => (!prev || s.state.v >= prev.state.v ? s : prev));
    };
    const onChat = (p: { gameId: string; message: ChatMessage }) => {
      if (p.gameId !== id) return;
      setChat((c) => (c.some((m) => m.id === p.message.id) ? c : [...c.slice(-199), p.message]));
      if (p.message.userId !== user?.id) sfx.message();
    };
    const onReact = (r: Reaction) => {
      if (r.gameId !== id) return;
      const rid = ++reactionId.current;
      sfx.pop();
      setReactions((list) => [...list.slice(-12), { id: rid, emoji: r.emoji, name: r.name, x: 10 + Math.random() * 80 }]);
      setTimeout(() => setReactions((list) => list.filter((x) => x.id !== rid)), 2600);
    };
    const onDeleted = (p: { id: string }) => {
      if (p.id !== id) return;
      toast(t('error.notFound'));
      navigate('/');
    };
    if (socket.connected) watch();
    socket.on('connect', watch);
    socket.on('game:state', onState);
    socket.on('game:chat', onChat);
    socket.on('game:react', onReact);
    socket.on('game:deleted', onDeleted);
    return () => {
      alive = false;
      socket.off('connect', watch);
      socket.off('game:state', onState);
      socket.off('game:chat', onChat);
      socket.off('game:react', onReact);
      socket.off('game:deleted', onDeleted);
      if (socket.connected) socket.emit('game:unwatch', { id });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const state = snap?.state;
  const meId = user?.id ?? -1;
  const mySeat = state ? seatOfUser(state, meId) : -1;
  const myTurn = !!state?.turn && state.turn.seat === mySeat;

  // Tab title: shout when it's your turn.
  useEffect(() => {
    if (!state) return;
    document.title = myTurn ? `🎲 ${t('game.yourTurn')} · ${state.name}` : `${state.name} · Barschen`;
    return () => {
      document.title = 'Barschen';
    };
  }, [state, myTurn, t]);

  const pro = !!state?.settings.proStats;
  // Win chances only change with scores and rolls – not while somebody is still choosing dice.
  const statsKey = state
    ? `${state.id}|${state.status}|${state.players.map((p) => `${p.total},${p.left ? 1 : 0},${p.scores.filter((x) => x === null).length}`).join(';')}|${state.turn ? `${state.turn.id}:${state.turn.rollsUsed}` : '-'}`
    : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const chances = useMemo(() => (state && pro ? tableWinChances(state) : null), [statsKey, pro]);
  const projected = useMemo(
    () => (state && pro && (state.status === 'playing' || state.status === 'tiebreak') ? projections(state) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [statsKey, pro],
  );

  if (error) {
    return (
      <section className="card narrow center">
        <h2>😕 {t(errorKey(error))}</h2>
        <Link to="/" className="btn btn-primary">
          <IconArrowLeft size={18} /> {t('nav.lobby')}
        </Link>
      </section>
    );
  }
  if (!snap || !state || !user) return <div className="loading">{t('common.loading')}</div>;

  const running = state.status === 'playing' || state.status === 'tiebreak';
  const me = mySeat >= 0 ? state.players[mySeat]! : null;
  const spectators = snap.online.filter((uid) => !state.players.some((p) => p.userId === uid)).length;

  return (
    <div className="game-page">
      <div className="game-main">
        {state.status === 'lobby' && <WaitingRoom state={state} online={snap.online} meId={user.id} />}
        {running && <Table state={state} online={snap.online} meId={user.id} reactions={reactions} chances={chances} />}
        {(state.status === 'finished' || state.status === 'abandoned') && <Results state={state} meId={user.id} />}
      </div>
      <aside className="game-side">
        {running && <MyStanding state={state} meId={user.id} />}
        {state.status !== 'lobby' && <Scoreboard state={state} online={snap.online} meId={user.id} chances={chances} projected={projected} />}
        <Feed state={state} chat={chat} meId={user.id} />
        <div className="side-foot">
          {spectators > 0 && (
            <span className="muted small">
              <IconEye size={14} /> {t('game.watchers', { n: spectators })}
            </span>
          )}
          {running && me && !me.left && (
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmLeave(true)}>
              <IconDoor size={16} /> {t('game.leave')}
            </button>
          )}
        </div>
      </aside>
      <Confirm
        open={confirmLeave}
        danger
        text={t('game.leaveConfirm')}
        confirmLabel={t('game.leave')}
        onCancel={() => setConfirmLeave(false)}
        onConfirm={() => {
          setConfirmLeave(false);
          request('game:leave', { id: state.id })
            .then(() => navigate('/'))
            .catch((e) => toast(t(errorKey(errorCode(e))), 'error'));
        }}
      />
    </div>
  );
}
