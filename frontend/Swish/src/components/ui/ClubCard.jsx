import { Badge, PrimaryButton, SecondaryButton } from './Primitives';
import './Cards.css';

export default function ClubCard({
  name,
  subtitle,
  description,
  unreadCount = 0,
  memberCount = 0,
  facultyCount = 0,
  onOpenChat,
}) {
  return (
    <article className="sw-club-card">
      <div>
        <div className="sw-club-head">
          <div>
            <h3 className="sw-club-name">{name}</h3>
            <p className="sw-club-meta-sub">{subtitle}</p>
          </div>
          {unreadCount > 0 && (
            <Badge variant="soft-red">{unreadCount} unread</Badge>
          )}
        </div>
        <p className="sw-club-desc" style={{ marginTop: 10 }}>
          {description}
        </p>
      </div>

      <div className="sw-club-footer">
        <span className="sw-club-counts">
          {memberCount} {memberCount === 1 ? 'member' : 'members'} · {facultyCount} faculty
        </span>
        {unreadCount > 0 ? (
          <PrimaryButton onClick={onOpenChat}>Open chat</PrimaryButton>
        ) : (
          <SecondaryButton onClick={onOpenChat}>Open chat</SecondaryButton>
        )}
      </div>
    </article>
  );
}
