import { io, type Socket } from 'socket.io-client';
import { ApiError } from './api.ts';

export const socket: Socket = io({ autoConnect: false, withCredentials: true });

/** Emit an event and wait for the server's acknowledgement ({ ok, ... }). */
export async function request<T = Record<string, never>>(event: string, payload: object = {}, timeoutMs = 8000): Promise<T> {
  if (!socket.connected) throw new ApiError('network');
  let reply: { ok: boolean; error?: string } & Record<string, unknown>;
  try {
    reply = await socket.timeout(timeoutMs).emitWithAck(event, payload);
  } catch {
    throw new ApiError('network');
  }
  if (!reply?.ok) throw new ApiError(reply?.error ?? 'server');
  return reply as unknown as T;
}
