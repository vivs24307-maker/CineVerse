import { useMemo } from 'react';
import { Link } from 'react-router-dom';

const COLS = 16;
const ROWS = 4;

/**
 * A call-to-action whose fill dissolves into its hover colour pixel by pixel (and back on leave).
 * Renders a <Link> when given `to`, otherwise a <button>.
 */
export default function PixelButton({ to, children, className = '', variant = 'primary', magnetic = true, ...rest }) {
  // A fixed pseudo-random order per button, so the dissolve looks organic but never flickers between renders
  const delays = useMemo(() => {
    let seed = 7;
    return Array.from({ length: COLS * ROWS }, () => {
      seed = (seed * 9301 + 49297) % 233280;
      return (seed / 233280).toFixed(3);
    });
  }, []);
  const inner = (
    <>
      <span className="px-grid" aria-hidden="true">
        {delays.map((d, i) => <i key={i} style={{ '--d': d }} />)}
      </span>
      <span className="px-label">{children}</span>
    </>
  );
  const cls = `px-btn px-${variant} ${className}`;
  const mag = magnetic ? { 'data-magnetic': '0.22' } : {};
  if (to) return <Link to={to} className={cls} {...mag} {...rest}>{inner}</Link>;
  return <button type="button" className={cls} {...mag} {...rest}>{inner}</button>;
}
