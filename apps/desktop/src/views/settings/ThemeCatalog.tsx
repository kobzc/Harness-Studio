import { Check } from 'lucide-react';
import { useT } from '../../i18n';
import { useUiStore } from '../../store/ui';
import {
  resolveMode,
  THEME_LABELS,
  THEME_MODES,
  THEME_NAMES,
  type ThemeMode,
  type ThemeName,
} from '../../theme/theme';
import { Choice } from './parts';

/**
 * Swatch of a theme. The element carries the theme attributes, so the semantic tokens resolve to
 * that theme's own palette (in the current effective mode) without repeating any color value.
 */
function Swatch({ name, mode }: { name: ThemeName; mode: ThemeMode }) {
  return (
    <span
      data-theme-name={name}
      data-theme={resolveMode(mode)}
      aria-hidden="true"
      className="flex shrink-0 overflow-hidden rounded-full border border-line-strong"
    >
      <span className="size-4 bg-ground" />
      <span className="size-4 bg-panel" />
      <span className="size-4 bg-accent" />
    </span>
  );
}

export function ThemeCatalog({
  onThemeName,
  onMode,
}: {
  onThemeName: (name: ThemeName) => void;
  onMode: (mode: ThemeMode) => void;
}) {
  const { t } = useT();
  const themeName = useUiStore((s) => s.themeName);
  const mode = useUiStore((s) => s.theme);
  return (
    <div className="space-y-4">
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-xs font-medium text-fg">{t('settings.themeName')}</legend>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {THEME_NAMES.map((name) => (
            <Choice
              key={name}
              name="hs-theme-name"
              checked={themeName === name}
              onSelect={() => onThemeName(name)}
            >
              <Swatch name={name} mode={mode} />
              <span className="flex-1">{THEME_LABELS[name]}</span>
              {themeName === name && <Check className="size-3.5 text-accent" aria-hidden="true" />}
            </Choice>
          ))}
        </div>
        <p className="text-[11px] text-subtle">{t('settings.themeHint')}</p>
      </fieldset>
      <fieldset className="space-y-1.5">
        <legend className="mb-1 text-xs font-medium text-fg">{t('settings.theme')}</legend>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {THEME_MODES.map((value) => (
            <Choice
              key={value}
              name="hs-theme-mode"
              checked={mode === value}
              onSelect={() => onMode(value)}
            >
              <span>{t(`settings.theme.${value}`)}</span>
            </Choice>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
