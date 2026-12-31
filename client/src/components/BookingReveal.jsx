import { motion, useReducedMotion } from 'motion/react';
import { QRCodeSVG } from 'qrcode.react';
import { fade, fadeUp, transition } from '../motion/motion.js';

export default function BookingReveal({ booking }) {
  const reduced = useReducedMotion();
  return (
    <motion.div className="booking-reveal center" initial="hidden" animate="shown" variants={reduced ? fade : fadeUp} role="status">
      {!reduced && <div className="booking-sparks" aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => <i key={i} style={{ '--angle': `${i * 36}deg`, '--distance': `${40 + (i % 3) * 16}px` }} />)}
      </div>}
      <h3>Booking confirmed</h3>
      <div className="booking-reveal-qr">
        <QRCodeSVG value={`CINEVERSE:${booking.code}:${booking.seats.map((seat) => seat.id).join(',')}`} size={108} />
        {!reduced && <motion.span initial={{ y: 0, opacity: 1 }} animate={{ y: 100, opacity: 0 }} transition={transition} aria-hidden="true" />}
      </div>
      <span className="mono">{booking.code}</span>
    </motion.div>
  );
}
