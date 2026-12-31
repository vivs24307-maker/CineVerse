export const easeOut = [0.22, 1, 0.36, 1];
export const duration = { quick: .2, normal: .32, long: .45, hero: .8 };
export const spring = { type: 'spring', stiffness: 260, damping: 26 };
export const transition = { duration: duration.normal, ease: easeOut };
export const stagger = .06;
export const fadeUp = {
  hidden: { opacity: 0, y: 12 },
  shown: { opacity: 1, y: 0, transition },
};
export const fade = {
  hidden: { opacity: 0 },
  shown: { opacity: 1, transition },
};
export const seatMotion = { rowDelay: .008, popDuration: .32, cameraDuration: .8 };
