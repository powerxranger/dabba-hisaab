import type { CustomerView, DashboardData } from '../../shared/types';
import type { Copy, Lang } from '../copy';
import { initials, inr } from '../format';
import { PlusIcon } from './Icons';

interface Props {
  data: DashboardData;
  lang: Lang;
  copy: Copy;
  onAdd: () => void;
}

function balanceView(c: CustomerView, copy: Copy) {
  if (c.balance > 0) {
    return (
      <span className="cust-balance is-due">
        <strong>{inr(c.balance)}</strong>
        <small>{copy.dueLabel}</small>
      </span>
    );
  }
  if (c.balance < 0) {
    return (
      <span className="cust-balance is-advance">
        <strong>{inr(-c.balance)}</strong>
        <small>{copy.advanceLabel}</small>
      </span>
    );
  }
  return (
    <span className="cust-balance is-clear">
      <strong>₹0</strong>
      <small>{copy.clearLabel}</small>
    </span>
  );
}

export function CustomersSection({ data, lang, copy, onAdd }: Props) {
  return (
    <section className="customers-section" aria-label={copy.customersKicker}>
      <header className="section-head customers-head">
        <div>
          <p className="kicker">{copy.customersKicker}</p>
          <h2 className="section-title">{copy.customersTitle}</h2>
          <p className="section-sub">
            {data.customers.length} {lang === 'hi' ? 'ग्राहक' : data.customers.length === 1 ? 'customer' : 'customers'} ·{' '}
            {lang === 'hi' ? 'कुल बकाया' : 'Total dues'} <strong>{inr(data.total_outstanding)}</strong>
            {data.total_advance > 0 ? (
              <>
                {' '}· {lang === 'hi' ? 'एडवांस' : 'Advance'} <strong>{inr(data.total_advance)}</strong>
              </>
            ) : null}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onAdd}>
          <PlusIcon size={18} />
          {copy.addCustomer}
        </button>
      </header>

      <div className="customer-grid">
        {data.customers.map((c, index) => {
          // The name written in the Hindi field (or any Devanagari name) is
          // always the primary display name, in both UI languages. In English
          // mode the Roman spelling stays visible underneath as an alias.
          const primaryName = c.name_hi || c.name;
          const aliasName = lang === 'en' && c.name && c.name !== primaryName ? c.name : '';
          const plan =
            c.regular_lunch_qty === 0 && c.regular_dinner_qty === 0
              ? copy.noRegular
              : `${copy.planLunch} ${c.regular_lunch_qty} · ${copy.planDinner} ${c.regular_dinner_qty}`;
          return (
            <article key={c.id} className={`customer-card${c.balance > 0 ? ' has-due' : c.balance < 0 ? ' has-advance' : ''}`}>
              <div className="cust-top">
                <span className={`cust-avatar avatar-${index % 6}`} aria-hidden="true">
                  {initials(primaryName)}
                </span>
                <div className="cust-info">
                  <h3 className="cust-name">{primaryName}</h3>
                  {aliasName ? <p className="cust-alias">{aliasName}</p> : null}
                  <p className="cust-plan">{plan}</p>
                </div>
              </div>
              <div className="cust-bottom">
                <span className="cust-rate">
                  <strong>₹{c.rate}</strong> <small>{copy.perTiffin}</small>
                </span>
                {balanceView(c, copy)}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
