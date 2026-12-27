import { useEffect, useRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ORDER_STATUS_LABELS, describeDueDate, formatWibDate } from '@toram/core';
import type { OrderStatus } from '@toram/core';
import { Icon } from './Icons.js';
import type { IconName } from './Icons.js';
import { useAppStore } from '../store/appStore.js';

/* ------------------------------------------------------------------ */
/* Tombol                                                              */
/* ------------------------------------------------------------------ */

type ButtonVariant = 'primary' | 'amber' | 'secondary' | 'soft' | 'ghost' | 'danger' | 'danger-soft';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  block?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  loading = false,
  block = false,
  children,
  className = '',
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  const iconSize = size === 'sm' ? 15 : size === 'lg' ? 20 : 17;
  const classes = [
    'btn',
    `btn-${variant}`,
    size !== 'md' ? `btn-${size}` : '',
    block ? 'btn-block' : '',
    !children && !icon ? 'btn-icon' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button type={type} className={classes} disabled={disabled || loading} {...rest}>
      {loading ? <span className="spinner" aria-hidden="true" /> : icon ? <Icon name={icon} size={iconSize} /> : null}
      {children}
      {iconRight ? <Icon name={iconRight} size={iconSize} /> : null}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Badge, progress, header                                             */
/* ------------------------------------------------------------------ */

type BadgeTone = 'teal' | 'amber' | 'red' | 'blue' | 'violet' | 'slate';

export function Badge({ tone = 'slate', children, title }: { tone?: BadgeTone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function ProgressBar({
  value,
  max,
  tone = 'teal',
  thin = false,
  label,
}: {
  value: number;
  max: number;
  tone?: 'teal' | 'amber' | 'blue' | 'red';
  thin?: boolean;
  label?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div
      className={`progress ${tone !== 'teal' ? tone : ''} ${thin ? 'thin' : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.max(0, Math.min(value, max))}
      aria-label={label ?? 'Progres'}
    >
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  back,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string };
}) {
  return (
    <div className="stack-sm">
      {back ? (
        <Link to={back.to} className="link-btn" style={{ alignSelf: 'flex-start' }}>
          <Icon name="chevronLeft" size={16} /> {back.label}
        </Link>
      ) : null}
      <div className="page-header">
        <div>
          <h1>{title}</h1>
          {subtitle ? <div className="subtitle">{subtitle}</div> : null}
        </div>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </div>
    </div>
  );
}

export function FormError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <div className="form-error" role="alert">
      <Icon name="alert" size={17} style={{ flex: 'none', marginTop: 1 }} />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: IconName;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={24} />
      </div>
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {action}
    </div>
  );
}

export function StatusBadge({ status }: { status: OrderStatus }) {
  const tone: Record<OrderStatus, BadgeTone> = {
    antre: 'slate',
    farming: 'blue',
    siap_kirim: 'amber',
    sebagian_terkirim: 'violet',
    selesai: 'teal',
    batal: 'red',
  };
  return <Badge tone={tone[status]}>{ORDER_STATUS_LABELS[status]}</Badge>;
}

export function DueBadge({ dueDate, now }: { dueDate: string; now: number }) {
  const info = describeDueDate(dueDate, now);
  const tone: BadgeTone = info.tone === 'overdue' ? 'red' : info.tone === 'today' ? 'amber' : info.tone === 'soon' ? 'blue' : 'slate';
  return (
    <Badge tone={tone} title={`Tenggat ${formatWibDate(dueDate)}`}>
      <Icon name="calendar" size={12} /> {formatWibDate(dueDate)} · {info.label}
    </Badge>
  );
}

/* ------------------------------------------------------------------ */
/* Field                                                               */
/* ------------------------------------------------------------------ */

export function Field({
  label,
  htmlFor,
  hint,
  error,
  optional,
  children,
  className = '',
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`field ${className}`}>
      <label htmlFor={htmlFor}>
        {label} {optional ? <span className="optional">(opsional)</span> : null}
      </label>
      {children}
      {error ? <div className="field-error">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = 'md',
  testId,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector =
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = Array.from(ref.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []).filter(
        (element) => {
          const style = window.getComputedStyle(element);
          return !element.closest('[hidden]') && style.display !== 'none' && style.visibility !== 'hidden';
        },
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) {
        event.preventDefault();
        ref.current?.focus();
        return;
      }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => {
      const firstFocusable = ref.current?.querySelector<HTMLElement>(focusableSelector);
      (firstFocusable ?? ref.current)?.focus();
    }, 0);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`modal modal-${size}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        tabIndex={-1}
        ref={ref}
        data-testid={testId}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <div className="modal-sub">{subtitle}</div> : null}
          </div>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Tutup">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Ya, lanjutkan',
  cancelLabel = 'Batal',
  tone = 'primary',
  loading = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={loading ? () => undefined : onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="small" style={{ color: 'var(--ink-2)' }}>
        {message}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

function ToastItem({ id, message, tone }: { id: string; message: string; tone: 'success' | 'error' | 'info' | 'warning' }) {
  const dismiss = useAppStore((state) => state.dismissToast);
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(id), tone === 'error' || tone === 'warning' ? 7500 : 4500);
    return () => window.clearTimeout(timer);
  }, [dismiss, id, tone]);
  const iconName: IconName = tone === 'success' ? 'check' : tone === 'error' ? 'alert' : tone === 'warning' ? 'alert' : 'info';
  return (
    <div className={`toast ${tone}`} role="status" data-testid="toast">
      <Icon name={iconName} size={17} style={{ flex: 'none', marginTop: 1 }} />
      <div className="toast-msg">{message}</div>
      <button type="button" className="toast-close" onClick={() => dismiss(id)} aria-label="Tutup notifikasi">
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}

export function ToastViewport() {
  const toasts = useAppStore((state) => state.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-viewport" aria-live="polite">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} id={toast.id} message={toast.message} tone={toast.tone} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Error domain                                                        */
/* ------------------------------------------------------------------ */

export function domainErrorText(errors: ReadonlyArray<{ message: string }> | undefined): string {
  if (!errors || errors.length === 0) return 'Terjadi kesalahan.';
  return errors.map((e) => e.message).join(' ');
}
