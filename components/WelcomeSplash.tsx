"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import UniBusLogo from "./UniBusLogo";

const ENTRY_SESSION_KEY = "unibus-entry-opened";
const ENTRY_STATE_EVENT = "unibus-entry-state";

function subscribeEntryState(onStoreChange: () => void) {
  window.addEventListener(
    ENTRY_STATE_EVENT,
    onStoreChange,
  );

  window.addEventListener(
    "storage",
    onStoreChange,
  );

  return () => {
    window.removeEventListener(
      ENTRY_STATE_EVENT,
      onStoreChange,
    );

    window.removeEventListener(
      "storage",
      onStoreChange,
    );
  };
}

function getEntrySnapshot() {
  try {
    return (
      window.sessionStorage.getItem(
        ENTRY_SESSION_KEY,
      ) !== "true"
    );
  } catch {
    return true;
  }
}

function getServerEntrySnapshot() {
  return true;
}

export default function WelcomeSplash() {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [dismissed, setDismissed] =
    useState(false);

  const sessionVisible = useSyncExternalStore(
    subscribeEntryState,
    getEntrySnapshot,
    getServerEntrySnapshot,
  );

  const visible =
    !dismissed && sessionVisible;

  useEffect(() => {
    if (!visible || !overlayRef.current) return;
    const overlay = overlayRef.current;
    const siblings = [...(overlay.parentElement?.children ?? [])].filter((element): element is HTMLElement => element instanceof HTMLElement && element !== overlay);
    const previous = siblings.map(element => element.inert);
    const overflow = document.body.style.overflow;
    siblings.forEach(element => { element.inert = true; });
    document.body.style.overflow = 'hidden';
    overlay.querySelector('button')?.focus();
    return () => {
      siblings.forEach((element, index) => { element.inert = previous[index]; });
      document.body.style.overflow = overflow;
      document.querySelector<HTMLElement>('nav[aria-label="Main navigation"] button')?.focus();
    };
  }, [visible]);

  function enterApp() {
    try {
      window.sessionStorage.setItem(
        ENTRY_SESSION_KEY,
        "true",
      );

      window.dispatchEvent(
        new Event(ENTRY_STATE_EVENT),
      );
    } catch {
      // Local state still closes the entry screen
      // if browser storage is unavailable.
    }

    setDismissed(true);
  }

  if (!visible) {
    return null;
  }

  return (
    <div ref={overlayRef} style={styles.overlay} role="dialog" aria-modal="true" aria-label="Welcome to UniBus"
      onKeyDown={event => { if (event.key === 'Tab') { event.preventDefault(); overlayRef.current?.querySelector('button')?.focus(); } }}>
      <style>{`
        @keyframes unibusEntryRise {
          from {
            opacity: 0;
            transform: translateY(14px);
          }

          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @keyframes unibusLogoFloat {
          0%,
          100% {
            transform: translateY(0);
          }

          50% {
            transform: translateY(-3px);
          }
        }

        @keyframes unibusRouteMove {
          from {
            stroke-dashoffset: 0;
          }

          to {
            stroke-dashoffset: -180;
          }
        }

        @keyframes unibusGlowPulse {
          0%,
          100% {
            opacity: .55;
          }

          50% {
            opacity: 1;
          }
        }

        @keyframes unibusTraveller {
          0% {
            transform: translate3d(-8px, 2px, 0);
          }

          50% {
            transform: translate3d(8px, -4px, 0);
          }

          100% {
            transform: translate3d(-8px, 2px, 0);
          }
        }

        .unibus-entry-rise {
          animation:
            unibusEntryRise 520ms ease both;
        }

        .unibus-entry-logo {
          animation:
            unibusLogoFloat 4.8s ease-in-out infinite;
        }

        .unibus-route-motion {
          stroke-dasharray: 18 13;
          animation:
            unibusRouteMove 4s linear infinite;
        }

        .unibus-route-glow {
          animation:
            unibusGlowPulse 3s ease-in-out infinite;
        }

        .unibus-route-traveller {
          animation:
            unibusTraveller 3.2s ease-in-out infinite;
        }

        .unibus-entry-button {
          transition:
            transform 160ms ease,
            filter 160ms ease,
            box-shadow 160ms ease;
        }

        .unibus-entry-button:hover {
          transform: translateY(-1px);
          filter: brightness(1.04);
          box-shadow:
            0 20px 46px rgba(255,194,71,.23);
        }

        .unibus-entry-button:active {
          transform: translateY(1px);
        }

        @media (max-width: 390px) {
          .unibus-entry-title-line {
            font-size:
              clamp(28px, 8.4vw, 35px);
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .unibus-entry-rise,
          .unibus-entry-logo,
          .unibus-route-motion,
          .unibus-route-glow,
          .unibus-route-traveller {
            animation: none !important;
          }

          .unibus-entry-button {
            transition: none !important;
          }
        }
      `}</style>

      <div style={styles.glowTop} />
      <div style={styles.glowBottom} />

      <main style={styles.shell}>
        <section
          className="unibus-entry-rise"
          style={styles.hero}
        >
          {/* UniBus brand */}
          <div style={styles.brand}>
            UNIBUS
          </div>

          {/* Smaller logo */}
          <div
            className="unibus-entry-logo"
            style={styles.logoArea}
          >
            <UniBusLogo
              width="100%"
              style={{
                maxWidth: 245,
                marginTop: 0,
                marginRight: "auto",
                marginBottom: 0,
                marginLeft: "auto",
              }}
            />
          </div>

          {/* Main message */}
          <div style={styles.copy}>
            <p style={styles.location}>
              Buses across Surrey
            </p>

            <h1 style={styles.title}>
              <span
                className="unibus-entry-title-line"
                style={styles.titleLine}
              >
                Know where to go.
              </span>

              <span
                className="unibus-entry-title-line"
                style={styles.titleLine}
              >
                Know when to leave.
              </span>
            </h1>

            <p style={styles.subtitle}>
              Live buses, journeys and fares in one place.
            </p>
          </div>

          {/* Premium animated journey line */}
          <div
            style={styles.journeyArea}
            aria-hidden="true"
          >
            <div style={styles.lineGlow} />

            <svg
              viewBox="0 0 420 120"
              style={styles.journeySvg}
            >
              <defs>
                <linearGradient
                  id="premiumJourneyGradient"
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="0%"
                >
                  <stop
                    offset="0%"
                    stopColor="#FFC247"
                  />

                  <stop
                    offset="38%"
                    stopColor="#FFD36B"
                  />

                  <stop
                    offset="68%"
                    stopColor="#B8D77E"
                  />

                  <stop
                    offset="100%"
                    stopColor="#22C97A"
                  />
                </linearGradient>

                <filter
                  id="journeySoftGlow"
                  x="-30%"
                  y="-100%"
                  width="160%"
                  height="300%"
                >
                  <feGaussianBlur
                    stdDeviation="3"
                  />
                </filter>
              </defs>

              {/* Soft line underneath */}
              <path
                className="unibus-route-glow"
                d="
                  M25 82
                  C79 29,
                  132 103,
                  193 60
                  S299 28,
                  394 73
                "
                fill="none"
                stroke="url(#premiumJourneyGradient)"
                strokeWidth="8"
                strokeLinecap="round"
                opacity=".13"
                filter="url(#journeySoftGlow)"
              />

              {/* Dim rail */}
              <path
                d="
                  M25 82
                  C79 29,
                  132 103,
                  193 60
                  S299 28,
                  394 73
                "
                fill="none"
                stroke="rgba(224,235,228,.12)"
                strokeWidth="8"
                strokeLinecap="round"
              />

              {/* Moving premium route */}
              <path
                className="unibus-route-motion"
                d="
                  M25 82
                  C79 29,
                  132 103,
                  193 60
                  S299 28,
                  394 73
                "
                fill="none"
                stroke="url(#premiumJourneyGradient)"
                strokeWidth="5"
                strokeLinecap="round"
              />

              {/* Start point */}
              <circle
                cx="25"
                cy="82"
                r="7"
                fill="#FFC247"
              />

              <circle
                cx="25"
                cy="82"
                r="12"
                fill="none"
                stroke="rgba(255,194,71,.15)"
                strokeWidth="2"
              />

              {/* Mid journey point */}
              <circle
                cx="193"
                cy="60"
                r="6"
                fill="#FFD36B"
              />

              {/* Destination */}
              <circle
                cx="394"
                cy="73"
                r="8"
                fill="#22C97A"
              />

              <circle
                cx="394"
                cy="73"
                r="13"
                fill="none"
                stroke="rgba(34,201,122,.16)"
                strokeWidth="2"
              />
            </svg>

            {/* Small moving journey marker */}
            <div
              className="unibus-route-traveller"
              style={styles.traveller}
            >
              UNI
            </div>
          </div>

          {/* Feature chips */}
          <div style={styles.featureRow}>
            <div style={styles.featureItem}>
              <span style={styles.featureDotLive} />
              <span>Live buses</span>
            </div>

            <div style={styles.featureItem}>
              <span style={styles.featureDotGold} />
              <span>Plan trips</span>
            </div>

            <div style={styles.featureItem}>
              <span style={styles.featureDotGold} />
              <span>Check fares</span>
            </div>
          </div>

          {/* Enter button */}
          <button
            suppressHydrationWarning
            type="button"
            onClick={enterApp}
            className="unibus-entry-button"
            style={styles.enterButton}
          >
            <span>
              Enter UniBus
            </span>

            <span
              aria-hidden="true"
              style={styles.enterArrow}
            >
              →
            </span>
          </button>

          <p style={styles.privacy}>
            Location helps find nearby stops.
          </p>
        </section>
      </main>
    </div>
  );
}

