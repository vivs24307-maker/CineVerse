import { config } from '../config.js';
import { createSeatEvents } from './seatEvents.js';

export const {
  start: startSeatEvents,
  stop: stopSeatEvents,
  notifySeats,
  onSeatsChanged,
  watchedShows,
} = createSeatEvents({ redisUrl: config.redisUrl });
