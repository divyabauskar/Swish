export function formatRelativeTime(value, compact = false) {
  if (!value) return '';
  const ts = new Date(value).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return compact ? 'now' : 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return compact ? `${mins}m` : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return compact ? `${hours}h` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return compact ? `${days}d` : `${days}d ago`;
  return new Date(ts).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function formatCategoryLabel(category) {
  switch ((category || '').toLowerCase()) {
    case 'general':
      return 'General';
    case 'achievement':
      return 'Achievement';
    case 'event':
      return 'Event Poll';
    default:
      return category ? category.charAt(0).toUpperCase() + category.slice(1) : '';
  }
}
