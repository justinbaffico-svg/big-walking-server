/** Socket contract used by the shared snapshot, voice and disconnect handlers in net.ts. */
export interface GameRoom {
  roomId: string;
  sessionId: string;
  connection: { readonly isOpen: boolean };
  send(type: string, message?: unknown): void;
  leave(consented?: boolean): void;
  onMessage<T>(type: string, fn: (message: T) => void): void;
  onLeave(fn: () => void): void;
  onError(fn: (code: number, message?: string) => void): void;
}

/** Cloudflare builds use a single same-origin socket. The Durable Object reserves and joins
 * synchronously, then waits for 'ready' before sending the initial world. */
export function joinWorker(options: object): Promise<GameRoom> {
  return new Promise((resolve, reject) => {
    const url = new URL('/socket', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url);
    const handlers = new Map<string, (data: unknown) => void>();
    let left: (() => void) | undefined;
    let error: ((code: number, message: string) => void) | undefined;
    const fail = (message: string) => {
      clearTimeout(timer);
      socket.close();
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail('The island did not respond. Reload and try again.'), 15000);
    const send = (type: string, data?: unknown) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify([type, data]));
    };
    socket.onopen = () => send('join', options);
    socket.onclose = () => left ? left() : fail('Connection closed. Reload the game and sign in again.');
    socket.onmessage = (event) => {
      const [type, data] = JSON.parse(event.data);
      if (type === 'error') {
        if (error) error(400, data);
        else fail(data);
      } else if (type === 'joined') {
        clearTimeout(timer);
        resolve({
          roomId: data.code, sessionId: data.id, send,
          connection: { get isOpen() { return socket.readyState === WebSocket.OPEN; } },
          leave: () => socket.close(1000),
          onLeave: fn => { left = fn; },
          onError: fn => { error = fn; },
          onMessage: <T>(key: string, fn: (msg: T) => void) => { handlers.set(key, msg => fn(msg as T)); },
        });
      } else handlers.get(type)?.(data);
    };
  });
}
