import { NextResponse } from 'next/server';
import { rateLimitHeaders } from '@/lib/server/rateLimit';
import { consumePublicRateLimit } from '@/lib/server/publicRateLimit';
import { isRecord, isIdentifier, isInstant, readJsonObject, RequestInputError } from '@/lib/server/requestValidation';
import { addLondonCalendarDays, getLondonServiceClock, londonServiceSecondsToEpochMs } from '@/lib/time/london';
import type { JourneyAccessibilityPreference } from '@/lib/unibus/journeyEngine';
import type { StopPlaceResolution } from '@/lib/unibus/stopPlaces';
import { calculateFares } from '@/lib/unibus/fareEngine';
import { planJourney } from '@/lib/unibus/journeyEngine';
import { listTrustedDepartures, resolveLiveJourneyState } from '@/lib/unibus/liveEta';
import { estimateCatchability, type CatchabilityUserInput } from '@/lib/unibus/catchability';
import type { JourneyOption } from '@/lib/unibus/journeyEngine';
import { resolveStopPlace, resolveStopPlaceText } from '@/lib/unibus/stopPlaces';
import type { PassengerType } from '@/lib/unibus/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface ConversationPlace {
  placeId: string;
  name: string;
}

type PendingPlaceChoice = { query: string; field: 'from' | 'to'; candidates: Extract<StopPlaceResolution, {status:'ambiguous'}>['candidates'] };
interface ConversationContext {
  pendingPlaceChoice: PendingPlaceChoice | null;
  pendingDestinationText: string | null;
  accessibility: JourneyAccessibilityPreference;
  from: ConversationPlace | null;
  to: ConversationPlace | null;
  passenger: PassengerType;
  departureAt: string | null;
  pendingDate: string | null;
  selectedJourney: JourneyOption | null;
}

interface RequestContext {
  selectedVehicleKey?: string | null;
  passengerLocation?: CatchabilityUserInput | null;
  nearestStopName?: string;
  nearestStopAtco?: string;
  walkingMins?: number | null;
  accessibility?: JourneyAccessibilityPreference;
  plan?: {
    from?: ConversationPlace | null;
    to?: ConversationPlace | null;
    passenger?: PassengerType;
    departureAt?: string | null;
    selectedJourney?: JourneyOption | null;
  } | null;
  conversation?: Partial<ConversationContext> | null;
}

interface ChatHistoryRow {
  role: 'user' | 'bot';
  text: string;
}

interface ParsedPlaces {
  from: ConversationPlace | null;
  to: ConversationPlace | null;
  clarification: string | null;
}

