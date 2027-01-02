import type { FromPage, ToPage } from "./messages";

/** The part of a WebSocket the live connection uses, so tests can stand in for it. */
export interface LiveSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
}

export interface LiveTicket {
  ticket: string;
  url: string | null;
}

export interface LiveDeps {
  /** A new ticket for the room, from `POST /rooms/{id}/ticket`. */
  ticket: (roomId: string) => Promise<LiveTicket>;
  /** Opens the WebSocket. */
  open?: (url: string) => LiveSocketLike;
  /** Where the page is, for `/api/live` on its own address. */
  location?: Pick<Location, "protocol" | "host">;
  /** Whether a failed ticket request was the service's own answer, so only the live connection is out of reach. */
  answered?: (cause: unknown) => boolean;
}

export interface LiveEvents {
  message: (message: ToPage) => void;
  /** The connection is up (after `welcome`) or down. */
  connected: (up: boolean) => void;
  /** A try to connect failed, or the connection dropped. `answered` is false when the service itself didn't answer. */
  failed?: (answered: boolean) => void;
}

/** Tries again after 1, 2, 4 and 8 seconds, then every 15 (docs/LIVE_SHARING.md). */
export const retryDelays = [1_000, 2_000, 4_000, 8_000, 15_000];
export const pingEvery = 25_000;
/** At most 20 cursors and 15 sketches a second. */
export const cursorEvery = 50;
export const sketchEvery = 67;
const OPEN = 1;
/** The same person opened the game in more tabs than the service keeps, and this was their oldest. */
const replaced = 4410;

/** Sends the latest of something at most once per `every` milliseconds, the last one always. */
class Throttle<T> {
  private last = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest: { value: T } | null = null;

  constructor(private readonly every: number, private readonly flush: (value: T) => void) {}

  push(value: T) {
    this.latest = { value };
    if (this.timer) return;
    const wait = this.last + this.every - performance.now();
    if (wait <= 0) this.send();
    else this.timer = setTimeout(() => this.send(), wait);
  }

  private send() {
    this.timer = null;
    const latest = this.latest;
    this.latest = null;
    if (!latest) return;
    this.last = performance.now();
    this.flush(latest.value);
  }

  cancel() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.latest = null;
  }
}

/**
 * The live connection of one shared game: a ticket, the WebSocket, `hello`, pings, and trying again with a new ticket
 * when it drops. Messages the page sends while it is down are not queued: the room sends what it has again on `welcome`.
 */
export class LiveConnection {
  private socket: LiveSocketLike | null = null;
  private stopped = true;
  /** Counts the starts, so what an earlier one still waits for opens nothing. */
  private run = 0;
  private attempt = 0;
  private welcomed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private waitingForReturn = false;
  private readonly cursors = new Throttle<FromPage>(cursorEvery, (message) => this.send(message));
  private readonly sketches = new Throttle<FromPage>(sketchEvery, (message) => this.send(message));

  constructor(private readonly roomId: string, private readonly deps: LiveDeps, private readonly events: LiveEvents) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.run++;
    window.addEventListener("online", this.online);
    void this.connect();
  }

  stop() {
    this.stopped = true;
    window.removeEventListener("online", this.online);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopWaiting();
    this.drop();
  }

  get up() {
    return this.welcomed && this.socket?.readyState === OPEN;
  }

  /** Sends at once, if the connection is up. */
  send(message: FromPage) {
    if (!this.up) return false;
    this.socket!.send(JSON.stringify(message));
    return true;
  }

  cursor(message: Extract<FromPage, { type: "cursor" }>) {
    if (this.up) this.cursors.push(message);
  }

  sketch(message: Extract<FromPage, { type: "sketch" }>) {
    if (this.up) this.sketches.push(message);
  }

  private drop() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.cursors.cancel();
    this.sketches.cancel();
    const socket = this.socket;
    this.socket = null;
    const wasUp = this.welcomed;
    this.welcomed = false;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try {
        socket.close(1000);
      } catch {
        // Already closed.
      }
    }
    if (wasUp) this.events.connected(false);
  }

  private retry(answered = true) {
    this.drop();
    if (this.stopped || this.retryTimer) return;
    this.events.failed?.(answered);
    const delay = retryDelays[Math.min(this.attempt, retryDelays.length - 1)];
    this.attempt++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }

  /** The computer has the internet again: no need to sit out the wait. */
  private readonly online = () => {
    if (!this.retryTimer) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempt = 0;
    void this.connect();
  };

  /**
   * Connects again once the person is back on this tab. Trying again at once would close another of their tabs, which
   * would do the same to the next.
   */
  private waitForReturn() {
    this.drop();
    if (this.stopped || this.waitingForReturn) return;
    this.events.failed?.(true);
    this.waitingForReturn = true;
    window.addEventListener("focus", this.returned);
    document.addEventListener("visibilitychange", this.returned);
  }

  private stopWaiting() {
    this.waitingForReturn = false;
    window.removeEventListener("focus", this.returned);
    document.removeEventListener("visibilitychange", this.returned);
  }

  private readonly returned = () => {
    if (document.visibilityState === "hidden") return;
    this.stopWaiting();
    this.attempt = 0;
    void this.connect();
  };

  private async connect() {
    const { run } = this;
    let ticket: LiveTicket | null;
    let answered = true;
    try {
      ticket = await this.deps.ticket(this.roomId);
    } catch (cause) {
      ticket = null;
      answered = this.deps.answered?.(cause) ?? true;
    }
    if (this.stopped || run !== this.run) return;
    if (!ticket) {
      this.retry(answered);
      return;
    }
    const where = this.deps.location ?? window.location;
    const url = ticket.url ?? `${where.protocol === "https:" ? "wss" : "ws"}://${where.host}/api/live`;
    let socket: LiveSocketLike;
    try {
      socket = (this.deps.open ?? ((address) => new WebSocket(address)))(url);
    } catch {
      this.retry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => socket.send(JSON.stringify({ type: "hello", ticket: ticket.ticket } satisfies FromPage));
    socket.onmessage = (event) => this.receive(event.data);
    socket.onclose = (event) => (event.code === replaced ? this.waitForReturn() : this.retry());
    socket.onerror = () => this.retry();
  }

  private receive(data: unknown) {
    let message: ToPage;
    try {
      message = JSON.parse(String(data)) as ToPage;
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null || typeof message.type !== "string") return;
    if (message.type === "welcome") {
      this.welcomed = true;
      this.attempt = 0;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.send({ type: "ping" }), pingEvery);
      this.events.connected(true);
    }
    if (!this.welcomed) return;
    this.events.message(message);
    if (message.type === "closed") this.stop();
  }
}
