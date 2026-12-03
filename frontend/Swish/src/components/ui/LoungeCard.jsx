import { Badge, PrimaryButton } from './Primitives';
import './Cards.css';

export default function LoungeCard({
  icon,
  title,
  subtitle,
  description,
  badgeText,
  badgeVariant = 'soft-red',
  metaText,
  buttonLabel,
  restricted = false,
  restrictedLabel = 'Restricted',
  onEnter,
}) {
  return (
    <article className={`sw-lounge-card ${restricted ? 'sw-lounge-card--restricted' : ''}`}>
      <div>
        <div className="sw-lounge-head">
          <div className="sw-lounge-title-wrap">
            <div className={`sw-lounge-icon ${restricted ? 'sw-lounge-icon--muted' : 'sw-lounge-icon--primary'}`}>
              {icon}
            </div>
            <div>
              <h3 className="sw-lounge-title">{title}</h3>
              <p className="sw-lounge-subtitle">{subtitle}</p>
            </div>
          </div>
          {badgeText && <Badge variant={badgeVariant}>{badgeText}</Badge>}
        </div>
        <p className="sw-lounge-desc" style={{ marginTop: 12 }}>
          {description}
        </p>
      </div>

      <div className="sw-lounge-footer">
        <span className="sw-lounge-count">{metaText}</span>
        {restricted ? (
          <span className="sw-lounge-count">{restrictedLabel}</span>
        ) : (
          <PrimaryButton onClick={onEnter}>{buttonLabel}</PrimaryButton>
        )}
      </div>
    </article>
  );
}
