import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { DashboardData } from '../../shared/types';
import { apiAddCustomer, ApiError } from '../api';
import type { Copy, Lang } from '../copy';
import { CloseIcon, PlusIcon } from './Icons';

interface Props {
  open: boolean;
  lang: Lang;
  copy: Copy;
  today: string;
  onClose: () => void;
  onAdded: (dashboard: DashboardData, names: { name: string; nameHi: string }) => void;
}

function nextDay(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

const VALIDATION = {
  name: { hi: 'नाम ज़रूरी है (कम से कम 2 अक्षर)।', en: 'Name is required (at least 2 characters).' },
  rate: { hi: 'रेट 1 से 10,000 रुपये के बीच होना चाहिए।', en: 'Rate must be between ₹1 and ₹10,000.' },
  lunch: { hi: 'लंच टिफिन 0 से 20 के बीच होने चाहिए।', en: 'Lunch tiffin must be between 0 and 20.' },
  dinner: { hi: 'डिनर टिफिन 0 से 20 के बीच होने चाहिए।', en: 'Dinner tiffin must be between 0 and 20.' },
};

function parseIntStrict(value: string): number | null {
  const t = value.trim();
  if (!/^\d+$/.test(t)) return null;
  return Number(t);
}

export function AddCustomerModal({ open, lang, copy, today, onClose, onAdded }: Props) {
  const [name, setName] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [rate, setRate] = useState('80');
  const [lunch, setLunch] = useState('1');
  const [dinner, setDinner] = useState('1');
  const [startChoice, setStartChoice] = useState<'today' | 'tomorrow'>('today');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setNameHi('');
    setRate('80');
    setLunch('1');
    setDinner('1');
    setStartChoice('today');
    setError(null);
    setSaving(false);
    const timer = window.setTimeout(() => nameRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const trimmedName = name.trim();
    const trimmedHi = nameHi.trim();
    const primaryName = trimmedName || trimmedHi;
    const r = parseIntStrict(rate);
    const l = parseIntStrict(lunch);
    const d = parseIntStrict(dinner);
    if (primaryName.length < 2) {
      setError(VALIDATION.name[lang]);
      return;
    }
    if (primaryName.length > 40) {
      setError(lang === 'hi' ? 'नाम 40 अक्षरों से छोटा रखिए।' : 'Please keep the name under 40 characters.');
      return;
    }
    if (r === null || r < 1 || r > 10000) {
      setError(VALIDATION.rate[lang]);
      return;
    }
    if (l === null || l > 20) {
      setError(VALIDATION.lunch[lang]);
      return;
    }
    if (d === null || d > 20) {
      setError(VALIDATION.dinner[lang]);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const regularSince = startChoice === 'today' ? today : nextDay(today);
      const result = await apiAddCustomer({
        // If the Roman/primary field is blank, the Hindi name becomes the
        // primary name so it is shown and spoken in Hindi everywhere.
        name: primaryName,
        name_hi: trimmedHi,
        rate: r,
        regular_lunch_qty: l,
        regular_dinner_qty: d,
        regular_since: regularSince,
      });
      onAdded(result.dashboard, { name: primaryName, nameHi: trimmedHi });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'network' || err.code === 'http_500' || err.code === 'http_400') {
          setError(copy.addFailed);
        } else if (lang === 'hi') {
          // Server validation messages are written in Hindi.
          setError(err.code);
        } else {
          setError(copy.addFailed);
        }
      } else {
        setError(copy.addFailed);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-overlay"
      ref={overlayRef}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === overlayRef.current && !saving) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="add-customer-title">
        <div className="modal-head">
          <div>
            <p className="kicker">{copy.customersKicker}</p>
            <h2 id="add-customer-title" className="modal-title">
              {copy.modalTitle}
            </h2>
            <p className="modal-sub">{copy.modalSub}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={saving} aria-label={copy.cancel}>
            <CloseIcon size={20} />
          </button>
        </div>

        <form className="modal-form" onSubmit={submit} noValidate>
          <label className="field">
            <span className="field-label">{copy.fieldName}</span>
            <input
              ref={nameRef}
              className="field-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={copy.fieldNamePlaceholder}
              maxLength={40}
              autoComplete="off"
              disabled={saving}
              dir="auto"
            />
          </label>

          <label className="field">
            <span className="field-label">{copy.fieldNameHi}</span>
            <input
              className="field-input"
              value={nameHi}
              onChange={(e) => setNameHi(e.target.value)}
              placeholder="सुनीता आंटी"
              maxLength={40}
              autoComplete="off"
              disabled={saving}
              dir="auto"
            />
            <span className="field-hint">{copy.fieldNameHiHint}</span>
          </label>

          <div className="field-row">
            <label className="field">
              <span className="field-label">{copy.fieldRate}</span>
              <div className="input-affix">
                <span aria-hidden="true">₹</span>
                <input
                  className="field-input"
                  value={rate}
                  onChange={(e) => setRate(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
                  inputMode="numeric"
                  disabled={saving}
                />
              </div>
            </label>
            <label className="field">
              <span className="field-label">{copy.fieldLunch}</span>
              <input
                className="field-input"
                value={lunch}
                onChange={(e) => setLunch(e.target.value.replace(/[^\d]/g, '').slice(0, 2))}
                inputMode="numeric"
                disabled={saving}
              />
            </label>
            <label className="field">
              <span className="field-label">{copy.fieldDinner}</span>
              <input
                className="field-input"
                value={dinner}
                onChange={(e) => setDinner(e.target.value.replace(/[^\d]/g, '').slice(0, 2))}
                inputMode="numeric"
                disabled={saving}
              />
            </label>
          </div>

          <div className="field">
            <span className="field-label">{copy.fieldStart}</span>
            <div className="start-toggle" role="group" aria-label={copy.fieldStart}>
              <button
                type="button"
                className={startChoice === 'today' ? 'is-active' : ''}
                onClick={() => setStartChoice('today')}
                aria-pressed={startChoice === 'today'}
                disabled={saving}
              >
                {copy.startToday}
              </button>
              <button
                type="button"
                className={startChoice === 'tomorrow' ? 'is-active' : ''}
                onClick={() => setStartChoice('tomorrow')}
                aria-pressed={startChoice === 'tomorrow'}
                disabled={saving}
              >
                {copy.startTomorrow}
              </button>
            </div>
            <span className="field-hint">{copy.fieldStartHint}</span>
          </div>

          <p className="field-note">{copy.addCustomerHint}</p>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
              {copy.cancel}
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {!saving ? <PlusIcon size={18} /> : null}
              {saving ? copy.saving : copy.saveCustomer}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
