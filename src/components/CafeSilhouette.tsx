/** The feet stay on the crate as the space below the navigation changes. */
export function CafeSilhouette() {
  return <svg aria-hidden="true" className="cafe-kitten" viewBox="0 0 148 112" preserveAspectRatio="xMinYMax meet" focusable="false">
    <defs>
      <linearGradient id="cafe-fur" x1="0" x2=".35" y2="1">
        <stop stopColor="var(--glaze)"/>
        <stop offset=".62" stopColor="var(--paw-light)"/>
        <stop offset="1" stopColor="var(--pad)"/>
      </linearGradient>
      <g id="cafe-print">
        <path d="M-6 4Q-6 2-2-1Q0-3 2-1Q6 2 6 4C6 8 2 6 0 6S-6 8-6 4"/>
        <ellipse cx="-6" cy="-2.5" rx="1.65" ry="2.4" transform="rotate(-27 -6 -2.5)"/>
        <ellipse cx="-2" cy="-5.6" rx="1.75" ry="2.6"/>
        <ellipse cx="2.3" cy="-5.4" rx="1.75" ry="2.6"/>
        <ellipse cx="6.2" cy="-2" rx="1.65" ry="2.4" transform="rotate(27 6.2 -2)"/>
      </g>
    </defs>
    <g fill="var(--stamp)" stroke="#fff6e5" strokeWidth=".8">
      <use className="cafe-print" href="#cafe-print" transform="translate(77 68) rotate(18)"/>
      <use className="cafe-print" href="#cafe-print" transform="translate(80 36) rotate(-12)"/>
      <use className="cafe-print" href="#cafe-print" transform="translate(101 13) rotate(27)"/>
    </g>
    <ellipse cx="42" cy="110" rx="26" ry="2" fill="#a2582a" opacity=".3"/>
    <g fill="url(#cafe-fur)" stroke="#fff2d7" strokeWidth="1.25" strokeLinejoin="round">
      <path className="cafe-tail" d="M35 101C7 108 24 84 14 78C6 73 4 83 10 83C15 84 1 113 35 110Z"/>
      <path d="M38 68C40 78 23 79 26 99Q27 111 38 111H57Q63 110 57 106C64 91 56 83 51 70Z"/>
      <path d="M28 102C25 88 44 86 45 101C45 105 42 106 42 106Q49 107 45 111H33" fill="var(--glaze)" stroke="none" opacity=".57"/>
      <g className="cafe-head">
        <path className="cafe-ear" d="M29 59Q25 42 29 41Q33 40 40 51" />
        <path d="M48 51Q57 39 59 41Q62 43 59 59"/>
        <path d="M30 54C33 48 54 46 59 54Q67 66 54 72Q42 78 31 71Q23 64 30 54" stroke="none"/>
        <path d="M28 61L22 60M28 64L22 65M61 61L67 59M61 64L67 65" stroke="var(--pad)" strokeWidth=".9"/>
      </g>
    </g>
  </svg>;
}
