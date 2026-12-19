// Inline SVG illustrations for the home page (no image files: crisp at any size, tiny, work offline, CSP-safe).
import { useId } from 'react';

const Defs = ({ id }) => (
  <defs>
    <linearGradient id={id + 'g'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--accent)" /><stop offset=".55" stopColor="var(--accent-mid)" /><stop offset="1" stopColor="var(--accent2)" /></linearGradient>
    <linearGradient id={id + 'c'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22d3ee" /><stop offset="1" stopColor="#3b82f6" /></linearGradient>
    <linearGradient id={id + 'w'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fbbf24" /><stop offset="1" stopColor="#f43f5e" /></linearGradient>
    <linearGradient id={id + 'm'} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#34d399" /><stop offset="1" stopColor="#06b6d4" /></linearGradient>
    <radialGradient id={id + 'r'}><stop offset="0" stopColor="var(--accent)" stopOpacity=".55" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></radialGradient>
    <filter id={id + 's'} x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="14" floodColor="#000" floodOpacity=".35" /></filter>
  </defs>
);

const Face = ({ x, y, r, fill, label, id }) => (
  <g>
    <circle cx={x} cy={y} r={r + 4} fill="var(--bg)" opacity=".85" />
    <circle cx={x} cy={y} r={r} fill={`url(#${id}${fill})`} />
    <text x={x} y={y + r * 0.3} textAnchor="middle" fontSize={r * 0.9} fontWeight="700" fill="#fff" fontFamily="inherit">{label}</text>
  </g>
);

/* Big hero scene: a phone with a live-looking chat, orbiting friends, the "no server" cloud. */
export function HeroArt() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="art art-hero" viewBox="0 0 560 460" role="img" aria-label="A phone showing an encrypted chat between friends, connected directly with no server in between">
      <Defs id={id} />
      <circle cx="280" cy="230" r="210" fill={`url(#${id}r)`} />
      <g className="orbit o1"><ellipse cx="280" cy="230" rx="235" ry="150" fill="none" stroke={`url(#${id}c)`} strokeWidth="1.5" strokeDasharray="3 9" opacity=".7" /></g>
      <g className="orbit o2"><ellipse cx="280" cy="230" rx="170" ry="205" fill="none" stroke={`url(#${id}g)`} strokeWidth="1.5" strokeDasharray="2 8" opacity=".6" /></g>

      <g filter={`url(#${id}s)`}>
        <rect x="190" y="40" width="180" height="370" rx="32" fill="var(--surface-solid, #14141f)" stroke={`url(#${id}g)`} strokeWidth="3" />
        <rect x="204" y="56" width="152" height="338" rx="22" fill="var(--bg)" opacity=".55" />
        <rect x="250" y="48" width="60" height="7" rx="3.5" fill="var(--border-strong, #3a3a52)" />
        <rect x="204" y="72" width="152" height="42" rx="0" fill={`url(#${id}g)`} opacity=".16" />
        <circle cx="226" cy="93" r="13" fill={`url(#${id}m)`} />
        <rect x="246" y="83" width="62" height="7" rx="3.5" fill="var(--text)" opacity=".85" /><rect x="246" y="96" width="38" height="6" rx="3" fill="#34d399" />
      </g>
      <g className="bub b1"><rect x="214" y="132" width="104" height="30" rx="14" fill="var(--bubble-in, #232336)" /><rect x="226" y="144" width="70" height="6" rx="3" fill="var(--text)" opacity=".5" /></g>
      <g className="bub b2"><rect x="244" y="174" width="102" height="30" rx="14" fill={`url(#${id}g)`} /><rect x="256" y="186" width="66" height="6" rx="3" fill="#fff" opacity=".85" /></g>
      <g className="bub b3"><rect x="214" y="216" width="84" height="64" rx="14" fill={`url(#${id}c)`} /><circle cx="236" cy="236" r="7" fill="#fff" opacity=".8" /><path d="M214 270 l22 -20 l16 14 l14 -10 l32 22 v8 h-84z" fill="#fff" opacity=".35" /></g>
      <g className="bub b4"><rect x="236" y="292" width="110" height="30" rx="14" fill={`url(#${id}g)`} /><rect x="248" y="304" width="76" height="6" rx="3" fill="#fff" opacity=".85" /></g>
      <rect x="214" y="350" width="132" height="30" rx="15" fill="var(--surface-2, #1c1c2c)" stroke="var(--border)" /><circle cx="330" cy="365" r="9" fill={`url(#${id}g)`} />

      {/* friends orbiting the phone */}
      <g className="float f1"><Face x={72} y={120} r={30} fill="w" label="A" id={id} /></g>
      <g className="float f2"><Face x={492} y={96} r={26} fill="c" label="K" id={id} /></g>
      <g className="float f3"><Face x={470} y={330} r={32} fill="m" label="M" id={id} /></g>
      <g className="float f4"><Face x={86} y={348} r={24} fill="g" label="J" id={id} /></g>

      {/* direct links friend ⇄ phone (no server box in the middle) */}
      <g stroke={`url(#${id}c)`} strokeWidth="2" strokeLinecap="round" strokeDasharray="2 8" fill="none" className="links">
        <path d="M104 128 C 140 130, 160 150, 190 170" /><path d="M468 108 C 430 120, 400 150, 370 170" />
        <path d="M444 318 C 410 312, 390 300, 370 290" /><path d="M108 336 C 140 330, 170 320, 190 300" />
      </g>
      <g transform="translate(262 -2)"><g className="badge-lock"><rect width="36" height="36" rx="12" fill={`url(#${id}g)`} /><path d="M12 17v-3a6 6 0 0 1 12 0v3m-14 0h16v10H10z" transform="translate(0 1)" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" /></g></g>
    </svg>
  );
}