export async function POST(request: Request) {
  const rate = await consumePublicRateLimit(request, 'public:chat', { limit: 90, windowMs: 60_000 });
  if (!rate.allowed) {
    return NextResponse.json({ reply: 'I’m receiving too many requests right now. Try again shortly.' }, { status: 429, headers: rateLimitHeaders(rate) });
  }

  try {
    const raw = await readJsonObject(request);
    if (typeof raw.message !== 'string' || raw.message.length > 2000 ||
        (raw.context != null && !isRecord(raw.context)) ||
        (raw.history != null && (!Array.isArray(raw.history) || raw.history.length > 20 || !raw.history.every(row =>
          isRecord(row) && ['user','bot'].includes(String(row.role)) && typeof row.text === 'string' && row.text.length <= 6000)))) {
      throw new RequestInputError('Invalid chat request.');
    }
    const body = raw as { message: string; history?: ChatHistoryRow[]; context?: RequestContext };
    const message = String(body.message ?? '').trim();
    const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
    if (!message) return NextResponse.json({ reply: 'What would you like to check?' });

    const context = await mergeContext(body.context);
    const passenger = passengerFromMessage(message);
    if (passenger) context.passenger = passenger;

    if (isGreeting(message)) {
      const alreadyGreeted = lastBotMessage(history).includes('where are you heading');
      return response(alreadyGreeted ? 'Hello again 👋 What journey can I help you with?' : 'Hello 👋 Where are you heading?', context);
    }
    if (isThanks(message)) return response('You’re welcome.', context);
    if (isSmallTalk(message)) return response(smallTalkReply(message), context);

    // Selected-vehicle questions are not bare stop names, even during a pending clarification.
    if (/\b(?:this bus|that bus|selected bus|catch it|catch the bus)\b/i.test(message)) {
      const key=body.context?.selectedVehicleKey;
      if (!isIdentifier(key)) return response('Select a bus on the map first so I know which actual vehicle you mean.',context);
      const live=await resolveLiveJourneyState({vehicleKey:key});
      if (!live) return response('The selected vehicle does not have one fresh, verified trip match right now. I cannot verify its ETA or Catch-It guidance.',context);
      if (/\bcatch\b/i.test(message)) {
        const location=body.context?.passengerLocation;
        if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) return response('Allow device location before I check whether you can reach this bus.',context);
        const result=await estimateCatchability(live,location);
        const stop=result.recommendation;
        return response(stop ? `${result.note} Board at ${stop.name}: bus about ${stop.busEtaMinutes} min, estimated walk ${stop.walkMinutes} min plus ${stop.safetyBufferMinutes} min buffer. Walking is an approximation; use a safe pedestrian route.` : result.note,context);
      }
      const next=live.departures.find(row=>row.stopIndex>live.progress.segmentIndex && row.informationStatus==='Estimated');
      const place=next ? await resolveStopPlace(next.atco) : null;
      return response(next ? `The selected ${live.identity.operatorName ?? live.identity.operatorRef} ${live.identity.lineRef} is verified on its exact trip. Its next timed stop is ${place?.name ?? 'ahead'}, estimated at ${next.estimatedDepartureTime}. Vehicle evidence is ${live.observation.ageSeconds} seconds old.` : 'This vehicle is matched, but no downstream live arrival is currently proven.',context);
    }

    const returnFareQuestion = /\b(return|come back|back tonight|back later|round trip)\b/i.test(message);
    if (!returnFareQuestion) {
      const temporal = parseTemporalMessage(message, context.pendingDate);
      if (temporal.dateOnly) {
        context.pendingDate = temporal.dateOnly;
        return response(`What time ${temporal.label} would you like to leave?`, context);
      }
      if (temporal.departureAt) {
        context.departureAt = temporal.departureAt;
        context.pendingDate = null;
      }
    }

    let choiceField: 'from' | 'to' | null = null;
    if (/\s(?:to|→|->)\s/i.test(message)) { context.pendingPlaceChoice = null; context.pendingDestinationText = null; }
    if (context.pendingPlaceChoice && !/\s(?:to|→|->)\s/i.test(message)) {
      const pending = context.pendingPlaceChoice;
      const refreshed = await resolveStopPlaceText(pending.query);
      if (refreshed.status === 'ambiguous') {
        const index = /^[1-5]$/.test(message.trim()) ? Number(message.trim()) - 1 : -1;
        const candidate = refreshed.candidates[index] ?? refreshed.candidates.find(row => row.placeId === message.trim() || row.label.toLowerCase() === message.trim().toLowerCase());
        if (!candidate) return response(placeChoiceReply(refreshed), context);
        context[pending.field] = { placeId: candidate.placeId, name: candidate.label };
        choiceField = pending.field;
      } else if (refreshed.status === 'resolved') {
        context[pending.field] = { placeId: refreshed.place.placeId, name: refreshed.place.name };
        choiceField = pending.field;
      }
      context.pendingPlaceChoice = null;
    }
    let pair: ParsedPlaces = choiceField
      ? { from: choiceField === 'from' ? context.from : null, to: choiceField === 'to' ? context.to : null, clarification: null }
      : await placesFromMessage(message, context);
    if (choiceField === 'from' && context.pendingDestinationText) {
      const next = await placeFromText(context.pendingDestinationText, 'to', context);
      context.pendingDestinationText = null;
      pair = { ...pair, to: next.place, clarification: next.clarification };
    }
    if (!pair.from && !pair.to && !pair.clarification && looksLikeBarePlaceAnswer(message, history, context)) {
      const field = lastBotMessage(history).includes('travelling from') || (context.to && !context.from) ? 'from' : 'to';
      const resolved = await placeFromText(message, field, context);
      if (resolved.clarification) pair = { from: null, to: null, clarification: resolved.clarification };
      else if (resolved.place) {
        const lastBot = lastBotMessage(history);
        if (lastBot.includes('travelling from') || (context.to && !context.from)) pair = { from: resolved.place, to: null, clarification: null };
        else pair = { from: null, to: resolved.place, clarification: null };
      }
    }

    if (pair.from) context.from = pair.from;
    if (pair.to) context.to = pair.to;
    if (pair.clarification) return response(pair.clarification, context);

    if ((pair.to || isJourneyIntent(message) || context.to) && !context.from && body.context?.nearestStopAtco) {
      context.from = await placeFromAtco(body.context.nearestStopAtco);
    }

    if (isFareIntent(message) || passenger !== null) {
      if (!context.from || !context.to) return response('Tell me the journey first, for example “Nursery to Friary”.', context);
      const journey = await ensureContextJourney(context);
      if (!journey) return response('I can’t prove a service pattern for that journey, so I can’t verify a fare.', context);
      return response(await fareReply(context, message), context);
    }

    if (isTransferIntent(message)) {
      const journey = await ensureContextJourney(context);
      if (!journey || !context.from || !context.to) return response('Plan the journey first so I can prove where you need to change.', context);
      return response(journeyReply(journey, context.from, context.to), context);
    }

    if (isNextBusIntent(message)) {
      const journey = await ensureContextJourney(context);
      const leg = journey?.legs?.[0];
      if (leg) return response(await nextBusReply(leg), context);
      if (body.context?.nearestStopAtco) {
        return response(
          await nextBusAtStopReply(body.context.nearestStopAtco, body.context.nearestStopName ?? null),
          context,
        );
      }
      return response('I need your location or a planned journey before I can prove which bus is next.', context);
    }

    if (pair.from || pair.to || isJourneyIntent(message) || context.departureAt && isTemporalFollowUp(message)) {
      if (!context.from) return response('Where are you travelling from?', context);
      if (!context.to) return response('Where are you heading?', context);

      const plan = await planJourney({ from: context.from.placeId, to: context.to.placeId, departureAt: context.departureAt, accessibility: context.accessibility, limit: 5 });
      context.selectedJourney = plan.options[0] ?? null;
      if (!context.selectedJourney) {
        if (plan.status === 'search_limited') {
          return response('I couldn’t finish that journey search within the safe processing limit. I stopped it rather than freeze UniBus. Please try again.', context);
        }
        return response(`I can’t prove a journey from ${context.from.name} to ${context.to.name} from the current Surrey network data.`, context);
      }
      return response(`${journeyReply(context.selectedJourney, context.from, context.to)}${plan.searchLimited ? '\nSearch was incomplete; these options are verified, but a better option may exist.' : ''}`, context);
    }

    if (/\b(disruption|roadwork|roadworks|cancelled|canceled|alert|incident)\b/i.test(message)) {
      return response('I can’t confirm authoritative disruption status in UniBus yet. I won’t invent or infer an alert.', context);
    }

    if (/\b(nearest stop|near me)\b/i.test(message)) {
      if (body.context?.nearestStopName && body.context?.nearestStopAtco) {
        const walk = typeof body.context.walkingMins === 'number' ? `, about ${body.context.walkingMins} min walk` : '';
        return response(`Your location-derived nearest passenger stop is ${body.context.nearestStopName}${walk}.`, context);
      }
      return response('I need your device location before I can identify the nearest stop. I won’t assume one.', context);
    }

    if (/\b(what can you do|help)\b/i.test(message)) {
      return response('I can plan Surrey journeys, explain transfers, check exact published fares, and show live arrival estimates where UniBus can prove a fresh high-confidence vehicle match; otherwise I clearly fall back to the published timetable.', context);
    }

    if (!context.to && looksLikeBarePlaceAnswer(message, history, context)) return response('Where are you heading?', context);
    return response('Tell me where you’re travelling, or ask about the journey, change point, fare or next bus we already planned.', context);
  } catch (error) {
    return NextResponse.json({ reply: error instanceof RequestInputError ? error.message : 'I can’t verify that right now. Try again in a moment.' }, { status: error instanceof RequestInputError ? error.status : 503 });
  }
}

