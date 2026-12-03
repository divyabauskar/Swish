import './ui.css';

export function PageHeader({ title, subtitle, rightContent, className = '' }) {
  return (
    <header className={`sw-page-header ${className}`.trim()}>
      <div className="sw-page-header-copy">
        <h1 className="sw-page-title">{title}</h1>
        {subtitle && <p className="sw-page-subtitle">{subtitle}</p>}
      </div>
      {rightContent && <div className="sw-page-header-right">{rightContent}</div>}
    </header>
  );
}

export function Card({ children, className = '', ...props }) {
  return (
    <div className={`sw-card ${className}`.trim()} {...props}>
      {children}
    </div>
  );
}

export function PrimaryButton({ children, className = '', ...props }) {
  return (
    <button type="button" className={`sw-btn-primary ${className}`.trim()} {...props}>
      {children}
    </button>
  );
}

export function SecondaryButton({ children, className = '', ...props }) {
  return (
    <button type="button" className={`sw-btn-secondary ${className}`.trim()} {...props}>
      {children}
    </button>
  );
}

export function Badge({ children, variant = 'default', dot = false, className = '' }) {
  return (
    <span className={`sw-badge sw-badge--${variant} ${className}`.trim()}>
      {dot && <span className="sw-badge-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function UserAvatar({ src, name = 'Campus User', size = 'md', className = '', onClick }) {
  const initial = (name || 'U').trim().charAt(0).toUpperCase();
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className={`sw-avatar sw-avatar--${size} ${className}`.trim()}
        loading="lazy"
        decoding="async"
        onClick={onClick}
      />
    );
  }
  return (
    <span
      className={`sw-avatar sw-avatar--${size} ${className}`.trim()}
      aria-hidden={!onClick}
      onClick={onClick}
    >
      {initial}
    </span>
  );
}

export function FollowButton({
  status = 'none',
  loading = false,
  onClick,
  className = '',
}) {
  if (status === 'self') return null;

  let label = 'Follow';
  let variantClass = '';
  let title;

  if (status === 'following') {
    label = 'Following';
    variantClass = 'sw-follow-btn--active';
    title = 'Click to unfollow';
  } else if (status === 'requested') {
    label = 'Requested';
    variantClass = 'sw-follow-btn--active';
    title = 'Click to cancel follow request';
  } else if (status === 'follow_back') {
    label = 'Follow Back';
    variantClass = 'sw-follow-btn--accent';
  }

  return (
    <button
      type="button"
      className={`sw-follow-btn ${variantClass} ${className}`.trim()}
      disabled={loading}
      onClick={onClick}
      title={title}
    >
      {loading ? '…' : label}
    </button>
  );
}

export function ProgressBar({ value = 0, className = '' }) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className={`sw-progress-track ${className}`.trim()} role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
      <div className="sw-progress-fill" style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function ToggleSwitch({ checked, onChange, disabled = false, label, id }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      className={`sw-toggle ${checked ? 'sw-toggle--checked' : ''}`}
      onClick={() => onChange?.(!checked)}
    >
      <span className="sw-toggle-thumb" />
    </button>
  );
}

export function SettingsSection({ title, children, className = '' }) {
  return (
    <section className={`sw-settings-section ${className}`.trim()}>
      {title && <h2 className="sw-settings-section-title">{title}</h2>}
      {children}
    </section>
  );
}

export function EmptyState({ title, description, action, className = '' }) {
  return (
    <div className={`sw-state-box ${className}`.trim()}>
      {title && <h3 className="sw-state-title">{title}</h3>}
      {description && <p className="sw-state-desc">{description}</p>}
      {action && <div className="sw-state-action">{action}</div>}
    </div>
  );
}

export function LoadingState({ message = 'Loading…', className = '' }) {
  return (
    <div className={`sw-state-box ${className}`.trim()} role="status" aria-live="polite">
      <div className="sw-spinner" aria-hidden="true" />
      <p className="sw-state-desc">{message}</p>
    </div>
  );
}
