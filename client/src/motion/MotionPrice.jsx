import { animate, useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { inr } from '../utils.js';
import { transition } from './motion.js';

export default function MotionPrice({ value }) {
  const element = useRef(null);
  const current = useRef(value);
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) {
      current.current = value;
      element.current.textContent = inr(value);
      return;
    }
    const controls = animate(current.current, value, {
      ...transition,
      onUpdate: (next) => {
        current.current = next;
        if (element.current) element.current.textContent = inr(Math.round(next));
      },
    });
    return () => controls.stop();
  }, [value, reduced]);
  return <strong ref={element} aria-label={inr(value)}>{inr(current.current)}</strong>;
}
