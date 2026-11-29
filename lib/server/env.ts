const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

function readFirstConfigured(
  names: readonly string[],
): string | undefined {
  for (const name of names) {
    const value = process.env[name]?.trim();

    if (value) {
      return value;
    }
  }

  return undefined;
}

export function getBodsApiKey(): string | undefined {
  return readFirstConfigured([
    'BODS_API_KEY',
    'BODS_KEY',
  ]);
}

export function requireBodsApiKey(): string {
  const apiKey = getBodsApiKey();

  if (!apiKey) {
    throw new Error('BODS API key is not configured');
  }

  return apiKey;
}

export function getWeatherApiKey(): string | undefined {
  return readFirstConfigured([
    'WEATHER_API_KEY',
    'OPENWEATHER_API_KEY',
  ]);
}

export function getOrsApiKey(): string | undefined {
  return readFirstConfigured([
    'ORS_API_KEY',
  ]);
}

export function getGroqApiKey(): string | undefined {
  return readFirstConfigured([
    'GROQ_API_KEY',
  ]);
}

export function getGroqModel(): string {
  return (
    readFirstConfigured([
      'GROQ_MODEL',
    ]) ?? DEFAULT_GROQ_MODEL
  );
}

export type ServerEnvironmentReadiness = {
  bods: boolean;
  weather: boolean;
  ors: boolean;
  groq: boolean;
};

export function getServerEnvironmentReadiness():
  ServerEnvironmentReadiness {
  return {
    bods: Boolean(getBodsApiKey()),
    weather: Boolean(getWeatherApiKey()),
    ors: Boolean(getOrsApiKey()),
    groq: Boolean(getGroqApiKey()),
  };
}