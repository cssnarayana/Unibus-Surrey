'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import JourneyTicketsPlanner from '@/components/JourneyTicketsPlanner';
import type { SharedPlanContext } from '@/components/JourneyTicketsPlanner';
import NearbyTrustedDepartures from '@/components/NearbyDepartures';
import SurreyStopPicker from '@/components/SurreyStopPicker';
import type { SelectedLiveVehicle } from '@/components/BusMap';
import { fetchWithDeadline, isAbortError } from '@/lib/clientFetch';
import type { PassengerLocation } from '@/lib/geo/passengerLocation';
import { distanceMeters } from '@/lib/geo/geometry';
import { usePassengerLocation } from '@/hooks/usePassengerLocation';
import { estimateWalkingJourney } from '@/lib/unibus/mobilityPolicy';


const BusMap = dynamic(() => import('@/components/BusMap'), {
  ssr: false,
});

const WEATHER_REFRESH_MS = 10 * 60 * 1000;
const CHAT_TIMEOUT_MS = 10_000;
const WEATHER_TIMEOUT_MS = 6_000;
const STOP_HYDRATE_TIMEOUT_MS = 4_000;

interface WeatherData {
  temp: number;
  feelsLike: number;
  description: string;
  condition: string;
  locationLabel?: string | null;
}

type ActivePage = 'home' | 'plan' | 'chat' | 'profile';
type PlanMode = 'journey' | 'fare';

type UserType =
  | 'Student'
  | 'Staff'
  | 'Visitor'
  | 'Commuter'
  | 'Regular passenger'
  | 'Local resident';

interface UserProfile {
  name: string;
  userType: UserType;
  favouriteStop: string;
  favouriteStopName: string;
  defaultDestination: string;
  defaultDestinationName: string;
  accessibility: 'none' | 'stepFree' | 'lessWalking';
  notifications: boolean;
}

const DEFAULT_USER_PROFILE: UserProfile = {
  name: '',
  userType: 'Regular passenger',
  favouriteStop: '',
  favouriteStopName: '',
  defaultDestination: '',
  defaultDestinationName: '',
  accessibility: 'none',
  notifications: false,
};

