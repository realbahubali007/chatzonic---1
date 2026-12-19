import { hashStr, initials } from '../core/utils.js';

export const GRADS = [
  ['#8b5cf6', '#ec4899'], ['#06b6d4', '#3b82f6'], ['#f43f5e', '#fb923c'], ['#f59e0b', '#ef4444'],
  ['#10b981', '#06b6d4'], ['#6366f1', '#8b5cf6'], ['#ec4899', '#f97316'], ['#14b8a6', '#84cc16'],
];
export const gradIndex = (u) => (Number.isInteger(u?.color) ? u.color : hashStr(u?.username || u?.name || '') % GRADS.length);
export const gradCss = (i) => `linear-gradient(135deg, ${GRADS[i][0]}, ${GRADS[i][1]})`;

export default function Avatar({ user, size = 44, online, className = '' }) {
  const label = user?.name || user?.username || '?';
  return (
    <div className={'avatar ' + className} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {user?.avatar ? (
        <img src={user.avatar} alt="" draggable="false" />
      ) : (
        <span className="avatar-fallback" style={{ background: gradCss(gradIndex(user)) }}>{initials(label)}</span>
      )}
      {online !== undefined && <i className={'presence' + (online ? ' on' : '')} />}
    </div>
  );
}
