import { nextThemePref, setThemePref, THEME_LABEL, useTheme } from '../state/theme';
import { Icon } from './ui';

/** The keyhole logo doubles as the theme switch: system → opposite → same → system. */
export function ThemeButton({ onChange }: { onChange: (hint: string) => void }) {
  const pref = useTheme((s) => s.pref);
  const next = nextThemePref(pref);
  return (
    <button
      type="button"
      className="brand-mark"
      aria-label={`Theme: ${THEME_LABEL[pref]}. Switch to ${THEME_LABEL[next]}.`}
      title={`Theme: ${THEME_LABEL[pref]}`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setThemePref(next, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
        onChange(`${THEME_LABEL[next]} theme`);
      }}
    >
      <Icon.keyhole />
    </button>
  );
}
