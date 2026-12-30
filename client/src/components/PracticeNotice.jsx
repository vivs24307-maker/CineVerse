import { Info } from 'lucide-react';

/** Shown wherever the app says "Pay", so nobody mistakes the simulated checkout for a real one. */
export default function PracticeNotice({ children = 'Nothing is charged, and tickets are not valid at a real cinema or venue.' }) {
  return (
    <p className="practice-notice" role="note">
      <Info size={18} aria-hidden />
      <span><strong>Simulated checkout.</strong> {children}</span>
    </p>
  );
}
