import type { CSSProperties } from 'react';

type Kind = 'sunset' | 'wave' | 'leaf' | 'hills';

/** Small drawn "photos", used on the phone, in the air and on the PC. Drawn on a 100 x 100 square. */
function Photo({ kind }: { kind: Kind }) {
  switch (kind) {
    case 'sunset':
      return (
        <>
          <rect width="100" height="100" fill="#ff8a65" />
          <circle cx="50" cy="60" r="22" fill="#ffd34d" />
          <rect y="62" width="100" height="38" fill="#16306b" />
          <path d="M34 72h32M40 82h20" stroke="#ffd34d" strokeWidth="4" strokeLinecap="round" />
        </>
      );
    case 'wave':
      return (
        <>
          <rect width="100" height="100" fill="#c9ecff" />
          <path d="M0 64c18-30 44-34 58-12 8 13 24 12 42 2v46H0z" fill="#1fb5b0" />
          <path d="M0 82c22-14 38-12 54-2s30 8 46-2v22H0z" fill="#0c7f8c" />
        </>
      );
    case 'leaf':
      return (
        <>
          <rect width="100" height="100" fill="#ffe08a" />
          <path d="M18 86C14 42 44 16 86 14c2 44-24 72-68 72z" fill="#1d8a5b" />
          <path d="M18 86 70 32M36 67V44M50 53V32M36 67h24" stroke="#ffe08a" strokeWidth="4" strokeLinecap="round" fill="none" />
        </>
      );
    case 'hills':
      return (
        <>
          <rect width="100" height="100" fill="#dcd6ff" />
          <circle cx="74" cy="26" r="10" fill="#fff" />
          <path d="M0 74 34 34l24 28 14-14 28 30v22H0z" fill="#5b4bc4" />
          <path d="M0 90c30-16 66-14 100-2v12H0z" fill="#2f2578" />
        </>
      );
  }
}

const roll: Kind[] = ['hills', 'sunset', 'leaf', 'wave', 'leaf', 'hills', 'sunset', 'wave'];

function Phone() {
  return (
    <svg className="phone" viewBox="0 0 220 380">
      <path d="M0 380V36A36 36 0 0 1 36 0h148a36 36 0 0 1 36 36v344z" fill="#0b1a3f" />
      <path d="M10 380V38a28 28 0 0 1 28-28h144a28 28 0 0 1 28 28v342z" fill="#fff" />
      <rect x="78" y="20" width="64" height="18" rx="9" fill="#0b1a3f" />
      <text x="26" y="74" fontSize="20" fontWeight="700" fill="#0b1a3f">Photos</text>
      <text x="194" y="74" fontSize="15" fontWeight="600" fill="#0b5fe8" textAnchor="end">3 picked</text>
      {roll.map((kind, i) => {
        const x = 20 + (i % 2) * 92;
        const y = 90 + Math.floor(i / 2) * 92;
        const picked = i === 1 || i === 2 || i === 3;
        return (
          <g key={i} transform={`translate(${x} ${y})`}>
            <svg width="88" height="88" viewBox="0 0 100 100"><Photo kind={kind} /></svg>
            {picked && (
              <g transform="translate(70 70)">
                <circle r="12" fill="#0b5fe8" stroke="#fff" strokeWidth="2.5" />
                <path d="m-5 0 4 4 6-7" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

const saved: { kind: Kind; name: string }[] = [
  { kind: 'wave', name: 'IMG_2041' },
  { kind: 'leaf', name: 'IMG_2042' },
  { kind: 'sunset', name: 'IMG_2043' },
];

function Computer() {
  return (
    <svg className="computer" viewBox="0 0 560 340">
      <path d="M0 340V22A22 22 0 0 1 22 0h516a22 22 0 0 1 22 22v318z" fill="#0b1a3f" />
      <rect x="14" y="14" width="532" height="326" rx="8" fill="#8fc1ff" />
      <rect x="44" y="46" width="472" height="250" rx="10" fill="#fff" />
      <path d="M62 66h14l5 6h19v20H62z" fill="#ffc93c" />
      <text x="112" y="87" fontSize="19" fontWeight="600" fill="#0b1a3f">Downloads › Lele</text>
      <path d="m484 72 12 12m0-12-12 12" stroke="#0b1a3f" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M44 108h472" stroke="#dbe7f8" strokeWidth="2" />
      {saved.map(({ kind, name }, i) => (
        <g key={name} transform={`translate(${66 + i * 146} 130)`}>
          <svg width="126" height="112" viewBox="0 6 100 88" preserveAspectRatio="xMidYMid slice"><Photo kind={kind} /></svg>
          <text x="63" y="138" fontSize="17" fill="#3c4a6b" textAnchor="middle">{name}</text>
        </g>
      ))}
    </svg>
  );
}

const flying: { kind: Kind; cls: string }[] = [
  { kind: 'sunset', cls: 'one' },
  { kind: 'leaf', cls: 'two' },
  { kind: 'wave', cls: 'three' },
];

/** The hero picture: photos leaving the phone and flying over to the PC. Plays once on load. */
export function FlightScene() {
  return (
    <div className="scene" role="img" aria-label="Three photos flying from an iPhone to a folder on a Windows PC">
      <svg className="trail" viewBox="0 0 1100 420" preserveAspectRatio="none">
        <path d="M130 150C260-10 520-10 700 110" fill="none" stroke="#fff" strokeWidth="3" strokeDasharray="1 13" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <Phone />
      <Computer />
      {flying.map(({ kind, cls }, i) => (
        <svg key={cls} className={`tile ${cls}`} viewBox="0 0 120 120" style={{ '--i': i } as CSSProperties}>
          <rect width="120" height="120" rx="6" fill="#fff" />
          <svg x="8" y="8" width="104" height="104" viewBox="0 0 100 100"><Photo kind={kind} /></svg>
        </svg>
      ))}
    </div>
  );
}
