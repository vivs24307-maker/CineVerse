import { Heart } from 'lucide-react';
import { useSaved } from '../context/SavedContext.jsx';

/** Heart toggle for "Interested". Works inside cards that are links (stops the click from navigating). */
export default function SaveButton({ kind, id, title, variant = 'overlay', label = false }) {
  const { isSaved, toggle } = useSaved();
  const on = isSaved(kind, id);
  return (
    <button
      type="button"
      className={`save-btn save-${variant} ${on ? 'on' : ''}`}
      aria-pressed={on}
      aria-label={on ? `Remove ${title} from saved` : `Save ${title}`}
      title={on ? 'Saved' : 'Save for later'}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggle(kind, id, title); }}
    >
      <Heart size={label ? 17 : 16} fill={on ? 'currentColor' : 'none'} />
      {label && <span>{on ? 'Interested' : "I'm interested"}</span>}
    </button>
  );
}
