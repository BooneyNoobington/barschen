import { type ReactNode, useId } from 'react';
import {
  type GameSettings,
  type PresetId,
  type TiebreakMode,
  DEFAULT_MULTIPLIERS,
  LIMITS,
  PRESETS,
  applyPreset,
  defaultSettings,
  faceValue,
  sanitizeSettings,
} from '../../../shared/rules.ts';
import { GAME_NAME_MAX } from '../../../shared/validate.ts';
import { useI18n } from '../lib/i18n.tsx';
import { MiniDie } from './Icons.tsx';

function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: ReactNode }>; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function NumberField({ value, min, max, onChange, label, width = 72 }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; width?: number }) {
  return (
    <input
      type="number"
      inputMode="numeric"
      className="input input-number"
      style={{ width }}
      min={min}
      max={max}
      value={value}
      aria-label={label}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, Math.round(v))));
      }}
    />
  );
}

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden="true" />
      <span className="toggle-label">{children}</span>
    </label>
  );
}

export function SettingsForm({
  settings,
  onChange,
  name,
  onName,
  minPlayers = 1,
}: {
  settings: GameSettings;
  onChange: (s: GameSettings) => void;
  name: string;
  onName: (n: string) => void;
  minPlayers?: number;
}) {
  const { t } = useI18n();
  const nameId = useId();
  const set = (patch: Partial<GameSettings>) => {
    const next = sanitizeSettings({ ...settings, ...patch }, settings);
    next.maxPlayers = Math.max(next.maxPlayers, minPlayers);
    onChange(next);
  };
  const s = settings;
  const high = s.variant === 'high';
  const presetActive = (id: PresetId) => Object.entries(PRESETS[id]).every(([k, v]) => (s as unknown as Record<string, unknown>)[k] === v) && s.multipliers.join() === DEFAULT_MULTIPLIERS.join();
  const roundsCustom = s.rounds !== 5 && s.rounds !== 10;
  const rollsCustom = s.rolls > 3;
  const houseRules = s.dice !== 3 || s.multipliers.join() !== DEFAULT_MULTIPLIERS.join();

  return (
    <div className="settings-form">
      <label className="field" htmlFor={nameId}>
        <span className="field-label">{t('settings.name')}</span>
        <input id={nameId} className="input" value={name} maxLength={GAME_NAME_MAX} onChange={(e) => onName(e.target.value)} />
      </label>

      <div className="field">
        <span className="field-label">{t('settings.presets')}</span>
        <div className="preset-row">
          {(Object.keys(PRESETS) as PresetId[]).map((id) => (
            <button key={id} type="button" className={`preset ${presetActive(id) ? 'active' : ''}`} onClick={() => onChange({ ...applyPreset(s, id), maxPlayers: Math.max(s.maxPlayers, minPlayers) })}>
              {t(`preset.${id}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="field-grid">
        <div className="field">
          <span className="field-label">{t('settings.rounds')}</span>
          <div className="row gap-s wrap">
            <Segmented
              label={t('settings.rounds')}
              value={roundsCustom ? -1 : s.rounds}
              options={[
                { value: 5, label: '5' },
                { value: 10, label: '10' },
                { value: -1, label: t('settings.custom') },
              ]}
              onChange={(v) => set({ rounds: v === -1 ? (roundsCustom ? s.rounds : 7) : v })}
            />
            {roundsCustom && <NumberField label={t('settings.rounds')} value={s.rounds} min={LIMITS.rounds[0]} max={LIMITS.rounds[1]} onChange={(rounds) => set({ rounds })} />}
          </div>
        </div>

        <div className="field">
          <span className="field-label">{t('settings.rolls')}</span>
          <div className="row gap-s wrap">
            <Segmented
              label={t('settings.rolls')}
              value={rollsCustom ? -1 : s.rolls}
              options={[
                { value: 1, label: '1' },
                { value: 2, label: '2' },
                { value: 3, label: '3' },
                { value: -1, label: t('settings.custom') },
              ]}
              onChange={(v) => set({ rolls: v === -1 ? 4 : v })}
            />
            {rollsCustom && <NumberField label={t('settings.rolls')} value={s.rolls} min={LIMITS.rolls[0]} max={LIMITS.rolls[1]} onChange={(rolls) => set({ rolls })} />}
          </div>
        </div>
      </div>

      <div className="field">
        <span className="field-label">{t('settings.variant')}</span>
        <Segmented
          label={t('settings.variant')}
          value={s.variant}
          options={[
            { value: 'high', label: `⬆ ${t('variant.high')}` },
            { value: 'low', label: `⬇ ${t('variant.low')}` },
          ]}
          onChange={(variant) => set({ variant, conversionRest: variant === 'high' ? 'reroll' : 'remove' })}
        />
      </div>

      <div className="field">
        <Toggle checked={s.conversion} onChange={(conversion) => set({ conversion })}>
          <span className="inline-dice">
            <MiniDie face={6} />
            <MiniDie face={6} /> → <MiniDie face={1} />
          </span>{' '}
          {t('settings.conversion')}
        </Toggle>
        {s.conversion && (
          <div className="sub-field">
            <span className="field-label small">{t('settings.conversionRest')}</span>
            <Segmented
              label={t('settings.conversionRest')}
              value={s.conversionRest}
              options={[
                { value: 'reroll', label: t('rest.reroll') },
                { value: 'remove', label: t('rest.remove') },
              ]}
              onChange={(conversionRest) => set({ conversionRest })}
            />
          </div>
        )}
      </div>

      <div className="field">
        <Toggle checked={high && s.oleBonus > 0} onChange={(on) => set({ oleBonus: on ? 100 : 0 })}>
          <strong>{t('settings.ole')}</strong> – {high ? t('settings.oleHint') : t('settings.oleLow')}
        </Toggle>
        {high && s.oleBonus > 0 && (
          <div className="sub-field row gap-s">
            <span>+</span>
            <NumberField label={t('settings.ole')} value={s.oleBonus} min={1} max={LIMITS.oleBonus[1]} onChange={(oleBonus) => set({ oleBonus })} width={96} />
          </div>
        )}
      </div>

      <div className="field">
        <span className="field-label">{t('settings.tiebreak')}</span>
        <div className="choice-cards">
          {(['rolloff', 'suddenDeath', 'shared'] as TiebreakMode[]).map((mode) => (
            <button key={mode} type="button" className={`choice-card ${s.tiebreak === mode ? 'active' : ''}`} onClick={() => set({ tiebreak: mode })}>
              <span className="choice-emoji" aria-hidden="true">
                {mode === 'rolloff' ? '🎲' : mode === 'suddenDeath' ? '⚡' : '🤝'}
              </span>
              {t(`tiebreak.${mode}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <Toggle checked={s.proStats} onChange={(proStats) => set({ proStats })}>
          <strong>{t('settings.pro')}</strong> – {t('settings.proHint')}
        </Toggle>
      </div>

      <details className="advanced" open={houseRules || undefined}>
        <summary>{t('settings.advanced')}</summary>
        <div className="field-grid">
          <div className="field">
            <span className="field-label">{t('settings.dice')}</span>
            <NumberField label={t('settings.dice')} value={s.dice} min={LIMITS.dice[0]} max={LIMITS.dice[1]} onChange={(dice) => set({ dice })} />
          </div>
          <div className="field">
            <span className="field-label">{t('settings.maxPlayers')}</span>
            <NumberField label={t('settings.maxPlayers')} value={s.maxPlayers} min={Math.max(minPlayers, 1)} max={LIMITS.maxPlayers[1]} onChange={(maxPlayers) => set({ maxPlayers })} />
          </div>
        </div>
        <div className="field">
          <span className="field-label">{t('settings.multipliers')}</span>
          <div className="multipliers">
            {s.multipliers.map((m, i) => (
              <label key={i} className="multiplier">
                <MiniDie face={i + 1} size={26} />
                <span className="times">×</span>
                <NumberField
                  label={`${t('settings.multipliers')} ${i + 1}`}
                  value={m}
                  min={LIMITS.multiplier[0]}
                  max={LIMITS.multiplier[1]}
                  width={70}
                  onChange={(v) => {
                    const multipliers = [...s.multipliers];
                    multipliers[i] = v;
                    set({ multipliers });
                  }}
                />
                <span className="equals">= {faceValue(s, i + 1)}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="field">
          <Toggle checked={s.shuffleSeats} onChange={(shuffleSeats) => set({ shuffleSeats })}>
            {t('settings.shuffle')}
          </Toggle>
        </div>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => onChange({ ...defaultSettings(), maxPlayers: Math.max(defaultSettings().maxPlayers, minPlayers) })}>
          {t('settings.reset')}
        </button>
      </details>
    </div>
  );
}
