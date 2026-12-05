import { config } from '../config.js';
import { createSeatEvents } from './seatEvents.js';

export const {
  start: startSeatEvents,
  stop: stopSeatEvents,
  notifySeats,
  onSeatsChanged,
} = createSeatEvents({ redisUrl: config.redisUrl });
