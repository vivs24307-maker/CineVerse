import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createClient } from 'redis';

const channel = 'cineverse:seats:v1';

export function createSeatEvents({ redisUrl, logger = console } = {}) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  const source = randomUUID();
  let publisher;
  let subscriber;

  async function start() {
    if (!redisUrl || publisher) return;
    publisher = createClient({
      url: redisUrl,
      disableOfflineQueue: true,
      socket: { connectTimeout: 5_000, reconnectStrategy: (retries) => Math.min(100 * (retries + 1), 3_000) },
    });
    subscriber = publisher.duplicate();
    const onError = (error) => logger.error('Redis seat notifications unavailable:', error.message);
    publisher.on('error', onError);
    subscriber.on('error', onError);
    const timeout = setTimeout(() => stop(), 8_000);
    try {
      await Promise.all([publisher.connect(), subscriber.connect()]);
      await subscriber.subscribe(channel, (message) => {
        let event;
        try { event = JSON.parse(message); } catch { return; }
        if (event?.source !== source && Number.isSafeInteger(event?.showId) && event.showId > 0) {
          emitter.emit(`show:${event.showId}`);
        }
      });
    } catch (error) {
      stop();
      throw new Error('Could not connect Redis seat notifications', { cause: error });
    } finally {
      clearTimeout(timeout);
    }
  }

  function stop() {
    for (const client of [subscriber, publisher]) if (client?.isOpen) client.destroy();
    subscriber = undefined;
    publisher = undefined;
  }

  function notifySeats(showId) {
    emitter.emit(`show:${showId}`);
    if (publisher?.isReady) {
      void publisher.publish(channel, JSON.stringify({ showId, source })).catch((error) => {
        logger.error('Could not publish a seat update:', error.message);
      });
    }
  }

  function onSeatsChanged(showId, listener) {
    const key = `show:${showId}`;
    emitter.on(key, listener);
    return () => emitter.off(key, listener);
  }

  /** Shows whose seat map someone has open right now (on this server). */
  function watchedShows() {
    return emitter.eventNames().map((key) => Number(key.slice('show:'.length)));
  }

  return { start, stop, notifySeats, onSeatsChanged, watchedShows };
}