/* Feature 1 — encryption */
export function ArtPrivate() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="art" viewBox="0 0 220 160" role="img" aria-label="A shield with a lock">
      <Defs id={id} />
      <circle cx="110" cy="84" r="68" fill={`url(#${id}r)`} />
      <path d="M110 22 L162 42 V88 C162 118 140 136 110 146 C80 136 58 118 58 88 V42 Z" fill={`url(#${id}g)`} filter={`url(#${id}s)`} />
      <path d="M110 34 L150 49 V88 C150 111 134 126 110 135 C86 126 70 111 70 88 V49 Z" fill="#fff" opacity=".12" />
      <rect x="88" y="74" width="44" height="34" rx="9" fill="#fff" /><path d="M96 74 v-9 a14 14 0 0 1 28 0 v9" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" /><circle cx="110" cy="88" r="5" fill="var(--accent)" /><rect x="108" y="90" width="4" height="10" rx="2" fill="var(--accent)" />
      {[[34, 52], [184, 40], [26, 112], [192, 108]].map(([x, y], i) => <g key={i} className={'float f' + (i + 1)}><rect x={x - 9} y={y - 6} width="18" height="12" rx="3" fill={`url(#${id}${'cwmg'[i]})`} opacity=".9" /><text x={x} y={y + 3} textAnchor="middle" fontSize="8" fill="#fff" fontWeight="700">01</text></g>)}
    </svg>
  );
}

/* Feature 2 — direct, nothing in the middle */
export function ArtDirect() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="art" viewBox="0 0 220 160" role="img" aria-label="Two devices connected directly, with a crossed-out server cloud above">
      <Defs id={id} />
      <g opacity=".55"><path d="M78 38 a18 18 0 0 1 34 -6 a16 16 0 0 1 30 8 a13 13 0 0 1 -4 26 h-52 a15 15 0 0 1 -8 -28z" fill="var(--surface-3, #2a2a3c)" /><path d="M72 72 L148 22" stroke="#f43f5e" strokeWidth="5" strokeLinecap="round" /></g>
      <g filter={`url(#${id}s)`}>
        <rect x="14" y="78" width="54" height="76" rx="12" fill="var(--surface-solid, #14141f)" stroke={`url(#${id}g)`} strokeWidth="2.5" /><rect x="22" y="90" width="38" height="10" rx="5" fill={`url(#${id}c)`} /><rect x="22" y="106" width="28" height="10" rx="5" fill={`url(#${id}g)`} />
        <rect x="150" y="84" width="58" height="70" rx="10" fill="var(--surface-solid, #14141f)" stroke={`url(#${id}g)`} strokeWidth="2.5" /><rect x="158" y="96" width="42" height="10" rx="5" fill={`url(#${id}g)`} /><rect x="158" y="112" width="30" height="10" rx="5" fill={`url(#${id}m)`} />
      </g>
      <path d="M72 118 H146" stroke={`url(#${id}c)`} strokeWidth="3" strokeLinecap="round" strokeDasharray="1 9" className="links" />
      {[0, 1, 2].map((i) => <rect key={i} className={'packet p' + i} x="76" y="112" width="12" height="12" rx="4" fill={`url(#${id}${'gwc'[i]})`} />)}
    </svg>
  );
}

/* Feature 3 — people online / random room */
export function ArtCrowd() {
  const id = useId().replace(/:/g, '');
  const faces = [['A', 'w', 110, 28], ['B', 'c', 172, 62], ['C', 'm', 172, 112], ['D', 'g', 110, 138], ['E', 'w', 48, 112], ['F', 'c', 48, 62]];
  return (
    <svg className="art" viewBox="0 0 220 166" role="img" aria-label="A ring of friends who are online">
      <Defs id={id} />
      <circle cx="110" cy="83" r="64" fill={`url(#${id}r)`} />
      <circle cx="110" cy="83" r="55" fill="none" stroke={`url(#${id}g)`} strokeWidth="1.5" strokeDasharray="2 7" className="orbit o1" />
      {faces.map(([l, f, x, y], i) => <g key={l} className={'float f' + ((i % 4) + 1)}><Face x={x} y={y} r={17} fill={f} label={l} id={id} /><circle cx={x + 13} cy={y + 13} r="5" fill="#22c55e" stroke="var(--bg)" strokeWidth="2" /></g>)}
      <g filter={`url(#${id}s)`}><rect x="78" y="66" width="64" height="34" rx="17" fill={`url(#${id}g)`} /><text x="110" y="88" textAnchor="middle" fontSize="15" fontWeight="800" fill="#fff">10 max</text></g>
    </svg>
  );
}
