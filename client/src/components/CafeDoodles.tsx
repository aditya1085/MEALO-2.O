// AI-assisted draft - reviewed by team
// Hand-drawn cobalt ink & cream café/canteen line-art illustrations inspired by editorial menu sketches.

export function CanteenPosterIllustration({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 320 210"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Steaming Chai Cup (left-center) */}
      <g stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {/* Steam curls */}
        <path d="M98 62 C93 50, 105 42, 99 30" />
        <path d="M116 58 C111 46, 123 36, 117 24" />
        <path d="M134 63 C129 52, 140 44, 135 34" />
        {/* Cup body */}
        <path d="M78 78 H154 L145 144 C143 156, 134 162, 116 162 C98 162, 89 156, 87 144 Z" />
        {/* Rim ellipse */}
        <ellipse cx="116" cy="78" rx="38" ry="8" />
        {/* Handle */}
        <path d="M153 92 C173 92, 175 124, 148 128" />
        {/* Saucer */}
        <path d="M62 164 C80 174, 152 174, 170 164" />
      </g>

      {/* Crispy Samosa & Plate (right) */}
      <g stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {/* Plate */}
        <ellipse cx="232" cy="154" rx="56" ry="15" />
        <path d="M188 158 C205 166, 259 166, 276 158" />
        {/* Samosa triangle */}
        <path d="M204 146 L232 94 L264 146 C244 152, 222 152, 204 146 Z" />
        <path d="M232 94 L240 148" opacity="0.65" />
        {/* Small chutney bowl */}
        <path d="M258 134 H284 C282 146, 276 150, 271 150 C266 150, 260 146, 258 134 Z" />
      </g>

      {/* Hand-drawn sparkle accents */}
      <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M46 94 V106 M40 100 H52" />
        <path d="M272 62 V74 M266 68 H278" />
        <circle cx="192" cy="72" r="3" fill="currentColor" />
      </g>
    </svg>
  );
}

export function DishSketchIllustration({
  label,
  compact = false,
}: {
  label: string;
  compact?: boolean;
}) {
  const lower = label.toLowerCase();
  const isDrink =
    lower.includes('coffee') ||
    lower.includes('chai') ||
    lower.includes('tea') ||
    lower.includes('pani') ||
    lower.includes('juice') ||
    lower.includes('कॉफी') ||
    lower.includes('चाय') ||
    lower.includes('पानी');
  const isSnack =
    lower.includes('pav') ||
    lower.includes('sandwich') ||
    lower.includes('roll') ||
    lower.includes('samosa') ||
    lower.includes('पाव') ||
    lower.includes('सैंडविच') ||
    lower.includes('रोल') ||
    lower.includes('समोसा');

  if (isDrink) {
    return (
      <svg
        viewBox="0 0 120 90"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={compact ? 'w-7 h-7' : 'w-16 h-12'}
        aria-hidden="true"
      >
        <g stroke="#17378C" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M52 14 L58 26" />
          <path d="M42 26 H78 L73 70 C72 74, 68 77, 60 77 C52 77, 48 74, 47 70 Z" />
          <path d="M39 26 H81" />
          <path d="M46 42 C53 46, 67 39, 74 43" opacity="0.7" />
          <rect x="52" y="50" width="8" height="8" rx="1.5" opacity="0.65" />
          <rect x="62" y="55" width="7" height="7" rx="1.5" opacity="0.65" />
        </g>
      </svg>
    );
  }

  if (isSnack) {
    return (
      <svg
        viewBox="0 0 120 90"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={compact ? 'w-7 h-7' : 'w-16 h-12'}
        aria-hidden="true"
      >
        <g stroke="#17378C" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M26 62 H94" />
          <path d="M34 58 C34 40, 48 30, 62 30 C76 30, 86 40, 86 58 Z" />
          <path d="M38 49 C48 53, 72 45, 82 50" opacity="0.75" />
          <path d="M46 39 C54 43, 66 37, 74 40" opacity="0.6" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 120 90"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={compact ? 'w-7 h-7' : 'w-16 h-12'}
      aria-hidden="true"
    >
      <g stroke="#17378C" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="60" cy="53" rx="34" ry="18" />
        <ellipse cx="60" cy="51" rx="24" ry="11" opacity="0.55" />
        <circle cx="52" cy="49" r="5" opacity="0.75" />
        <circle cx="66" cy="48" r="4" opacity="0.75" />
        <path d="M52 24 C49 18, 56 14, 53 9" />
        <path d="M64 23 C61 17, 68 13, 65 8" />
      </g>
    </svg>
  );
}
