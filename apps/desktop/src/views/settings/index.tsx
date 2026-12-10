import type { GeminiDockSettings } from '@hs/protocol';
import { Hourglass } from 'lucide-react';
import { isLocale, type Locale, type MessageKey, useT } from '../../i18n';
import { useQuotaOrbMode } from '../../indicators/useQuotaOrbMode';
import { persistSetting } from '../../lib/settings';
import { type QuotaOrbMode, useUiStore } from '../../store/ui';
import type { ThemeMode, ThemeName } from '../../theme/theme';
import { ContextResources } from '../runs/ContextResources';
import { CatalogSettings } from '../runs/NextControls';
import { ProviderConnections } from '../runs/ProviderConnections';
import { AttestationsSection } from './AttestationsSection';
import { BillingGuard } from './BillingSection';
import { GeminiDockFields } from './GeminiDockSection';
import { Choice, Section } from './parts';
import { ThemeCatalog } from './ThemeCatalog';
import { useSettingsFailure } from './useSettingsFailure';

const LOCALE_OPTIONS: ReadonlyArray<{ id: Locale; label: MessageKey }> = [
  { id: 'pt-BR', label: 'settings.locale.ptBR' },
  { id: 'en', label: 'settings.locale.en' },
  { id: 'es', label: 'settings.locale.es' },
];

const FUTURE_ITEMS: ReadonlyArray<{ label: MessageKey; version: '0.2' | '0.3' }> = [
  { label: 'settings.future.routingStudio', version: '0.3' },
  { label: 'settings.future.sessions', version: '0.2' },
];

/**
 * `settings` tab. Every control applies at once and persists through the core; a failed save
 * reverts the control and shows a translated inline message in its section.
 */
export function SettingsView() {
  const { t } = useT();
  const { failed, track } = useSettingsFailure();
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const locale = useUiStore((s) => s.locale);
  const geminiDock = useUiStore((s) => s.geminiDock);
  const [orbMode, setOrbMode] = useQuotaOrbMode();
  const layoutInTopBar = useUiStore((s) => s.layoutControlsInTopBar);
  const setLayoutInTopBar = useUiStore((s) => s.setLayoutControlsInTopBar);

  const changeTheme = (value: ThemeMode) => {
    const { theme, setTheme } = useUiStore.getState();
    setTheme(value);
    void track(
      'appearance',
      persistSetting('theme', value, () => setTheme(theme)),
    );
  };
  const changeThemeName = (value: ThemeName) => {
    const { themeName, setThemeName } = useUiStore.getState();
    setThemeName(value);
    void track(
      'appearance',
      persistSetting('theme_name', value, () => setThemeName(themeName)),
    );
  };
  const changeLocale = (value: Locale) => {
    const { locale: previous, setLocale } = useUiStore.getState();
    setLocale(value);
    void track(
      'language',
      persistSetting('locale', value, () => setLocale(previous)),
    );
  };
  const changeOrbMode = (value: QuotaOrbMode) => {
    void track('indicators', setOrbMode(value));
  };
  const changeGeminiDock = (value: GeminiDockSettings) => {
    const { geminiDock: previous, setGeminiDock } = useUiStore.getState();
    setGeminiDock(value);
    void track(
      'geminiDock',
      persistSetting('gemini_dock', value, () => setGeminiDock(previous)),
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-6">
      <h2 className="font-head text-base font-semibold text-fg">{t('settings.title')}</h2>

      <Section
        id="appearance"
        title={t('settings.section.appearance')}
        error={failed === 'appearance'}
      >
        <ThemeCatalog onThemeName={changeThemeName} onMode={changeTheme} />
      </Section>

      <Section id="language" title={t('settings.section.language')} error={failed === 'language'}>
        <fieldset>
          <legend className="sr-only">{t('settings.locale')}</legend>
          <div className="grid gap-1.5 sm:grid-cols-3">
            {LOCALE_OPTIONS.map((option) => (
              <Choice
                key={option.id}
                name="hs-locale"
                checked={locale === option.id}
                onSelect={() => {
                  if (isLocale(option.id)) {
                    changeLocale(option.id);
                  }
                }}
              >
                <span>{t(option.label)}</span>
              </Choice>
            ))}
          </div>
        </fieldset>
      </Section>

      <Section
        id="indicators"
        title={t('settings.section.indicators')}
        hint={t('settings.orbMode.hint')}
        error={failed === 'indicators'}
      >
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-fg">{t('settings.orbMode')}</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            <Choice
              name="hs-orb-mode"
              checked={orbMode === 'compact'}
              onSelect={() => changeOrbMode('compact')}
            >
              <span>{t('settings.orbMode.compact')}</span>
            </Choice>
            <Choice
              name="hs-orb-mode"
              checked={orbMode === 'percent'}
              onSelect={() => changeOrbMode('percent')}
            >
              <span>{t('settings.orbMode.percent')}</span>
            </Choice>
          </div>
        </fieldset>
      </Section>

      <Section
        id="layout"
        title={t('settings.section.layout')}
        hint={t('settings.layoutControls.hint')}
      >
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-fg">
            {t('settings.layoutControls')}
          </legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            <Choice
              name="hs-layout-controls"
              checked={!layoutInTopBar}
              onSelect={() => setLayoutInTopBar(false)}
            >
              <span>{t('settings.layoutControls.flyout')}</span>
            </Choice>
            <Choice
              name="hs-layout-controls"
              checked={layoutInTopBar}
              onSelect={() => setLayoutInTopBar(true)}
            >
              <span>{t('settings.layoutControls.topBar')}</span>
            </Choice>
          </div>
        </fieldset>
      </Section>

      <Section
        id="gemini-dock"
        title={t('settings.geminiDock.title')}
        hint={t('settings.geminiDock.subtitle')}
        error={failed === 'geminiDock'}
      >
        <p
          data-testid="gemini-dock-pending"
          className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-line bg-surface-2 px-3 py-2 text-[11px] text-muted"
        >
          <span className="rounded-full border border-line-strong px-2 py-0.5 font-medium text-fg">
            {t('workspace.unavailable', { version: '0.2' })}
          </span>
          {t('settings.geminiDock.pending')}
        </p>
        <GeminiDockFields value={geminiDock} onChange={changeGeminiDock} />
      </Section>

      <ProviderConnections />
      <CatalogSettings key={`catalog:${activeProjectId ?? 'global'}`} projectId={activeProjectId} />
      {activeProjectId && (
        <ContextResources key={activeProjectId} projectId={activeProjectId} inventory />
      )}

      <Section id="billing" title={t('settings.section.billing')}>
        <BillingGuard />
      </Section>

      <section aria-label={t('settings.section.attestations')}>
        <AttestationsSection />
      </section>

      <Section id="future" title={t('settings.section.future')} hint={t('settings.future.hint')}>
        <ul className="space-y-1.5">
          {FUTURE_ITEMS.map((item) => (
            <li
              key={item.label}
              aria-disabled="true"
              className="flex items-center justify-between gap-2 rounded-md border border-dashed border-line bg-surface-2 px-3 py-2 text-xs text-muted opacity-80"
            >
              <span>{t(item.label)}</span>
              <span className="inline-flex items-center gap-1 text-[11px] text-subtle">
                <Hourglass className="size-3" aria-hidden="true" />
                {t('workspace.unavailable', { version: item.version })}
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

export default SettingsView;
