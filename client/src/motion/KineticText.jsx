import { Fragment } from 'react';
import { prefersReducedMotion } from './prefs.js';

/** A heading whose words rise one after another out of their own clip. Re-plays when `text` changes. */
export default function KineticText({ text, as: Tag = 'h1', className = '', delay = 0, stagger = 0.06 }) {
  const words = String(text || '').split(' ');
  if (prefersReducedMotion()) return <Tag className={className}>{text}</Tag>;
  return (
    <Tag className={`kinetic ${className}`} aria-label={text} key={text}>
      {words.map((w, i) => (
        // the space sits outside the clipped box, otherwise inline-block swallows it
        <Fragment key={`${w}-${i}`}>
          <span className="kinetic-clip" aria-hidden="true">
            <span className="kinetic-word" style={{ animationDelay: `${delay + i * stagger}s` }}>{w}</span>
          </span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </Tag>
  );
}
