import type { DashboardData, MealBoard } from '../../shared/types';
import type { Copy, Lang } from '../copy';
import { inr, ledgerAmountView, ledgerKindLabel } from '../format';
import { RefreshIcon } from './Icons';

interface Props {
  data: DashboardData | null;
  loading: boolean;
  loadError: boolean;
  lang: Lang;
  copy: Copy;
  onRetry: () => void;
}

function MealBlock({ board, lang, copy }: { board: MealBoard; lang: Lang; copy: Copy }) {
  const skippedQty = board.skipped.reduce((sum, x) => sum + x.qty, 0);
  const extras = board.extras;
  const skipped = board.skipped;
  const label = lang === 'hi' ? board.label_hi : board.label_en;
  const regularWord = lang === 'hi' ? 'रेगुलर' : 'Regular';
  const hasChanges = skipped.length > 0 || extras.length > 0;
  const noChanges = lang === 'hi' ? 'कोई बदलाव नहीं' : 'No changes';

  return (
    <article className={`meal-card meal-${board.meal}`}>
      <div className="meal-top">
        <span className="meal-label">{label}</span>
        <div className="meal-total">
          <strong>{board.total_tiffins}</strong>
          <span>{copy.tiffinUnit}</span>
        </div>
      </div>
      <div className="meal-meta">
        <span>
          <i className="meta-dot meta-regular" />
          {regularWord} {board.regular_tiffins}
        </span>
        <span>
          <i className="meta-dot meta-extra" />
          {copy.extraLabel} {board.extra_tiffins}
        </span>
        <span>
          <i className="meta-dot meta-off" />
          {copy.skippedLabel} {skippedQty}
        </span>
      </div>
      {hasChanges ? (
        <div className="meal-tags">
          {skipped.map((x) => (
            <span key={`s-${x.customer_id}`} className="tag tag-off">
              {lang === 'hi' ? x.name_hi : x.name}
              <i>−{x.qty}</i>
            </span>
          ))}
          {extras.map((x) => (
            <span key={`e-${x.customer_id}`} className="tag tag-extra">
              {lang === 'hi' ? x.name_hi : x.name}
              <i>+{x.qty}</i>
            </span>
          ))}
        </div>
      ) : (
        <p className="meal-empty">{noChanges}</p>
      )}
    </article>
  );
}

export function Dashboard({ data, loading, loadError, lang, copy, onRetry }: Props) {
  if (!data) {
    return (
      <section className="board-card board-placeholder">
        {loading && !loadError ? (
          <>
            <div className="skeleton skeleton-line w40" />
            <div className="skeleton skeleton-line w70" />
            <div className="skeleton skeleton-block" />
            <p className="placeholder-text">{copy.loading}</p>
          </>
        ) : (
          <>
            <p className="placeholder-text">{copy.loadFailed}</p>
            <button type="button" className="btn btn-primary" onClick={onRetry}>
              <RefreshIcon size={17} />
              {copy.refresh}
            </button>
          </>
        )}
      </section>
    );
  }

  const dateLabel = lang === 'hi' ? data.today_label_hi : data.today_label_en;

  return (
    <>
      <section className="board-card" aria-label={copy.boardKicker}>
        <header className="section-head">
          <div>
            <p className="kicker">{copy.boardKicker}</p>
            <h2 className="section-title">{copy.boardTitle}</h2>
            <p className="section-sub">{copy.boardSub}</p>
          </div>
          <span className="date-stamp">{dateLabel}</span>
        </header>

        <div className="stat-row">
          <div className="stat stat-primary">
            <span className="stat-label">{copy.statTiffins}</span>
            <span className="stat-value">
              {data.total_tiffins}
              <small>{copy.tiffinUnit}</small>
            </span>
          </div>
          <div className="stat">
            <span className="stat-label">{copy.statDue}</span>
            <span className="stat-money">{inr(data.total_outstanding)}</span>
          </div>
          <div className="stat">
            <span className="stat-label">{copy.statPaid}</span>
            <span className="stat-money stat-money-good">{inr(data.paid_today)}</span>
          </div>
        </div>

        <div className="meals-grid">
          {data.meals.map((board) => (
            <MealBlock key={board.meal} board={board} lang={lang} copy={copy} />
          ))}
        </div>
      </section>

      <section className="recent-card" aria-label={copy.recentKicker}>
        <header className="section-head section-head-compact">
          <div>
            <p className="kicker">{copy.recentKicker}</p>
            <h3 className="section-title section-title-sm">{copy.recentTitle}</h3>
          </div>
        </header>
        {data.recent.length === 0 ? (
          <p className="recent-empty">{copy.recentEmpty}</p>
        ) : (
          <ul className="recent-list">
            {data.recent.map((entry) => {
              const amt = ledgerAmountView(entry.kind, entry.amount);
              const day = lang === 'hi' ? entry.day_label_hi : entry.day_label_en;
              const desc = lang === 'hi' ? entry.description_hi : entry.description_en;
              const name = lang === 'hi' ? entry.customer_name_hi : entry.customer_name;
              const kindLabel = ledgerKindLabel(entry.kind, lang);
              return (
                <li key={entry.id} className={`recent-item entry-${entry.kind}`}>
                  <span className="entry-dot" aria-hidden="true" />
                  <div className="entry-main">
                    <p className="entry-desc">{desc}</p>
                    <p className="entry-meta">
                      <span>{kindLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{day}</span>
                      <span aria-hidden="true">·</span>
                      <span>{entry.time_label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="entry-ref">{entry.reference}</span>
                      {name ? <span className="sr-only">{name}</span> : null}
                    </p>
                  </div>
                  {amt ? (
                    <span className={`entry-amount amount-${amt.tone}`}>
                      {amt.tone === 'neutral' ? (
                        <>
                          {amt.text} <small>{copy.extraChargeTag}</small>
                        </>
                      ) : (
                        amt.text
                      )}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
