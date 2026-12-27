/**
 * Copyright (c) 2016, Tiernan Cridland
 *
 * Permission to use, copy, modify, and/or distribute this software for any purpose with or without
 * fee is hereby
 * granted, provided that the above copyright notice and this permission notice appear in all
 * copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
 * SOFTWARE INCLUDING ALL
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
 * SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR
 * PROFITS, WHETHER
 * IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION
 * WITH THE USE OR
 * PERFORMANCE OF THIS SOFTWARE.
 *
 * Typings for Service Worker
 * @author Tiernan Cridland
 * @email tiernanc@gmail.com
 * @license: ISC
 */
interface ExtendableEvent extends Event {
  waitUntil(fn: Promise<unknown>): void;
}

// Client API

declare class Client {
  focused: boolean;
  focus(): void;
}

interface Clients {
  matchAll(options?: ClientMatchOptions): Promise<Array<Client>>;
  openWindow(url: string): Promise<void>;
}

interface ClientMatchOptions {
  includeUncontrolled?: boolean;
  type?: 'window';
}

// Notification API

interface NotificationEvent extends ExtendableEvent {
  notification: Notification;
}

// Push API

interface PushEvent extends ExtendableEvent {
  data: PushMessageData;
}

interface PushMessageData {
  text(): string;
}

// Fetch API

interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

// ServiceWorkerGlobalScope

interface ServiceWorkerGlobalScope {
  clients: Clients;
  location: WorkerLocation;
  registration: ServiceWorkerRegistration;

  addEventListener(event: 'install', fn: (event: ExtendableEvent) => unknown): void;
  addEventListener(event: 'activate', fn: () => unknown): void;
  addEventListener(event: 'fetch', fn: (event: FetchEvent) => unknown): void;
  addEventListener(event: 'push', fn: (event?: PushEvent) => unknown): void;
  addEventListener(event: 'notificationclick', fn: (event?: NotificationEvent) => unknown): void;
}