export default function Home() {
  const [activePage, setActivePageState] = useState<ActivePage>('home');
  const [planMounted, setPlanMounted] = useState(false);
  const setActivePage = useCallback((page: ActivePage) => {
    if (page === 'plan') setPlanMounted(true);
    setActivePageState(page);
  }, []);
  const [planMode, setPlanMode] = useState<PlanMode>('journey');
  const [sharedPlanContext, setSharedPlanContext] = useState<SharedPlanContext | null>(null);
  const [planRevision, setPlanRevision] = useState(0);
  const [externalPlanRevision, setExternalPlanRevision] = useState(0);
  const contextKeyRef = useRef('');
  const [inspectedVehicle, setInspectedVehicle] =
    useState<SelectedLiveVehicle | null>(null);

  const { state: locationState, retry: retryLocation } = usePassengerLocation();
  const [serviceFilter, setServiceFilter] = useState({ operatorRef: '', lineRef: '' });
  const passengerLocation = locationState.location;
  const [nearest, setNearest] = useState<{ distanceM: number; atco: string; name: string; location: PassengerLocation } | null>(null);
  // Reuse only a recent lookup within the map's existing 60 m / 20 s window.
  // Stationary fixes must not repeatedly tear down an unchanged departure request.
  const currentNearest = locationState.catchEligible && passengerLocation && nearest
    && Math.abs(Date.parse(passengerLocation.recordedAt) - Date.parse(nearest.location.recordedAt)) < 20_000
    && distanceMeters({ lat: passengerLocation.lat, lon: passengerLocation.lng }, { lat: nearest.location.lat, lon: nearest.location.lng }) < 60
    ? nearest : null;
  const nearestStopDistance = currentNearest?.distanceM ?? null;
  const nearestStopAtco = currentNearest?.atco ?? null;
  const nearestStopName = currentNearest?.name ?? null;
  const userLat = passengerLocation?.lat ?? null;
  const userLng = passengerLocation?.lng ?? null;


  const [weather, setWeather] = useState<WeatherData | null>(null);

  const walkingMins = nearestStopDistance === null
    ? null
    : estimateWalkingJourney(nearestStopDistance).minutes;

  const onPlannerContextChange = useCallback((context: SharedPlanContext) => {
    const key = planContextKey(context);
    if (contextKeyRef.current === key) return;
    contextKeyRef.current = key;
    setSharedPlanContext(context);
    setPlanRevision((revision) => revision + 1);
  }, []);

  const onChatPlanContextChange = useCallback((context: SharedPlanContext) => {
    contextKeyRef.current = planContextKey(context);
    setSharedPlanContext(context);
    setExternalPlanRevision(revision => revision + 1);
  }, []);

  const onNearestStop = useCallback(
    (
      distanceM: number,
      atco: string,
      name: string,
      location: PassengerLocation,
    ) => {
      setNearest({ distanceM: Math.round(distanceM), atco, name, location });
    },
    [],
  );


  useEffect(() => {
    let cancelled = false;

    async function fetchWeather() {
      if (userLat === null || userLng === null) {
        if (!cancelled) setWeather(null);
        return;
      }
      try {
        const params = new URLSearchParams({ lat: String(userLat), lng: String(userLng) });
        const response = await fetchWithDeadline(`/api/weather?${params.toString()}`, { cache: 'no-store' }, WEATHER_TIMEOUT_MS);

        if (!response.ok) {
          if (!cancelled) setWeather(null);
          return;
        }

        const data = (await response.json()) as WeatherData;

        if (!cancelled) {
          setWeather(data);
        }
      } catch {
        if (!cancelled) {
          setWeather(null);
        }
      }
    }

    void fetchWeather();

    const interval = window.setInterval(
      fetchWeather,
      WEATHER_REFRESH_MS,
    );

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [userLat, userLng]);



  return (
    <>
      <main style={styles.app}>
        <section style={styles.phone}>
        <header
          style={{
            ...styles.header,
            ...(activePage === 'home' ? {} : styles.headerCompact),
          }}
        >
          <div>
            <div style={styles.kicker}>UniBus</div>

            {activePage === 'home' ? (
              <>
                <h1 style={styles.title}>Buses across Surrey</h1>
                <p style={styles.subtitle}>Know where to go. Know when to leave.</p>
              </>
            ) : (
              <p style={styles.compactBrandLine}>Know where to go. Know when to leave.</p>
            )}
          </div>

          <WeatherPill weather={weather} />
        </header>

        <div hidden={activePage !== 'home'}>
          <div style={styles.content}>
            <button
              type="button"
              onClick={() => setActivePage('plan')}
              style={styles.quickSearch}
            >
              <span style={styles.quickSearchIcon}>⌕</span>
              <span style={styles.quickSearchBody}>
                <strong style={styles.quickSearchTitle}>Where are you going?</strong>
                <span style={styles.quickSearchText}>Search Surrey stops and routes</span>
              </span>
              <span style={styles.quickSearchArrow}>›</span>
            </button>

            <div style={styles.homeQuickActions}>
              <button type="button" style={styles.homeQuickButton} onClick={() => scrollToElement('next-bus')}>Next bus</button>
              <button type="button" style={styles.homeQuickButton} onClick={() => { setPlanMode('journey'); setActivePage('plan'); }}>Plan trip</button>
              <button type="button" style={styles.homeQuickButton} onClick={() => { setPlanMode('fare'); setActivePage('plan'); }}>Check fare</button>
              <button type="button" style={styles.homeQuickButton} onClick={() => scrollToElement('nearby-buses')}>Nearby buses</button>
            </div>

            <section id="nearby-buses" style={styles.homeMapCard}>
              <div style={styles.homeMapHeading}>
                <div>
                  <div style={styles.sectionKicker}>Vehicle map</div>
                  <h2 style={styles.homeMapTitle}>Nearby buses</h2>
                </div>
                <span style={styles.homeMapHint}>Tap a bus</span>
              </div>
              <BusMap
                homeMode
                selectedVehicleKey={
                  inspectedVehicle?.vehicleKey ?? null
                }
                onNearestStop={onNearestStop}
                locationState={locationState}
                onRetryLocation={retryLocation}
                onVehicleSelect={setInspectedVehicle}
                onServiceFilterChange={setServiceFilter}
              />
            </section>

            {inspectedVehicle && (
              <TrackingCard vehicle={inspectedVehicle} />
            )}

            <div id="next-bus">
              <NearbyTrustedDepartures locationState={locationState} operatorRef={serviceFilter.operatorRef} lineRef={serviceFilter.lineRef} vehicle={inspectedVehicle} currentStopAtco={nearestStopAtco} />
              <details style={{ fontSize: 11, color: '#A7B1AA', padding: 8 }}><summary>Location and boarding</summary>
                Nearby timetables are for browsing, with no default stop assumed for boarding. Choose the correct stop and direction before travelling.
              </details>
            </div>
          </div>
        </div>

        <div hidden={activePage !== 'plan'}>
        {(planMounted || sharedPlanContext) && <div style={styles.content}>
            <section style={styles.sectionIntro}>
              <div style={styles.sectionKicker}>Plan</div>
              <h2 style={styles.sectionTitle}>Plan your trip</h2>
              <p style={styles.sectionText}>Routes and fares across Surrey</p>
            </section>

            <JourneyTicketsPlanner
              nearestStopAtco={nearestStopAtco ?? undefined}
              nearestStopName={nearestStopName ?? undefined}
              initialFocus={planMode}
              sharedContext={sharedPlanContext}
              contextRevision={externalPlanRevision}
              active={activePage === 'plan'}
              onContextChange={onPlannerContextChange}
            />
          </div>}
        </div>

        <div hidden={activePage !== 'chat'}>
          <ChatPage
            selectedVehicle={inspectedVehicle}
            passengerLocation={passengerLocation}
            nearestStopName={nearestStopName ?? undefined}
            nearestStopAtco={nearestStopAtco ?? undefined}
            walkingMins={walkingMins}
            sharedPlanContext={sharedPlanContext}
            planRevision={planRevision}
            onPlanContextChange={onChatPlanContextChange}
          />
        </div>

        {activePage === 'profile' && (
          <ProfilePage
            nearestStopName={nearestStopName}
            nearestStopDistance={nearestStopDistance}
            walkingMins={walkingMins}
          />
        )}

        <BottomNav
          activePage={activePage}
          setActivePage={setActivePage}
        />
        </section>
      </main>
    </>
  );
}

function TrackingCard({
  vehicle,
}: {
  vehicle: SelectedLiveVehicle;
}) {
  return (
    <Card title="Selected bus">
      <div style={styles.trackingCard}>
        <strong style={styles.trackingTitle}>
          {vehicle.operatorName} {vehicle.lineRef}
          {vehicle.destinationName
            ? ` → ${vehicle.destinationName}`
            : ''}
        </strong>

        <span style={styles.trackingMeta}>
          {vehicle.vehicleRef}
        </span>

        <span style={{ ...styles.trackingLive, color: freshnessTone(vehicle.freshness) }}>
          {freshnessLabel(vehicle.freshness)}
        </span>
      </div>
    </Card>
  );
}

function WeatherPill({
  weather,
}: {
  weather: WeatherData | null;
}) {
  return (
    <div style={styles.weatherPill}>
      <div style={{ fontSize: 20 }}>🌦️</div>

      <div>
        <div style={styles.weatherValue}>
          {weather ? `${weather.temp}°C` : '—'}
        </div>

        <div style={styles.weatherDescription}>
          {weather?.locationLabel ? `${formatWeatherLabel(weather.description)} · ${weather.locationLabel}` : 'Location needed'}
        </div>
      </div>
    </div>
  );
}

function freshnessLabel(value: SelectedLiveVehicle['freshness']): string {
  if (value === 'live') return 'Live';
  if (value === 'delayed') return 'Delayed feed';
  if (value === 'stale') return 'Last seen';
  return 'Unavailable';
}

function freshnessTone(value: SelectedLiveVehicle['freshness']): string {
  if (value === 'live') return '#22C97A';
  if (value === 'delayed' || value === 'stale') return '#F28C28';
  return '#8F9992';
}

function formatWeatherLabel(value?: string): string {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return 'Weather';
  if (text.includes('overcast')) return 'Overcast';
  if (text.includes('cloud')) return 'Cloudy';
  if (text.includes('rain')) return 'Rain';
  if (text.includes('clear')) return 'Clear';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Card({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section style={styles.card}>
      <h2 style={styles.cardTitle}>{title}</h2>
      {children}
    </section>
  );
}

function ChatPage({
  selectedVehicle,
  passengerLocation,
  nearestStopName,
  nearestStopAtco,
  walkingMins,
  sharedPlanContext,
  planRevision,
  onPlanContextChange,
}: {
  selectedVehicle: SelectedLiveVehicle | null;
  passengerLocation: PassengerLocation | null;
  nearestStopName?: string;
  nearestStopAtco?: string;
  walkingMins: number | null;
  sharedPlanContext: SharedPlanContext | null;
  planRevision: number;
  onPlanContextChange: (context: SharedPlanContext) => void;
}) {
  const [messages, setMessages] = useState<
    Array<{
      role: 'user' | 'bot';
      text: string;
    }>
  >([
    {
      role: 'bot',
      text:
        'Hi 👋 Where are you heading?',
    },
  ]);

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [conversationState, setConversationState] = useState<{
    planRevision: number;
    context: Record<string, unknown>;
  } | null>(null);
  const conversationContext = conversationState?.planRevision === planRevision
    ? conversationState.context
    : null;
  const chatMessagesRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const panel = chatMessagesRef.current;

    if (!panel) {
      return;
    }

    panel.scrollTo({
      top: panel.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, loading]);

  async function sendMessage(override?: string) {
    const text = (override ?? input).trim();

    if (!text || loading) {
      return;
    }

    setMessages((previous) => [
      ...previous,
      {
        role: 'user',
        text,
      },
    ]);

    setInput('');
    setLoading(true);

    try {
      const response = await fetchWithDeadline('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: text,
          history: messages.slice(-10),
          context: {
            selectedVehicleKey: selectedVehicle?.vehicleKey ?? null,
            passengerLocation,
            accessibility: sharedPlanContext?.accessibility ?? 'standard',
            nearestStopName,
            nearestStopAtco,
            walkingMins,
            plan: sharedPlanContext ? {
              from: sharedPlanContext.from ? { placeId: sharedPlanContext.from.placeId, name: sharedPlanContext.from.name } : null,
              to: sharedPlanContext.to ? { placeId: sharedPlanContext.to.placeId, name: sharedPlanContext.to.name } : null,
              passenger: sharedPlanContext.passenger,
              departureAt: sharedPlanContext.departureAt,
              selectedJourney: sharedPlanContext.selectedJourney,
            } : null,
            conversation: conversationContext,
          },
        }),
      }, CHAT_TIMEOUT_MS);

      const data = (await response.json()) as {
        reply?: string;
        context?: Record<string, unknown>;
      };

      if (data.context) {
        setConversationState({ planRevision, context: data.context });
        void syncChatContextToPlan(data.context, onPlanContextChange);
      }

      setMessages((previous) => [
        ...previous,
        {
          role: 'bot',
          text:
            data.reply ??
            'I could not answer that just now. Try again.',
        },
      ]);
    } catch (error) {
      setMessages((previous) => [
        ...previous,
        {
          role: 'bot',
          text: isAbortError(error)
            ? 'That check took too long, so I stopped it rather than leave you waiting. Please try again.'
            : 'I cannot answer that right now. Try again in a moment.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={styles.content}>
      <Card title="UniBus Assistant">
        <div style={styles.chatIntro}>
          <span style={styles.chatStatusDot} />
          <div>
            <strong style={styles.chatIntroTitle}>Ready</strong>
            <div style={styles.chatIntroText}>Ask about your journey</div>
          </div>
        </div>

        <div style={styles.chatQuickActions}>
          {['Next bus', 'Nearest stop', 'Plan a journey', 'Check fare'].map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => { void sendMessage(prompt); }}
              disabled={loading}
              style={styles.chatQuickButton}
            >
              {prompt}
            </button>
          ))}
        </div>

        <style>{`.unibus-chat-log::-webkit-scrollbar { width: 0; height: 0; }`}</style>
        <div
          ref={chatMessagesRef}
          className="unibus-chat-log"
          role="log"
          aria-live="polite"
          aria-label="UniBus conversation"
          style={styles.chatMessages}
        >
          {messages.map((message, index) => (
            <div
              key={`${message.role}-${index}`}
              style={{
                ...styles.chatBubble,
                justifySelf:
                  message.role === 'user'
                    ? 'end'
                    : 'start',
                background:
                  message.role === 'user'
                    ? 'linear-gradient(135deg, #FFC247, #FFD36B)'
                    : '#1C2320',
                color:
                  message.role === 'user'
                    ? '#08100D'
                    : '#F8FAF8',
                fontWeight:
                  message.role === 'user'
                    ? 760
                    : 500,
              }}
            >
              {message.text}
            </div>
          ))}

          {loading && (
            <div style={styles.muted}>
              Checking…
            </div>
          )}
        </div>

        <div style={styles.chatComposer}>
          <input
            value={input}
            onChange={(event) =>
              setInput(event.target.value)
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void sendMessage();
              }
            }}
            placeholder="Ask UniBus"
            aria-label="Ask UniBus"
            style={styles.input}
          />

          <button
            type="button"
            onClick={() => { void sendMessage(); }}
            disabled={loading}
            style={styles.primaryButton}
          >
            Send
          </button>
        </div>
      </Card>
    </div>
  );
}


