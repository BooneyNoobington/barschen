/** Shapes exchanged between server and browser (REST + Socket.IO). */
import type { GameState, GameStatus } from './engine.ts';
import type { GameSettings } from './rules.ts';

export interface PublicUser {
  id: number;
  nickname: string;
  /** Avatar version; 0 = no picture uploaded. */
  avatar: number;
  lang: string | null;
  email?: string;
  createdAt: number;
}

export interface LobbyPlayer {
  id: string;
  userId: number | null;
  name: string;
  avatar: number;
  bot: boolean;
  left: boolean;
}

export interface LobbyGame {
  id: string;
  name: string;
  status: GameStatus;
  hostId: number;
  hostName: string;
  players: LobbyPlayer[];
  settings: GameSettings;
  round: number;
  createdAt: number;
  finishedAt: number | null;
  winners: string[];
  online: number;
}

export interface ChatMessage {
  id: number;
  userId: number;
  name: string;
  avatar: number;
  text: string;
  t: number;
}

export interface Snapshot {
  state: GameState;
  /** User ids currently looking at this table. */
  online: number[];
}

export interface Reaction {
  gameId: string;
  userId: number;
  name: string;
  emoji: string;
}

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export const REACTIONS = ['🎉', '👏', '😱', '🍀', '😂', '🔥', '🥂', '🙈'] as const;

export interface HallPlayer {
  id: number;
  nickname: string;
  avatar: number;
  games: number;
  wins: number;
  oles: number;
  bestTurn: number | null;
  avgTurn: number | null;
}

export interface FinishedGame {
  id: string;
  name: string;
  finishedAt: number;
  settings: GameSettings;
  players: Array<{ name: string; userId: number | null; avatar: number; bot: boolean; total: number; winner: boolean; left: boolean }>;
}

export const BOT_NAMES = ['Robo-Rudi', 'Bit-Berta', 'Chip-Charlie', 'Elektro-Emil', 'Fuzzy-Frieda', 'Glitch-Günther', 'Hexa-Hanni', 'Kilobyte-Klaus'];