async function mergeContext(input?: RequestContext): Promise<ConversationContext> {
  const plan = input?.plan, conversation = input?.conversation;
  const canonicalPlace = async (value: unknown): Promise<ConversationPlace | null> => {
    if (!isRecord(value) || !isIdentifier(value.placeId)) return null;
    const place = await resolveStopPlace(value.placeId);
    return place ? { placeId: place.placeId, name: place.name } : null;
  };
  const from = await canonicalPlace(conversation?.from ?? plan?.from);
  const to = await canonicalPlace(conversation?.to ?? plan?.to);
  const passenger = conversation?.passenger ?? plan?.passenger ?? 'adult';
  if (!['adult','student','child','u16','youngPerson','senior','group'].includes(passenger)) throw new RequestInputError('Invalid passenger type.');
  const departureAt = conversation?.departureAt ?? plan?.departureAt ?? null;
  if (departureAt !== null && !isInstant(departureAt)) throw new RequestInputError('Invalid departure time.');
  const pending = conversation?.pendingPlaceChoice;
  const previous = conversation?.selectedJourney ?? plan?.selectedJourney;
  const validPrevious = isRecord(previous) && typeof previous.id === 'string' && Array.isArray(previous.legs) && previous.legs.every(leg=>isRecord(leg)&&isIdentifier(leg.patternId)&&isIdentifier(leg.boardAtco)&&isIdentifier(leg.alightAtco));
  const preference = input?.accessibility ?? conversation?.accessibility;
  return {
    from, to, passenger, departureAt,
    pendingDate: typeof conversation?.pendingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(conversation.pendingDate) ? conversation.pendingDate : null,
    selectedJourney: validPrevious ? previous as unknown as JourneyOption : null,
    accessibility: preference === 'less_walking' || preference === 'step_free' ? preference : 'standard',
    pendingPlaceChoice: pending && isIdentifier(pending.query) && ['from','to'].includes(pending.field) ? { query: pending.query, field: pending.field, candidates: [] } : null,
    pendingDestinationText: typeof conversation?.pendingDestinationText === 'string' ? conversation.pendingDestinationText.slice(0,200) : null,
  };
}

