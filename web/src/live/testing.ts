import type { FromPage, ToPage } from "./messages";

/**
 * A stand-in for the browser's WebSocket in tests: it opens on the next tick, keeps what the page sent, and lets a test
 * play the service's part.
 */
export class FakeSocket {
  static readonly all: FakeSocket[] = [];
  static get last() {
    return FakeSocket.all.at(-1);
  }
  static reset() {
    FakeSocket.all.length = 0;
  }

  readyState = 0;
  readonly sent: FromPage[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.(new Event("open"));
    });
  }

  send(data: string) {
    if (this.readyState !== 1) throw new Error("Not open");
    this.sent.push(JSON.parse(data) as FromPage);
  }

  close() {
    this.readyState = 3;
  }

  /** The service sends a message. */
  receive(message: ToPage) {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(message) }));
  }

  /** The connection drops, or the service closes it with a code of its own. */
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close", { code }));
  }

  of<Type extends FromPage["type"]>(type: Type) {
    return this.sent.filter((message): message is Extract<FromPage, { type: Type }> => message.type === type);
  }
}
