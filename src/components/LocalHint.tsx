import { useState, type AnimationEvent } from 'react';
import { StarButton } from './StarButton';

const KEY = 'keyhole.hint.run-locally';

function seen() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The GitHub button, with a one-time hand-drawn note pointing at it. The note goes away for good once the
 * pointer touches it or the button. It only shows on hover-capable screens (see `.gh-hint` in the CSS).
 */
export function GitHubWithHint({ show }: { show: boolean }) {
  const [state, setState] = useState<'shown' | 'leaving' | 'gone'>(() => (seen() ? 'gone' : 'shown'));

  const dismiss = () => {
    if (state !== 'shown') return;
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* private mode: it just comes back next time */
    }
    setState('leaving');
  };

  const onAnimationEnd = (e: AnimationEvent) => {
    if (e.animationName === 'gh-hint-out') setState('gone');
  };

  return (
    <div className="gh-anchor" onMouseEnter={dismiss} onFocus={dismiss}>
      <StarButton />
      {show && state !== 'gone' && (
        <div
          className="gh-hint"
          data-leaving={state === 'leaving' || undefined}
          aria-hidden="true"
          onAnimationEnd={onAnimationEnd}
        >
          <svg width="44" height="52" viewBox="0 0 44 52" fill="none">
            <path
              className="gh-hint-line"
              pathLength={1}
              d="M8 43Q26 43 26 3"
            />
            <path className="gh-hint-head" pathLength={1} d="M22.5 9 26 3l3.5 6" />
          </svg>
          <span>
            Review the code and
            <br />
            run Keyhole yourself
          </span>
        </div>
      )}
    </div>
  );
}