async function syncChatContextToPlan(
  context: Record<string, unknown>,
  onPlanContextChange: (context: SharedPlanContext) => void,
) {
  const fromRaw = context.from as { placeId?: string; name?: string } | null | undefined;
  const toRaw = context.to as { placeId?: string; name?: string } | null | undefined;
  const passenger = String(context.passenger ?? 'adult') as SharedPlanContext['passenger'];
  const departureAt = typeof context.departureAt === 'string' && context.departureAt ? context.departureAt : null;
  const selectedJourney = (context.selectedJourney ?? null) as SharedPlanContext['selectedJourney'];

  const hydrate = async (raw: { placeId?: string; name?: string } | null | undefined) => {
    const placeId = String(raw?.placeId ?? '').trim();
    if (!placeId) return null;
    try {
      const response = await fetchWithDeadline(`/api/stops?q=${encodeURIComponent(placeId)}&limit=1`, { cache: 'no-store' }, STOP_HYDRATE_TIMEOUT_MS);
      if (!response.ok) return null;
      const data = await response.json() as { places?: SharedPlanContext['from'][] };
      return data.places?.find((place) => place?.placeId === placeId) ?? null;
    } catch {
      return null;
    }
  };

  const [from, to] = await Promise.all([hydrate(fromRaw), hydrate(toRaw)]);
  // Do not convert an unresolvable server context into guessed UI places.
  if ((fromRaw?.placeId && !from) || (toRaw?.placeId && !to)) return;
  const accessibility = context.accessibility === 'less_walking' || context.accessibility === 'step_free' ? context.accessibility : 'standard';
  onPlanContextChange({ from, to, passenger, departureAt, selectedJourney, accessibility });
}

