import type { CardItem, ResultCard } from '../../shared/types';
import type { Lang } from '../copy';
import { CheckIcon, CloseIcon, SparkIcon, TiffinMark } from './Icons';

interface Props {
  card: ResultCard;
  lang: Lang;
  referenceLabel: string;
}

function itemValue(item: CardItem, lang: Lang): string {
  if (lang === 'hi') return item.value_hi ?? item.value;
  return item.value_en ?? item.value;
}

function CardGlyph({ kind }: { kind: ResultCard['kind'] }) {
  if (kind === 'receipt') return <CheckIcon size={17} />;
  if (kind === 'error') return <CloseIcon size={17} />;
  if (kind === 'help') return <TiffinMark size={24} />;
  return <SparkIcon size={17} />;
}

export function ResultCardView({ card, lang, referenceLabel }: Props) {
  const title = lang === 'hi' ? card.title_hi : card.title_en;
  const subtitle = lang === 'hi' ? card.subtitle_hi : card.subtitle_en;
  return (
    <div className={`result-card kind-${card.kind}`}>
      <div className="result-head">
        <span className="result-glyph" aria-hidden="true">
          <CardGlyph kind={card.kind} />
        </span>
        <div className="result-heading">
          <p className="result-title">{title}</p>
          {subtitle ? <p className="result-subtitle">{subtitle}</p> : null}
        </div>
      </div>
      {card.items.length > 0 ? (
        <dl className="result-items">
          {card.items.map((item, i) => (
            <div key={`${item.label_en}-${i}`} className={`result-row${item.tone ? ` is-${item.tone}` : ''}`}>
              <dt>{lang === 'hi' ? item.label_hi : item.label_en}</dt>
              <dd>{itemValue(item, lang)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {card.reference ? (
        <div className="result-ref">
          <span>{referenceLabel}</span>
          <strong>{card.reference}</strong>
        </div>
      ) : null}
    </div>
  );
}
