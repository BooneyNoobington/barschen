import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GameState, LogEntry } from '../../../shared/engine.ts';
import { type ChatMessage, REACTIONS } from '../../../shared/protocol.ts';
import { CHAT_MAX } from '../../../shared/validate.ts';
import { errorKey, useI18n } from '../lib/i18n.tsx';
import { request, socket } from '../lib/socket.ts';
import { errorCode } from '../lib/api.ts';
import { useToast } from './Toasts.tsx';
import { Avatar } from './Avatar.tsx';
import { IconSend } from './Icons.tsx';

type Item = { t: number; key: string; chat?: ChatMessage; log?: LogEntry };

function LogLine({ e, state }: { e: LogEntry; state: GameState }) {
  const { t, n } = useI18n();
  const name = (seat: number) => state.players[seat]?.name ?? '?';
  const names = (seats: number[]) => seats.map(name).join(' & ');
  switch (e.k) {
    case 'start':
      return <>🎲 {t('feed.start')}</>;
    case 'round':
      return <>🔔 {t('feed.round', { n: e.round + 1 })}</>;
    case 'turn':
      return (
        <>
          {e.ole ? '💃 ' : ''}
          {t(e.ole ? 'feed.turnOle' : 'feed.turn', { name: name(e.seat), score: n(e.score) })}
          {e.auto && !state.players[e.seat]?.bot ? ` (${t('feed.robot')})` : ''}
        </>
      );
    case 'forfeit':
      return <>🚪 {t('feed.forfeit', { name: name(e.seat) })}</>;
    case 'tiebreak':
      return <>⚔️ {t('feed.tiebreak', { names: names(e.seats) })}</>;
    case 'tbturn':
      return <>🎯 {t('feed.tbturn', { name: name(e.seat), score: n(e.score) })}</>;
    case 'end':
      return <>🏆 {t(e.winners.length > 1 ? 'feed.endShared' : 'feed.end', { names: names(e.winners) })}</>;
  }
}

export function Feed({ state, chat, meId }: { state: GameState; chat: ChatMessage[]; meId: number }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const items: Item[] = [
    ...state.log.map((e, i) => ({ t: e.t, key: `l${i}-${e.t}`, log: e })),
    ...chat.map((m) => ({ t: m.t, key: `c${m.id}`, chat: m })),
  ].sort((a, b) => a.t - b.t);
  const shown = items.slice(-120);

  useLayoutEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const msg = text.trim();
    if (!msg || sending) return;
    setSending(true);
    try {
      await request('game:chat', { id: state.id, text: msg });
      setText('');
      stick.current = true;
    } catch (err) {
      toast(t(errorKey(errorCode(err))), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card feed">
      <header className="card-head">
        <h3>{t('feed.title')}</h3>
      </header>
      <div className="feed-list" ref={list}>
        {shown.length === 0 && <p className="muted center">{t('feed.empty')}</p>}
        {shown.map((item) =>
          item.chat ? (
            <div key={item.key} className={`chat-msg${item.chat.userId === meId ? ' mine' : ''}`}>
              <Avatar userId={item.chat.userId} version={item.chat.avatar} name={item.chat.name} size={26} />
              <div className="bubble">
                <span className="chat-name">{item.chat.name}</span>
                <span className="chat-text">{item.chat.text}</span>
              </div>
            </div>
          ) : (
            <div key={item.key} className="log-line">
              <LogLine e={item.log!} state={state} />
            </div>
          ),
        )}
      </div>
      <div className="reaction-bar">
        {REACTIONS.map((emoji) => (
          <button key={emoji} type="button" className="reaction-btn" onClick={() => socket.emit('game:react', { id: state.id, emoji })} aria-label={emoji}>
            {emoji}
          </button>
        ))}
      </div>
      <form className="chat-form" onSubmit={send}>
        <input className="input" value={text} maxLength={CHAT_MAX} onChange={(e) => setText(e.target.value)} placeholder={t('feed.placeholder')} aria-label={t('feed.placeholder')} />
        <button type="submit" className="btn btn-primary btn-icon" disabled={!text.trim() || sending} aria-label={t('feed.send')}>
          <IconSend />
        </button>
      </form>
    </section>
  );
}