function planContextKey(context: SharedPlanContext): string {
  return JSON.stringify([context.from?.placeId,context.to?.placeId,context.passenger,context.departureAt,context.accessibility,context.selectedJourney?.id]);
}

function ProfilePage({
  nearestStopName,
  nearestStopDistance,
  walkingMins,
}: {
  nearestStopName: string | null;
  nearestStopDistance: number | null;
  walkingMins: number | null;
}) {
  const [profile, setProfile] =
    useState<UserProfile>(DEFAULT_USER_PROFILE);

  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const accessibilityLabel =
    profile.accessibility === 'stepFree'
      ? 'Step free preference'
      : profile.accessibility === 'lessWalking'
        ? 'Less walking preferred'
        : 'Standard access';


  const profileBadges = [
    profile.favouriteStop ? 'Favourite saved' : null,
    profile.defaultDestination ? 'Destination saved' : null,
    profile.accessibility === 'stepFree'
      ? 'Step free preference'
      : null,
    profile.accessibility === 'lessWalking'
      ? 'Less walking preferred'
      : null,
  ].filter(
    (badge): badge is string =>
      Boolean(badge),
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = window.localStorage.getItem(
          'unibus-user-profile',
        );

        if (!stored) {
          return;
        }

        const parsed =
          JSON.parse(stored) as Partial<UserProfile>;

        const safe = { ...DEFAULT_USER_PROFILE };
        for (const key of ['name','favouriteStop','favouriteStopName','defaultDestination','defaultDestinationName'] as const) {
          if (typeof parsed?.[key] === 'string') safe[key] = parsed[key].slice(0, 200);
        }
        if (parsed && ['Student','Staff','Visitor','Commuter','Regular passenger','Local resident'].includes(String(parsed.userType))) safe.userType = parsed.userType!;
        if (parsed && ['none','stepFree','lessWalking'].includes(String(parsed.accessibility))) safe.accessibility = parsed.accessibility!;
        safe.notifications = parsed?.notifications === true;
        setProfile(safe);
      } catch {
        setProfile(DEFAULT_USER_PROFILE);
      }
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  function updateProfile<
    Key extends keyof UserProfile,
  >(
    key: Key,
    value: UserProfile[Key],
  ) {
    setProfile((previous) => ({
      ...previous,
      [key]: value,
    }));

    setSaved(false);
  }

  function saveProfile() {
    try {
      window.localStorage.setItem('unibus-user-profile', JSON.stringify(profile));
      setSaveError(false);
    } catch { setSaveError(true); setSaved(false); return; }

    setSaved(true);

    window.setTimeout(() => {
      setSaved(false);
    }, 1_800);
  }

  return (
    <div style={styles.content}>
      <Card title="Your profile">
        <div style={styles.profileHeader}>
          <div style={styles.avatarCircle}>
            {profile.name.trim()
              ? profile.name.trim()[0]?.toUpperCase()
              : 'U'}
          </div>

          <div>
            <div style={styles.profileName}>
              {profile.name.trim() ||
                'Set up your profile'}
            </div>

            <div style={styles.profileSubheading}>
              Save your stops and travel faster
            </div>
          </div>
        </div>

        <div style={styles.travelCard}>
          <div style={styles.travelCardTop}>
            <div>
              <div style={styles.travelCardKicker}>
                Your travel
              </div>

              <div style={styles.travelCardName}>
                {profile.name.trim() ||
                  'Passenger'}
              </div>

              <div style={styles.travelCardType}>
                {profile.userType}
              </div>
            </div>

            <div style={styles.travelCardLogo}>
              UB
            </div>
          </div>

          <div style={styles.travelCardGrid}>
            <ProfileMiniCard
              label="Favourite"
              value={
                profile.favouriteStopName || 'Not set'
              }
            />

            <ProfileMiniCard
              label="Usual destination"
              value={
                profile.defaultDestinationName || 'Not set'
              }
            />

            <ProfileMiniCard
              label="Nearest stop"
              value={nearestStopName || 'Location not available'}
            />

            <ProfileMiniCard
              label="Walk"
              value={walkingMins === null ? 'Location not available' : `${walkingMins} min`}
            />
          </div>

          <div style={styles.profileBadgeList}>
            {profileBadges.map((badge) => (
              <span
                key={badge}
                style={styles.profileBadge}
              >
                {badge}
              </span>
            ))}
          </div>

          <div style={styles.profileStatusText}>
            {accessibilityLabel}
          </div>
        </div>

        <label style={styles.profileField}>
          <span>Name</span>

          <input
            value={profile.name}
            onChange={(event) =>
              updateProfile(
                'name',
                event.target.value,
              )
            }
            placeholder="Your name"
            style={styles.profileInput}
          />
        </label>

        <label style={styles.profileField}>
          <span>Passenger</span>

          <select
            value={profile.userType}
            onChange={(event) =>
              updateProfile(
                'userType',
                event.target.value as UserType,
              )
            }
            style={styles.profileInput}
          >
            <option value="Regular passenger">
              Regular passenger
            </option>
            <option value="Student">
              Student
            </option>
            <option value="Staff">
              Staff
            </option>
            <option value="Visitor">
              Visitor
            </option>
            <option value="Commuter">
              Commuter
            </option>
            <option value="Local resident">
              Local resident
            </option>
          </select>
        </label>

        <div style={styles.profileField}>
          <SurreyStopPicker
            label="Favourite stop"
            value={profile.favouriteStop}
            fallbackName={profile.favouriteStopName || undefined}
            onChange={(value, stop) => {
              setProfile((previous) => ({
                ...previous,
                favouriteStop: value,
                favouriteStopName: stop?.name ?? previous.favouriteStopName,
              }));
              setSaved(false);
            }}
          />
        </div>

        <div style={styles.profileField}>
          <SurreyStopPicker
            label="Usual destination"
            value={profile.defaultDestination}
            fallbackName={profile.defaultDestinationName || undefined}
            onChange={(value, stop) => {
              setProfile((previous) => ({
                ...previous,
                defaultDestination: value,
                defaultDestinationName: stop?.name ?? previous.defaultDestinationName,
              }));
              setSaved(false);
            }}
          />
        </div>

        <label style={styles.profileField}>
          <span>Accessibility</span>

          <select
            value={profile.accessibility}
            onChange={(event) =>
              updateProfile(
                'accessibility',
                event.target
                  .value as UserProfile['accessibility'],
              )
            }
            style={styles.profileInput}
          >
            <option value="none">
              No preference
            </option>
            <option value="stepFree">
              Prefer step free access
            </option>
            <option value="lessWalking">
              Prefer less walking
            </option>
          </select>
        </label>

        <div style={styles.reminderCard}>
          <div>
            <strong style={{ color: 'white' }}>Reminders</strong>
            <div style={styles.toggleDescription}>Get notified when it is time to leave</div>
          </div>
          <span style={styles.comingSoonPill}>Coming soon</span>
        </div>

        <button
          type="button"
          onClick={saveProfile}
          style={styles.primaryButton}
        >
          {saved ? 'Saved ✓' : 'Save profile'}
        </button>
        {saveError && <p role="status">This browser cannot save preferences. Your current session still works.</p>}
      </Card>

      <Card title="Near you">
        <div style={styles.profileSummaryGrid}>
          <ProfileMiniCard
            label="Nearest stop"
            value={nearestStopName || 'Location not available'}
          />

          <ProfileMiniCard
            label="Walk"
            value={nearestStopDistance === null || walkingMins === null ? 'Location not available' : `${nearestStopDistance}m · ${walkingMins} min`}
          />
        </div>

        <div style={styles.profileTip}>
          Location helps UniBus find nearby stops.
        </div>
      </Card>

      <Card title="Saved travel">
        <div style={styles.profileSummaryGrid}>
          <ProfileMiniCard
            label="Favourite stop"
            value={
              profile.favouriteStopName || 'Not set'
            }
          />

          <ProfileMiniCard
            label="Default destination"
            value={
              profile.defaultDestinationName || 'Not set'
            }
          />
        </div>
      </Card>
    </div>
  );
}

