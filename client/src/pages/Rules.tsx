import type { Key } from '../lib/i18n.tsx';
import { useI18n } from '../lib/i18n.tsx';
import { MiniDie } from '../components/Icons.tsx';

const SECTIONS: Array<{ title: Key; text: Key; dice?: number[] }> = [
  { title: 'rules.turnTitle', text: 'rules.turn', dice: [3, 5, 2] },
  { title: 'rules.pointsTitle', text: 'rules.points', dice: [1, 6] },
  { title: 'rules.arrestTitle', text: 'rules.arrest' },
  { title: 'rules.stopTitle', text: 'rules.stop' },
  { title: 'rules.oleTitle', text: 'rules.ole', dice: [1, 1, 1] },
  { title: 'rules.sixesTitle', text: 'rules.sixes', dice: [6, 6] },
  { title: 'rules.lowTitle', text: 'rules.low' },
  { title: 'rules.winTitle', text: 'rules.win' },
  { title: 'rules.tieTitle', text: 'rules.tie' },
  { title: 'rules.proTitle', text: 'rules.pro' },
];

export function Rules() {
  const { t } = useI18n();
  return (
    <div className="rules">
      <h1 className="page-title">{t('rules.title')}</h1>
      <p className="rules-intro card">{t('rules.intro')}</p>
      <div className="rules-grid">
        {SECTIONS.map((s) => (
          <section key={s.title} className="card rule">
            <h3>
              {t(s.title)}
              {s.dice && (
                <span className="inline-dice">
                  {s.dice.map((f, i) => (
                    <MiniDie key={i} face={f} size={22} />
                  ))}
                </span>
              )}
            </h3>
            <p>{t(s.text)}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