const styles: Record<
  string,
  CSSProperties
> = {
  overlay: {
    position: "fixed",
    inset: 0,

    zIndex: 10000,

    overflowY: "auto",

    background:
      "radial-gradient(circle at 82% 7%, rgba(255,194,71,.105), transparent 31rem), radial-gradient(circle at 9% 91%, rgba(34,201,122,.055), transparent 31rem), linear-gradient(180deg, #09110E 0%, #07100C 100%)",

    color: "#F8FAF8",

    fontFamily:
      'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },

  glowTop: {
    position: "fixed",

    width: 320,
    height: 320,

    right: -130,
    top: -120,

    borderRadius: 999,

    background:
      "rgba(255,194,71,.045)",

    filter: "blur(50px)",

    pointerEvents: "none",
  },

  glowBottom: {
    position: "fixed",

    width: 340,
    height: 340,

    left: -150,
    bottom: -140,

    borderRadius: 999,

    background:
      "rgba(34,201,122,.035)",

    filter: "blur(56px)",

    pointerEvents: "none",
  },

  shell: {
    position: "relative",

    width: "100%",
    minHeight: "100dvh",

    display: "flex",
    flexDirection: "column",

    alignItems: "center",
    justifyContent: "center",

    paddingTop: 26,
    paddingRight: 20,
    paddingBottom: 28,
    paddingLeft: 20,

    boxSizing: "border-box",
  },

  hero: {
    width: "100%",
    maxWidth: 520,

    display: "grid",
    justifyItems: "center",

    textAlign: "center",
  },

  brand: {
    color: "#FFC247",

    fontSize: 13,
    fontWeight: 900,

    letterSpacing: ".23em",

    marginBottom: 12,
  },

  logoArea: {
    width: "min(245px, 60vw)",

    display: "flex",
    justifyContent: "center",
    alignItems: "center",

    marginTop: 0,
    marginRight: "auto",
    marginBottom: 13,
    marginLeft: "auto",
  },

  copy: {
    width: "100%",
  },

  location: {
    marginTop: 0,
    marginRight: 0,
    marginBottom: 0,
    marginLeft: 0,

    color: "#C1CCC6",

    fontSize: 15,
    fontWeight: 700,
  },

  title: {
    width: "100%",

    marginTop: 10,
    marginRight: 0,
    marginBottom: 0,
    marginLeft: 0,

    color: "#F8FAF8",

    fontSize:
      "clamp(30px, 8vw, 43px)",

    lineHeight: 1.08,

    letterSpacing: "-.045em",

    fontWeight: 950,
  },

  titleLine: {
    display: "block",

    width: "100%",

    whiteSpace: "nowrap",
  },

  subtitle: {
    marginTop: 16,
    marginRight: "auto",
    marginBottom: 0,
    marginLeft: "auto",

    maxWidth: 400,

    color: "#99AAA0",

    fontSize: 16,

    lineHeight: 1.42,
  },

  journeyArea: {
    position: "relative",

    width: "100%",
    maxWidth: 420,

    height: 116,

    marginTop: 16,
  },

  journeySvg: {
    width: "100%",
    height: "100%",

    display: "block",

    overflow: "visible",
  },

  lineGlow: {
    position: "absolute",

    left: "15%",
    right: "15%",

    top: "48%",

    height: 34,

    borderRadius: 999,

    background:
      "linear-gradient(90deg, rgba(255,194,71,.05), rgba(255,211,107,.05), rgba(34,201,122,.04))",

    filter: "blur(22px)",

    pointerEvents: "none",
  },

  traveller: {
    position: "absolute",

    left: "44%",
    top: "32%",

    transform: "translateX(-50%)",

    minWidth: 48,

    minHeight: 30,

    display: "grid",

    placeItems: "center",

    paddingTop: 0,
    paddingRight: 10,
    paddingBottom: 0,
    paddingLeft: 10,

    borderRadius: 999,

    background:
      "linear-gradient(135deg, #FFC247, #FFD36B)",

    color: "#08100D",

    border:
      "3px solid #08100D",

    boxShadow:
      "0 9px 22px rgba(0,0,0,.32), 0 0 18px rgba(255,194,71,.12)",

    fontSize: 9,

    fontWeight: 950,

    letterSpacing: ".09em",
  },

  featureRow: {
    width: "100%",

    display: "flex",

    justifyContent: "center",
    flexWrap: "wrap",

    gap: 9,

    marginTop: 13,
  },

  featureItem: {
    display: "inline-flex",

    alignItems: "center",

    gap: 7,

    border:
      "1px solid rgba(220,235,226,.14)",

    background:
      "rgba(17,26,22,.68)",

    borderRadius: 999,

    paddingTop: 9,
    paddingRight: 12,
    paddingBottom: 9,
    paddingLeft: 12,

    color: "#C6D2CB",

    boxShadow:
      "inset 0 1px 0 rgba(255,255,255,.025)",

    fontSize: 13,

    fontWeight: 750,
  },

  featureDotLive: {
    width: 7,
    height: 7,

    borderRadius: 99,

    background: "#22C97A",

    boxShadow:
      "0 0 0 4px rgba(34,201,122,.12)",
  },

  featureDotGold: {
    width: 7,
    height: 7,

    borderRadius: 99,

    background: "#FFC247",

    boxShadow:
      "0 0 0 3px rgba(255,194,71,.06)",
  },

  enterButton: {
    width: "100%",

    minHeight: 60,

    marginTop: 27,

    border: 0,

    borderRadius: 19,

    display: "flex",

    alignItems: "center",
    justifyContent: "center",

    gap: 13,

    background:
      "linear-gradient(135deg, #FFC247 0%, #FFD36B 100%)",

    color: "#08100D",

    boxShadow:
      "0 17px 38px rgba(255,194,71,.17)",

    fontSize: 17,

    fontWeight: 950,

    cursor: "pointer",
  },

  enterArrow: {
    fontSize: 22,

    lineHeight: 1,
  },

  privacy: {
    marginTop: 13,
    marginRight: 0,
    marginBottom: 0,
    marginLeft: 0,

    color: "#7F9087",

    fontSize: 12,
  },
};