function ProfileMiniCard({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div style={styles.profileMiniCard}>
      <span style={styles.profileLabel}>
        {label}
      </span>

      <strong style={styles.profileMiniValue}>
        {value}
      </strong>
    </div>
  );
}

function BottomNav({
  activePage,
  setActivePage,
}: {
  activePage: ActivePage;
  setActivePage: (page: ActivePage) => void;
}) {
  const items = [
    ['home', 'Home'],
    ['plan', 'Plan'],
    ['chat', 'Chat'],
    ['profile', 'You'],
  ] as const;

  return (
    <nav style={styles.nav} aria-label="Main navigation">
      {items.map(([page, label]) => {
        const active = activePage === page;

        return (
          <button
            key={page}
            type="button"
            aria-label={label}
            aria-current={active ? 'page' : undefined}
            onClick={() => setActivePage(page)}
            style={{
              ...styles.navButton,
              color: active ? '#FFD36B' : '#89988F',
            }}
          >
            <span
              style={{
                ...styles.navIconShell,
                ...(active ? styles.navIconShellActive : {}),
              }}
            >
              <NavIcon page={page} active={active} />
            </span>

            <span
              style={{
                ...styles.navLabel,
                ...(active ? styles.navLabelActive : {}),
              }}
            >
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function NavIcon({ page, active }: { page: ActivePage; active: boolean }) {
  const common = {
    width: 23,
    height: 23,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: active ? 2.35 : 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };

  if (page === 'home') {
    return <svg {...common}><path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/><path d="M9.5 21v-6h5v6"/></svg>;
  }
  if (page === 'plan') {
    return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2Z"/></svg>;
  }
  if (page === 'chat') {
    return <svg {...common}><path d="M21 15a4 4 0 0 1-4 4H8l-5 3 1.5-4A7 7 0 0 1 3 13V9a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v6Z"/></svg>;
  }
  return <svg {...common}><circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></svg>;
}

function scrollToElement(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const styles: Record<string, CSSProperties> = {
  app: {
    minHeight: '100vh',
    background:
      'radial-gradient(circle at top, rgba(167,232,197,.16), transparent 32rem), radial-gradient(circle at bottom, rgba(34,199,122,.10), transparent 28rem), #0D1110',
    display: 'flex',
    justifyContent: 'center',
  },

  phone: {
    width: '100%',
    maxWidth: 440,
    minHeight: '100vh',
    background:
      'linear-gradient(180deg, #101512, #0D1110)',
    color: 'white',
    paddingBottom: 'calc(132px + env(safe-area-inset-bottom))',
    scrollPaddingBottom: 'calc(132px + env(safe-area-inset-bottom))',
  },

  header: {
    paddingTop: 20,
    paddingRight: 20,
    paddingBottom: 20,
    paddingLeft: 20,
    display: 'flex',
    justifyContent: 'space-between',
    gap: 12,
    alignItems: 'flex-start',
    background:
      'radial-gradient(circle at top left, rgba(244,185,66,.20), transparent 20rem), linear-gradient(135deg, #18140B 0%, #0D1110 60%, #11261D 100%)',
  },

  headerCompact: {
    paddingTop: 14,
    paddingBottom: 14,
    alignItems: 'center',
    background: 'linear-gradient(135deg, rgba(28,35,32,.98), rgba(21,26,24,.98))',
  },

  compactBrandLine: {
    margin: '3px 0 0',
    color: '#AEB7B1',
    fontSize: 11,
    lineHeight: 1.25,
  },

  kicker: {
    color: '#F8D98E',
    fontWeight: 900,
    fontSize: 12,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },

  title: {
    margin: '4px 0 2px',
    fontSize: 25,
    lineHeight: 1.1,
  },

  subtitle: {
    color: '#B7C0BA',
    fontSize: 13,
    margin: 0,
  },

  weatherPill: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    background: 'rgba(18,23,20,.82)',
    border:
      '1px solid rgba(183,192,186,.25)',
    borderRadius: 14,
    padding: '10px 12px',
    minWidth: 92,
  },

  weatherValue: {
    color: 'white',
    fontWeight: 800,
  },

  weatherDescription: {
    color: '#8F9992',
    fontSize: 11,
  },

  content: {
    minWidth: 0,
    gridTemplateColumns: 'minmax(0, 1fr)',
    paddingTop: 16,
    paddingRight: 16,
    paddingBottom: 28,
    paddingLeft: 16,
    display: 'grid',
    gap: 14,
  },

  quickSearch: {
    width: '100%',
    border: '1px solid rgba(244,185,66,.24)',
    background: 'linear-gradient(135deg, rgba(244,185,66,.18), rgba(28,35,32,.96))',
    color: 'white',
    borderRadius: 20,
    padding: '14px 16px',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    textAlign: 'left',
    cursor: 'pointer',
    boxShadow: '0 14px 34px rgba(0,0,0,.20)',
  },

  quickSearchIcon: {
    width: 38,
    height: 38,
    borderRadius: 14,
    display: 'grid',
    placeItems: 'center',
    background: 'rgba(255,255,255,.10)',
    fontSize: 24,
  },

  quickSearchBody: {
    display: 'grid',
    gap: 2,
    flex: 1,
  },

  quickSearchTitle: {
    fontSize: 15,
    fontWeight: 900,
  },

  quickSearchText: {
    color: '#B7C0BA',
    fontSize: 12,
  },

  quickSearchArrow: {
    color: '#F7CF76',
    fontSize: 28,
    lineHeight: 1,
  },

  homeQuickActions: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: 8,
  },

  homeQuickButton: {
    minWidth: 0,
    border: '1px solid rgba(244,185,66,.22)',
    background: 'rgba(21,26,24,.88)',
    color: '#E7EBE7',
    borderRadius: 15,
    padding: '10px 6px',
    fontSize: 11,
    fontWeight: 850,
    cursor: 'pointer',
  },

  homeMapCard: {
    padding: 14,
    marginBottom: 4,
    borderRadius: 26,
    background: 'linear-gradient(180deg, rgba(21,26,24,.98), rgba(18,23,20,.98))',
    border: '1px solid rgba(183,192,186,.18)',
    boxShadow: '0 22px 54px rgba(0,0,0,.24)',
  },

  homeMapHeading: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'end',
    gap: 10,
    marginBottom: 12,
  },

  homeMapTitle: {
    margin: '3px 0 0',
    fontSize: 20,
    lineHeight: 1.1,
  },

  homeMapHint: {
    color: '#8F9992',
    fontSize: 11,
    whiteSpace: 'nowrap',
  },

  planTabs: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    padding: 4,
    borderRadius: 16,
    background: '#151A18',
    border: '1px solid rgba(183,192,186,.18)',
  },

  planTab: {
    border: 0,
    borderRadius: 12,
    background: 'transparent',
    color: '#8F9992',
    padding: '10px 12px',
    fontWeight: 900,
    cursor: 'pointer',
  },

  planTabActive: {
    background: '#F4B942',
    color: '#151A18',
    boxShadow: '0 8px 22px rgba(244,185,66,.28)',
  },

  sectionIntro: {
    display: 'grid',
    gap: 5,
    padding: '4px 2px 2px',
  },

  sectionKicker: {
    color: '#F7CF76',
    fontSize: 11,
    fontWeight: 900,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },

  sectionTitle: {
    margin: 0,
    color: 'white',
    fontSize: 24,
    lineHeight: 1.08,
    fontWeight: 950,
  },

  sectionText: {
    margin: 0,
    color: '#B7C0BA',
    fontSize: 13,
  },

  surreyStopCard: {
    display: 'grid',
    gap: 7,
    padding: 18,
    borderRadius: 22,
    background: 'linear-gradient(135deg, rgba(28,35,32,.98), rgba(32,40,36,.96))',
    border: '1px solid rgba(183,192,186,.18)',
  },

  surreyStopName: {
    color: 'white',
    fontSize: 20,
    fontWeight: 950,
  },

  surreyStopMeta: {
    color: '#A7E8C5',
    fontSize: 14,
    fontWeight: 850,
  },

  surreyStopText: {
    margin: '2px 0 6px',
    color: '#B7C0BA',
    fontSize: 13,
  },

  card: {
    minWidth: 0,
    background:
      'linear-gradient(180deg, rgba(28,35,32,.97), rgba(18,23,20,.98))',
    border:
      '1px solid rgba(183,192,186,.22)',
    borderRadius: 22,
    padding: 18,
    boxShadow:
      '0 22px 55px rgba(0,0,0,.28), inset 0 1px 0 rgba(255,255,255,.04)',
  },

  cardTitle: {
    margin: '0 0 12px',
    fontSize: 17,
  },

  trackingCard: {
    display: 'grid',
    gap: 5,
    background: '#151A18',
    border: '1px solid #2A332F',
    borderRadius: 14,
    padding: 12,
  },

  trackingTitle: {
    color: 'white',
    fontSize: 16,
  },

  trackingMeta: {
    color: '#8F9992',
    fontSize: 12,
  },

  trackingLive: {
    color: '#22C77A',
    fontSize: 12,
    fontWeight: 800,
  },

  autoEtaBanner: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    background:
      'linear-gradient(135deg, rgba(244,185,66,.16), rgba(34,199,122,.12))',
    border:
      '1px solid rgba(244,185,66,.30)',
  },

  autoEtaTitle: {
    color: 'white',
    fontSize: 14,
    fontWeight: 950,
  },

  autoEtaText: {
    color: '#B7C0BA',
    fontSize: 12,
    lineHeight: 1.4,
    marginTop: 4,
  },

  autoEtaPill: {
    color: '#A7E8C5',
    background: 'rgba(34,199,122,.14)',
    border: '1px solid rgba(34,199,122,.38)',
    borderRadius: 999,
    padding: '5px 9px',
    fontSize: 11,
    fontWeight: 950,
    whiteSpace: 'nowrap',
  },

  muted: {
    color: '#8F9992',
    fontSize: 13,
    margin: '8px 0',
  },

  primaryButton: {
    border: 0,
    borderRadius: 12,
    background: '#F4B942',
    color: '#151A18',
    padding: '10px 14px',
    fontWeight: 900,
    cursor: 'pointer',
  },

  secondaryButton: {
    borderRadius: 12,
    background: '#151A18',
    border: '1px solid #2A332F',
    color: 'white',
    padding: '10px 14px',
    fontWeight: 900,
    cursor: 'pointer',
    marginBottom: 10,
  },

  input: {
    flex: 1,
    minWidth: 0,
    border: '1px solid #2A332F',
    background: '#151A18',
    color: 'white',
    borderRadius: 12,
    padding: '10px 12px',
    outline: 'none',
  },

  chatIntro: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 12px',
    borderRadius: 16,
    background: 'rgba(34,199,122,.08)',
    border: '1px solid rgba(34,199,122,.18)',
    marginBottom: 12,
  },

  chatStatusDot: {
    width: 9,
    height: 9,
    borderRadius: '50%',
    background: '#22C77A',
    boxShadow: '0 0 0 5px rgba(34,199,122,.10)',
  },

  chatIntroTitle: {
    color: 'white',
    fontSize: 13,
    fontWeight: 900,
  },

  chatIntroText: {
    color: '#B7C0BA',
    fontSize: 11,
    marginTop: 2,
  },

  chatQuickActions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 7,
    overflowX: 'auto',
    paddingBottom: 6,
    marginBottom: 8,
  },

  chatQuickButton: {
    border: '1px solid rgba(244,185,66,.22)',
    background: 'rgba(244,185,66,.10)',
    color: '#F4E3B7',
    borderRadius: 999,
    padding: '7px 10px',
    fontSize: 11,
    fontWeight: 800,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  },

  chatMessages: {
    display: 'grid',
    gap: 10,
    maxHeight: 'min(48dvh, 460px)',
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    scrollbarWidth: 'none',
    paddingTop: 4,
    paddingRight: 2,
    paddingBottom: 8,
    paddingLeft: 0,
    marginBottom: 12,
  },

  chatComposer: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
  },

  chatBubble: {
    width: 'fit-content',
    maxWidth: '86%',
    padding: '11px 13px',
    borderRadius: 16,
    color: 'white',
    fontSize: 14,
    lineHeight: 1.42,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    boxShadow: 'inset 0 1px 0 rgba(255,255,255,.025)',
  },

  profileHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },

  avatarCircle: {
    width: 52,
    height: 52,
    borderRadius: '50%',
    background:
      'linear-gradient(135deg, #F4B942, #F4B942)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'white',
    fontWeight: 900,
    fontSize: 22,
    border:
      '1px solid rgba(255,255,255,.25)',
  },

  profileName: {
    color: 'white',
    fontWeight: 900,
    fontSize: 18,
  },

  profileSubheading: {
    color: '#8F9992',
    fontSize: 13,
  },

  travelCard: {
    background:
      'linear-gradient(135deg, rgba(244,185,66,.24), rgba(34,199,122,.14))',
    border:
      '1px solid rgba(244,185,66,.28)',
    borderRadius: 18,
    padding: 14,
    marginBottom: 16,
    boxShadow:
      '0 14px 28px rgba(21,26,24,.35)',
  },

  travelCardTop: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: 12,
  },

  travelCardKicker: {
    color: '#F8E5B8',
    fontSize: 12,
    fontWeight: 900,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },

  travelCardName: {
    color: 'white',
    fontSize: 20,
    fontWeight: 950,
    marginTop: 4,
  },

  travelCardType: {
    color: '#B7C0BA',
    fontSize: 13,
    marginTop: 2,
  },

  travelCardLogo: {
    minWidth: 48,
    height: 48,
    borderRadius: 16,
    background: 'rgba(18,23,20,.72)',
    border:
      '1px solid rgba(255,255,255,.16)',
    color: 'white',
    display: 'grid',
    placeItems: 'center',
    fontWeight: 950,
    fontSize: 18,
  },

  travelCardGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 10,
    marginTop: 14,
  },

  profileBadgeList: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },

  profileBadge: {
    color: '#F6EBD0',
    background: 'rgba(18,23,20,.72)',
    border:
      '1px solid rgba(244,185,66,.22)',
    borderRadius: 999,
    padding: '6px 9px',
    fontSize: 12,
    fontWeight: 850,
  },

  profileStatusText: {
    color: '#F8E5B8',
    fontSize: 12,
    marginTop: 12,
    lineHeight: 1.35,
  },

  profileField: {
    display: 'grid',
    gap: 6,
    color: '#F8E5B8',
    fontSize: 13,
    fontWeight: 800,
    marginBottom: 12,
  },

  profileInput: {
    width: '100%',
    border: '1px solid #2A332F',
    background: '#151A18',
    color: 'white',
    borderRadius: 12,
    padding: '11px 12px',
    outline: 'none',
    fontSize: 14,
  },

  reminderCard: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    background: '#151A18',
    border: '1px solid rgba(183,192,186,.18)',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },

  comingSoonPill: {
    color: '#DDE4DE',
    background: 'rgba(244,185,66,.10)',
    border: '1px solid rgba(244,185,66,.20)',
    borderRadius: 999,
    padding: '5px 8px',
    fontSize: 10,
    fontWeight: 900,
    whiteSpace: 'nowrap',
  },

  toggleRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    background: '#151A18',
    border: '1px solid #2A332F',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },

  toggleDescription: {
    color: '#8F9992',
    fontSize: 12,
  },

  profileSummaryGrid: {
    display: 'grid',
    gap: 10,
  },

  profileMiniCard: {
    display: 'grid',
    gap: 4,
    background: '#151A18',
    border: '1px solid #2A332F',
    borderRadius: 12,
    padding: 12,
  },

  profileMiniValue: {
    color: 'white',
    fontSize: 15,
    lineHeight: 1.25,
  },

  profileLabel: {
    color: '#8F9992',
    fontSize: 12,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },

  profileTip: {
    background: 'rgba(244,185,66,.14)',
    border:
      '1px solid rgba(244,185,66,.35)',
    color: '#F8E5B8',
    borderRadius: 12,
    padding: 12,
    fontSize: 13,
    lineHeight: 1.35,
    marginTop: 12,
  },

  nav: {
    position: 'fixed',
    left: '50%',
    bottom: 'calc(10px + env(safe-area-inset-bottom))',
    transform: 'translateX(-50%)',
    width: 'calc(100% - 24px)',
    maxWidth: 416,
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: 2,
    background: 'rgba(10,17,14,.94)',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
    border: '1px solid rgba(220,235,226,.12)',
    borderRadius: 22,
    boxShadow:
      '0 18px 48px rgba(0,0,0,.42), inset 0 1px 0 rgba(255,255,255,.025)',
    paddingTop: 7,
    paddingRight: 7,
    paddingBottom: 8,
    paddingLeft: 7,
    zIndex: 2000,
  },

  navButton: {
    border: 0,
    background: 'transparent',
    color: '#89988F',
    display: 'grid',
    gap: 4,
    justifyItems: 'center',
    alignContent: 'center',
    fontSize: 11,
    cursor: 'pointer',
    minHeight: 56,
    paddingTop: 2,
    paddingRight: 4,
    paddingBottom: 2,
    paddingLeft: 4,
  },

  navIconShell: {
    width: 36,
    height: 31,
    display: 'grid',
    placeItems: 'center',
    borderRadius: 12,
    border: '1px solid transparent',
    background: 'transparent',
    transition:
      'background 160ms ease, border-color 160ms ease, transform 160ms ease',
  },

  navIconShellActive: {
    background: 'rgba(255,194,71,.10)',
    border: '1px solid rgba(255,194,71,.18)',
    boxShadow: '0 6px 16px rgba(255,194,71,.06)',
  },

  navLabel: {
    color: 'inherit',
    fontSize: 11,
    fontWeight: 650,
    lineHeight: 1,
  },

  navLabelActive: {
    fontWeight: 850,
  },
};
