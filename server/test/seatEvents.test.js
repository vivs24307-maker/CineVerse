import { once } from 'node:events';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeatEvents } from '../src/lib/seatEvents.js';

test('local seat signals reach only subscribers for that show', async () => {
  const bus = createSeatEvents();
  await bus.start();
  let hits = 0;
  const off = bus.onSeatsChanged(7, () => hits++);
  bus.notifySeats(8);
  bus.notifySeats(7);
  off();
  bus.notifySeats(7);
  assert.equal(hits, 1);
});

const redisUrl = process.env.TEST_REDIS_URL;
test('Redis relays seat signals between instances without echoing to the sender', {
  skip: !redisUrl,
  timeout: 12_000,
}, async () => {
  const producer = createSeatEvents({ redisUrl });
  const consumer = createSeatEvents({ redisUrl });
  const controller = new AbortController();
  try {
    await Promise.all([producer.start(), consumer.start()]);
    let localHits = 0;
    producer.onSeatsChanged(7, () => localHits++);
    const target = new EventTarget();
    consumer.onSeatsChanged(7, () => target.dispatchEvent(new Event('seats')));
    const received = once(target, 'seats', { signal: controller.signal });
    producer.notifySeats(7);
    await Promise.race([received, new Promise((_, reject) => {
      const timeout = setTimeout(() => reject(new Error('Redis did not relay seat updates')), 4_000);
      controller.signal.addEventListener('abort', () => clearTimeout(timeout), { once: true });
    })]);
    assert.equal(localHits, 1);
  } finally {
    controller.abort();
    producer.stop();
    consumer.stop();
  }
});

test('watchedShows lists only shows with an open seat map', () => {
  const events = createSeatEvents();
  const offA = events.onSeatsChanged(7, () => {});
  const offB = events.onSeatsChanged(7, () => {});
  const offC = events.onSeatsChanged(9, () => {});
  assert.deepEqual(events.watchedShows().sort(), [7, 9]);
  offA(); offC();
  assert.deepEqual(events.watchedShows(), [7]);
  offB();
  assert.deepEqual(events.watchedShows(), []);
});