async function placesFromMessage(message: string, context: ConversationContext): Promise<ParsedPlaces> {
  const clean = message.replace(/[?.!]+$/g, '').trim();
  const match = clean.match(/^(?:.*?\bfrom\s+)?(.+?)\s+(?:to|→|->)\s+(.+)$/i);
  if (!match) {
    const toMatch = clean.match(/^to\s+(.+)$/i);
    if (!toMatch) return { from: null, to: null, clarification: null };
    const resolved = await placeFromText(stripTemporalWords(toMatch[1]), 'to', context);
    return { from: null, to: resolved.place, clarification: resolved.clarification };
  }

  const fromText = stripIntentWords(match[1]);
  const toText = stripTemporalWords(stripIntentWords(match[2]));
  const from = await placeFromText(fromText, 'from', context);
  if (from.clarification) {
    context.pendingDestinationText = toText;
    return { from: null, to: null, clarification: from.clarification };
  }
  const to = await placeFromText(toText, 'to', context);
  return { from: from.place, to: to.place, clarification: to.clarification };
}

async function placeFromText(text: string, field: 'from' | 'to', context: ConversationContext): Promise<{ place: ConversationPlace | null; clarification: string | null }> {
  const result = await resolveStopPlaceText(text);
  if (result.status === 'resolved') {
    return { place: { placeId: result.place.placeId, name: result.place.name }, clarification: null };
  }
  if (result.status === 'ambiguous') {
    context.pendingPlaceChoice = { query: result.query, field, candidates: result.candidates };
    return { place: null, clarification: placeChoiceReply(result) };
  }
  return { place: null, clarification: `I can’t match “${result.query}” to a current Surrey passenger stop place. Please use the stop or place name shown in Plan.` };
}

