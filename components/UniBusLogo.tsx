import type { CSSProperties } from "react";

type UniBusLogoProps = {
  width?: number | string;
  style?: CSSProperties;
};

export default function UniBusLogo({
  width = 320,
  style,
}: UniBusLogoProps) {
  return (
    <svg
      viewBox="0 0 600 250"
      width={width}
      role="img"
      aria-label="UniBus"
      style={{
        display: "block",
        overflow: "visible",
        ...style,
      }}
    >
      <defs>
        <linearGradient
          id="unibusGold"
          x1="0%"
          y1="0%"
          x2="100%"
          y2="100%"
        >
          <stop offset="0%" stopColor="#FFD978" />
          <stop offset="22%" stopColor="#FFC247" />
          <stop offset="52%" stopColor="#D9952D" />
          <stop offset="76%" stopColor="#F2B43F" />
          <stop offset="100%" stopColor="#C98224" />
        </linearGradient>

        <linearGradient
          id="unibusSilver"
          x1="0%"
          y1="0%"
          x2="0%"
          y2="100%"
        >
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="58%" stopColor="#F5F6F3" />
          <stop offset="100%" stopColor="#D2D6D3" />
        </linearGradient>

        <linearGradient
          id="unibusGlass"
          x1="0%"
          y1="0%"
          x2="100%"
          y2="100%"
        >
          <stop offset="0%" stopColor="#132019" />
          <stop offset="100%" stopColor="#09110E" />
        </linearGradient>

        <filter
          id="unibusShadow"
          x="-30%"
          y="-40%"
          width="160%"
          height="190%"
        >
          <feDropShadow
            dx="0"
            dy="10"
            stdDeviation="10"
            floodColor="#000000"
            floodOpacity="0.38"
          />
        </filter>

        {/* Prevents the lettering ever escaping the window */}
        <clipPath id="unibusWindowClip">
          <rect
            x="98"
            y="58"
            width="402"
            height="94"
            rx="10"
          />
        </clipPath>
      </defs>

      <g filter="url(#unibusShadow)">
        {/* Bus body */}
        <path
          d="
            M82 39
            H489
            Q521 39 521 71
            V82

            H541
            Q557 82 557 98
            V125

            Q557 135 549 135
            Q541 135 541 125

            V103
            H521

            V178
            Q521 202 497 202

            H458
            Q450 229 424 229
            Q398 229 390 202

            H216
            Q208 229 182 229
            Q156 229 148 202

            H104
            Q76 202 76 174

            V67
            Q76 39 104 39

            Z
          "
          fill="url(#unibusGlass)"
          stroke="url(#unibusGold)"
          strokeWidth="12"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Windshield / main window */}
        <rect
          x="98"
          y="58"
          width="402"
          height="94"
          rx="10"
          fill="#0B1511"
          stroke="rgba(255,194,71,0.27)"
          strokeWidth="2"
        />

       {/* UNI */}
<g clipPath="url(#unibusWindowClip)" fill="url(#unibusSilver)">
  {/* U */}
  <path
    d="
      M138 78
      H156
      V108
      Q156 132 176 132
      Q196 132 196 108
      V78
      H214
      V110
      Q214 144 176 144
      Q138 144 138 110
      Z
    "
  />

  {/* N */}
  <path
    d="
      M246 144
      V78
      H264
      L316 124
      V78
      H334
      V144
      H316
      L264 98
      V144
      Z
    "
  />

  {/* I */}
  <rect
  x="389"
  y="78"
  width="18"
  height="66"
  rx="2"
/>
</g>

        {/* Lower bus line */}
        <path
          d="M83 164 H514"
          fill="none"
          stroke="url(#unibusGold)"
          strokeWidth="8"
          strokeLinecap="round"
        />

        {/* Wheels */}
        <circle
          cx="182"
          cy="199"
          r="29"
          fill="#08100D"
          stroke="url(#unibusGold)"
          strokeWidth="11"
        />

        <circle
          cx="424"
          cy="199"
          r="29"
          fill="#08100D"
          stroke="url(#unibusGold)"
          strokeWidth="11"
        />

        <circle
          cx="182"
          cy="199"
          r="19"
          fill="#0C1511"
          stroke="rgba(255,255,255,0.07)"
          strokeWidth="2"
        />

        <circle
          cx="424"
          cy="199"
          r="19"
          fill="#0C1511"
          stroke="rgba(255,255,255,0.07)"
          strokeWidth="2"
        />

        {/* Restrained metallic highlight */}
        <path
          d="M106 46 H481"
          fill="none"
          stroke="rgba(255,224,139,0.25)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}