/** The new tab background: first light over a river valley, drawn here so nothing is fetched. */
export const Scene = () => <svg className="scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0a2b3a" /><stop offset=".42" stopColor="#1b5a69" /><stop offset=".66" stopColor="#c98a5a" /><stop offset=".78" stopColor="#f0b873" /></linearGradient>
    <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#ffe0a6" stopOpacity=".85" /><stop offset="1" stopColor="#ffcf8a" stopOpacity="0" /></radialGradient>
    <linearGradient id="river" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3c083" /><stop offset="1" stopColor="#2b6470" /></linearGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#sky)" />
  <circle cx="1090" cy="600" r="330" fill="url(#glow)" /><circle cx="1090" cy="604" r="34" fill="#fff0cf" />
  <path d="M0 640L130 560 235 604 372 500 470 566 610 470 742 580 850 540 985 622 1130 560 1270 616 1400 520 1500 578 1600 530V900H0z" fill="#8d6f66" />
  <path d="M0 700L160 610 300 668 450 590 600 676 760 636 900 700 1040 668 1200 706 1350 610 1480 660 1600 622V900H0z" fill="#3c5e66" />
  <path d="M0 760C200 690 340 728 520 742S860 716 1000 748s360-46 600-24V900H0z" fill="#1c4652" />
  <path d="M1046 744c40 18-70 34-140 56s50 44-6 100h330c-30-60-190-70-160-100s70-38-24-56z" fill="url(#river)" opacity=".9" />
  <path d="M0 812C180 770 420 790 640 826S980 880 1010 900H0zM1600 790c-160 0-330 40-420 110h420z" fill="#0c2a34" />
</svg>