function placeChoiceReply(result: Extract<StopPlaceResolution, {status:'ambiguous'}>): string {
  return `“${result.query}” matches several places. Choose a number: ${result.candidates.map((candidate,index)=>`${index+1}. ${candidate.label}`).join('; ')}.`;
}

async function placeFromAtco(atco: string): Promise<ConversationPlace | null> {
  const place = await resolveStopPlace(atco);
  return place ? { placeId: place.placeId, name: place.name } : null;
}

function stripIntentWords(value: string): string {
  return value
    .replace(/\b(plan|journey|route|bus|fare|price|ticket|please|can you|could you|show me|check|take me|get me)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTemporalWords(value: string): string {
  return value
    .replace(/\b(today|tomorrow|tonight)\b/gi, ' ')
    .replace(/\b(?:at|around)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function passengerFromMessage(message: string): PassengerType | null {
  const text = message.toLowerCase();
  if (/\b(under[ -]?16|u16)\b/.test(text)) return 'u16';
  if (/\b(young person|young adult|16[ -]?20)\b/.test(text)) return 'youngPerson';
  if (/\bstudent\b/.test(text)) return 'student';
  if (/\b(child|children|kid)\b/.test(text)) return 'child';
  if (/\b(senior|concession)\b/.test(text)) return 'senior';
  if (/\b(group|family)\b/.test(text)) return 'group';
  if (/\badult\b/.test(text)) return 'adult';
  return null;
}

async function fareReply(context: ConversationContext, message: string): Promise<string> {
  const journey = await ensureContextJourney(context);
  if (!journey || journey.legs.length === 0) return 'I can’t verify a fare without an exact journey pattern.';

  const results = await Promise.all(journey.legs.map((leg) => calculateFares({
    from: leg.boardAtco,
    to: leg.alightAtco,
    passenger: context.passenger,
    patternId: leg.patternId,
    boardAtco: leg.boardAtco,
    alightAtco: leg.alightAtco,
    travelDate: leg.schedule?.travelDate ?? null,
  })));

  const wantsReturn = /\b(return|come back|back tonight|back later|round trip)\b/i.test(message);
  const summaries: string[] = [];
  for (let index = 0; index < results.length; index += 1) {
    const result = results[index];
    const leg = journey.legs[index];
    const official = result.products.filter((product) => product.status === 'official');
    const relevant = wantsReturn
      ? official.filter((product) => ['return', 'openReturn', 'day'].includes(product.productKind))
      : official;
    if (relevant.length === 0) {
      const ambiguous = result.products.some((product) => product.status === 'ambiguous');
      summaries.push(`${leg.operatorName} ${leg.routeShortName || leg.routeId}: ${ambiguous ? 'published prices conflict, so I’m withholding the fare' : 'no exact current published fare is available'}`);
      continue;
    }
    const shown = relevant.slice(0, 4).map((product) => `${chatFareLabel(context.passenger, product.productKind, product.productName)} ${product.formatted}`).join(', ');
    summaries.push(`${leg.operatorName} ${leg.routeShortName || leg.routeId}: ${shown}`);
  }

  const passengerLabel = ({ adult: 'Adult', student: 'Student', child: 'Child', u16: 'Under 16', youngPerson: 'Young person', senior: 'Senior / concession', group: 'Group / family' } as const)[context.passenger];
  const transferNote = journey.legs.length > 1 ? ' Each bus leg is priced only where its own operator’s published fare data proves a product; UniBus is not assuming a through-ticket.' : '';
  const returnConditionNote = wantsReturn ? ' These are published return-type products and prices only; UniBus does not claim a specific return time is permitted unless the published fare conditions prove that restriction.' : '';
  return `${passengerLabel} fare for ${context.from?.name ?? journey.legs[0].boardName} → ${context.to?.name ?? journey.legs.at(-1)?.alightName}: ${summaries.join(' · ')}. These are official published fares only.${transferNote}${returnConditionNote}`;
}

function chatFareLabel(passenger: PassengerType, kind: string, publishedName: string): string {
  const passengerLabel = ({ adult: 'Adult', student: 'Student', child: 'Child', u16: 'Under 16', youngPerson: 'Young person', senior: 'Senior / concession', group: 'Group / family' } as const)[passenger];
  const labels: Record<string, string> = { single: 'Single', return: 'Return', openReturn: 'Open return', day: 'Day ticket', weekly: 'Week', monthly: 'Month', group: 'Group ticket' };
  return labels[kind] ? `${passengerLabel} ${labels[kind]}` : publishedName;
}

async function ensureContextJourney(context: ConversationContext): Promise<JourneyOption | null> {
  if (!context.from || !context.to) {
    context.selectedJourney = null;
    return null;
  }
  const plan = await planJourney({ from: context.from.placeId, to: context.to.placeId, departureAt: context.departureAt, accessibility: context.accessibility, limit: 5 });
  const previous = context.selectedJourney;
  const selected = previous
    ? plan.options.find((option) => option.id === previous.id)
      ?? plan.options.find((option) => sameJourneyPattern(option, previous))
      ?? plan.options[0]
      ?? null
    : plan.options[0] ?? null;
  context.selectedJourney = selected;
  return selected;
}

function sameJourneyPattern(left: JourneyOption, right: JourneyOption): boolean {
  if (left.legs.length !== right.legs.length) return false;
  return left.legs.every((leg, index) => {
    const other = right.legs[index];
    return Boolean(other)
      && leg.patternId === other.patternId
      && leg.boardAtco === other.boardAtco
      && leg.alightAtco === other.alightAtco;
  });
}

function journeyReply(journey: JourneyOption, from: ConversationPlace, to: ConversationPlace): string {
  const time = journey.departureTime && journey.arrivalTime ? `${journey.departureTime} → ${journey.arrivalTime}` : 'Published time unavailable';
  const duration = journey.durationMins !== null ? ` · ${journey.durationMins} min` : '';
  let rideIndex = 0;
  const stepText = journey.steps.map((step) => {
    if (step.type === 'walk') {
      const samePlace = normalisePlaceName(step.fromName) === normalisePlaceName(step.toName);
      return samePlace
        ? `walk within ${step.fromName} for about ${step.walkMins} minute${step.walkMins === 1 ? '' : 's'}`
        : `walk from ${step.fromName} to ${step.toName} for about ${step.walkMins} minute${step.walkMins === 1 ? '' : 's'}`;
    }
    const schedule = step.schedule;
    const when = schedule ? ` at ${schedule.departureTime}` : '';
    const change = rideIndex++ === 0 ? 'take' : 'then take';
    return `${change} ${step.operatorName} ${step.routeShortName || step.routeId} from ${step.boardName}${when} to ${step.alightName}`;
  }).join('; ');
  const changeText = journey.changes === 0 ? 'Direct journey.' : `${journey.changes} change${journey.changes === 1 ? '' : 's'}.`;
  const source = journey.informationStatus === 'Scheduled'
    ? 'Times are Scheduled from the published timetable, not live predictions.'
    : 'The service pattern is proven, but a published trip time is unavailable, so UniBus is not inventing one.';
  return `${from.name} → ${to.name}: ${time}${duration}. ${changeText} ${stepText}. ${source}`;
}

function normalisePlaceName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

async function nextBusReply(leg: JourneyOption['legs'][number]): Promise<string> {
  try {
    const exactSchedule = leg.schedule ?? null;
    const result = await listTrustedDepartures({
      stop: leg.boardAtco,
      requestedAt: new Date().toISOString(),
      limit: exactSchedule ? 1 : 40,
      patternId: leg.patternId,
      tripId: exactSchedule?.tripId ?? null,
      serviceDate: exactSchedule?.serviceDate ?? null,
      operatorRef: leg.operatorRef,
      publicLine: leg.routeShortName || null,
    });
    const next = result.departures[0] ?? null;
    if (!next) {
      return `I can’t prove an upcoming departure for ${leg.operatorName} ${leg.routeShortName || leg.routeId} at ${leg.boardName} right now.`;
    }

    if (next.informationStatus === 'Estimated' && next.liveEvidence) {
      const due = next.minutesUntil === 0
        ? 'due now'
        : next.minutesUntil === 1
          ? 'estimated in 1 minute'
          : `estimated in ${next.minutesUntil} minutes`;
      const method = next.liveEvidence.method === 'Model C'
        ? 'a UniBus model prediction'
        : 'the validated live fallback';
      return `${leg.operatorName} ${leg.routeShortName || leg.routeId} from ${leg.boardName} is ${due}, at about ${next.estimatedDepartureTime}${next.headsign ? ` towards ${next.headsign}` : ''}. Scheduled ${next.scheduledDepartureTime}. This estimate uses a verified fresh live vehicle updated ${formatAge(next.liveEvidence.ageSeconds)} ago and ${method}.`;
    }

    return `Scheduled: ${leg.operatorName} ${leg.routeShortName || leg.routeId} leaves ${leg.boardName} at ${next.scheduledDepartureTime}${next.headsign ? ` towards ${next.headsign}` : ''}. No high-confidence live match currently qualifies for this trip, so UniBus is not presenting a live ETA.`;
  } catch {
    return 'Departure evidence is unavailable for that service right now. I won’t substitute an unverified ETA.';
  }
}

async function nextBusAtStopReply(stopAtco: string, stopName: string | null): Promise<string> {
  try {
    const result = await listTrustedDepartures({
      stop: stopAtco,
      requestedAt: new Date().toISOString(),
      limit: 1,
    });
    const next = result.departures[0] ?? null;
    const placeName = result.place?.name || stopName || 'your nearest stop';
    if (!next) {
      return `I can’t prove an upcoming departure from ${placeName} right now.`;
    }

    const service = `${next.operatorName} ${next.routeShortName || next.routeId}`;
    if (next.informationStatus === 'Estimated' && next.liveEvidence) {
      const due = next.minutesUntil === 0
        ? 'due now'
        : next.minutesUntil === 1
          ? 'estimated in 1 minute'
          : `estimated in ${next.minutesUntil} minutes`;
      const method = next.liveEvidence.method === 'Model C'
        ? 'a UniBus model prediction'
        : 'the validated live fallback';
      return `The next bus from ${placeName} is ${service}${next.headsign ? ` towards ${next.headsign}` : ''}. It is ${due}, at about ${next.estimatedDepartureTime}. Scheduled ${next.scheduledDepartureTime}. The vehicle is live and was updated ${formatAge(next.liveEvidence.ageSeconds)} ago; UniBus is using ${method}.`;
    }

    return `The next proven bus from ${placeName} is ${service}${next.headsign ? ` towards ${next.headsign}` : ''}, scheduled at ${next.scheduledDepartureTime}. No high-confidence live match currently qualifies for that trip, so UniBus is showing the published timetable rather than inventing an ETA.`;
  } catch {
    return 'I can’t verify the next departure from your nearest stop right now. I won’t substitute an unverified ETA.';
  }
}

function formatAge(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'recently';
  if (seconds < 60) return `${Math.round(seconds)} seconds`;
  return `${Math.floor(seconds / 60)} minute${Math.floor(seconds / 60) === 1 ? '' : 's'}`;
}

function parseTemporalMessage(message: string, pendingDate: string | null): { departureAt: string | null; dateOnly: string | null; label: string } {
  const text = message.trim().toLowerCase();
  const hasTomorrow = /\btomorrow\b/.test(text);
  const hasToday = /\btoday\b/.test(text);
  const hasTonight = /\btonight\b/.test(text);
  const explicitDate = hasTomorrow ? addLondonDays(1) : hasToday || hasTonight ? londonToday() : pendingDate;
  if (!explicitDate) return { departureAt: null, dateOnly: null, label: '' };

  const time = parseClock(text);
  const label = hasTomorrow ? 'tomorrow' : hasTonight ? 'tonight' : hasToday ? 'today' : 'then';
  if (!time) return { departureAt: null, dateOnly: explicitDate, label };
  return { departureAt: londonLocalToIso(explicitDate, time.hours, time.minutes), dateOnly: null, label };
}

function parseClock(text: string): { hours: number; minutes: number } | null {
  const match = text.match(/(?:\bat\s+|^)(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const meridiem = match[3]?.toLowerCase();
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'pm' && hours !== 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
  } else if (hours > 23) return null;
  return { hours, minutes };
}

function londonToday(): string { return getLondonServiceClock(new Date()).dateKey; }
function addLondonDays(days: number): string { return addLondonCalendarDays(londonToday(), days); }
function londonLocalToIso(date: string, hours: number, minutes: number): string {
  return new Date(londonServiceSecondsToEpochMs(date, hours * 3600 + minutes * 60)).toISOString();
}

function lastBotMessage(history: ChatHistoryRow[]): string {
  return [...history].reverse().find((row) => row.role === 'bot')?.text.toLowerCase() ?? '';
}

function looksLikeBarePlaceAnswer(message: string, history: ChatHistoryRow[], context: ConversationContext): boolean {
  const text = message.trim();
  if (!text || text.split(/\s+/).length > 8) return false;
  if (isGreeting(text) || isThanks(text) || isFareIntent(text) || isNextBusIntent(text) || isTransferIntent(text) || passengerFromMessage(text)) return false;
  if (/\b(today|tomorrow|tonight|\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i.test(text)) return false;
  const lastBot = lastBotMessage(history);
  return !context.to || !context.from || lastBot.includes('where are you heading') || lastBot.includes('travelling from');
}

function isTemporalFollowUp(message: string): boolean {
  return /\b(today|tomorrow|tonight)\b|\b(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i.test(message);
}

function isGreeting(message: string): boolean {
  return /^(hi|hello|hey|good morning|good afternoon|good evening)[!. ]*$/i.test(message.trim());
}
function isThanks(message: string): boolean {
  return /^(thanks|thank you|cheers|ty)[!. ]*$/i.test(message.trim());
}
function isSmallTalk(message: string): boolean {
  const text = message.trim();
  return /^(how are you|how are you doing|how r u|how's it going|hows it going|what's up|whats up|you good|are you okay|are you ok)[?.! ]*$/i.test(text)
    || /^(good|great|nice|cool|okay|ok|alright)[!. ]*$/i.test(text)
    || /^(who are you|what are you|what's your name|whats your name)[?.! ]*$/i.test(text);
}
function smallTalkReply(message: string): string {
  if (/\b(who are you|what are you|your name)\b/i.test(message)) {
    return 'I’m the UniBus Assistant. I can help you plan a Surrey bus journey, explain changes, check exact published fares and show verified live arrival estimates when the evidence qualifies.';
  }
  if (/^(good|great|nice|cool|okay|ok|alright)[!. ]*$/i.test(message.trim())) {
    return 'Great. Tell me where you want to go, or ask about the journey already in Plan.';
  }
  return 'I’m ready to help 🙂 Tell me where you want to go, or ask about a journey, fare, change point or next bus.';
}
function isJourneyIntent(message: string): boolean {
  return /\b(plan|journey|route|how do i get|how to get|go to|travel to|take me|get me)\b/i.test(message);
}
function isTransferIntent(message: string): boolean {
  return /\b(where do i change|where to change|change bus|transfer|connection)\b/i.test(message);
}
function isFareIntent(message: string): boolean {
  return /\b(fare|price|cost|ticket|how much|return|come back|back tonight|back later)\b/i.test(message);
}
function isNextBusIntent(message: string): boolean {
  return /\b(next bus|when is|eta|due)\b/i.test(message);
}

function response(reply: string, context: ConversationContext) {
  return NextResponse.json({ reply, context });
}
