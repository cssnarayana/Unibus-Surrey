export function blockDevelopmentOnlyRouteInProduction():
  Response | null {
  if (process.env.NODE_ENV !== 'production') {
    return null;
  }

  return new Response(null, {
    status: 404,
    headers: {
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}