/** Empirically validated Surrey deployment; not a claim of UK-wide validation. */
export const TRANSPORT_DEPLOYMENT = {
  bodsBoundingBox: '-0.95,51.05,0.05,51.52',
  // Preserve the exact point-in-time experiment's equirectangular projection.
  matcherReferenceLatitude: 51.25,
  validatedOperators: ['CLNB', 'COMT', 'CSLB', 'FALC', 'FTVA', 'METR', 'REPT', 'SCSO', 'SFGC', 'WBSV'],
} as const;
