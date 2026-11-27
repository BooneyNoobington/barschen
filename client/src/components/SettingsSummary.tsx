import { type GameSettings, DEFAULT_MULTIPLIERS } from '../../../shared/rules.ts';
import { useI18n } from '../lib/i18n.tsx';

export function SettingsSummary({ settings: s, compact = false }: { settings: GameSettings; compact?: boolean }) {
  const { t } = useI18n();
  const chips: Array<{ key: string; text: string; tone?: string }> = [
    { key: 'rounds', text: t('chip.rounds', { n: s.rounds }) },
    { key: 'variant', text: s.variant === 'high' ? `⬆ ${t('chip.high')}` : `⬇ ${t('chip.low')}`, tone: s.variant },
    { key: 'rolls', text: t('chip.rolls', { n: s.rolls }) },
  ];
  if (s.dice !== 3) chips.push({ key: 'dice', text: t('chip.dice', { n: s.dice }) });
  if (!s.conversion) chips.push({ key: 'conv', text: t('chip.noConversion') });
  if (s.variant === 'high' && s.oleBonus > 0) chips.push({ key: 'ole', text: t('chip.ole', { n: s.oleBonus }), tone: 'gold' });
  if (!compact) chips.push({ key: 'tb', text: t(`tiebreak.${s.tiebreak}`) });
  if (s.multipliers.join() !== DEFAULT_MULTIPLIERS.join()) chips.push({ key: 'house', text: t('chip.house') });
  if (s.proStats) chips.push({ key: 'pro', text: `📊 ${t('chip.pro')}`, tone: 'pro' });
  return (
    <div className="chips">
      {chips.map((c) => (
        <span key={c.key} className={`chip${c.tone ? ` chip-${c.tone}` : ''}`}>
          {c.text}
        </span>
      ))}
    </div>
  );
}
