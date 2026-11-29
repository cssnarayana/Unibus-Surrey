import operatorRegistryData from "@/data/reference/operator-registry.json";

export interface OperatorRecord {
  operatorRef: string;
  name: string;
  gtfsAgencyId?: string;
}

const OPERATORS = new Map<string, OperatorRecord>(
  (operatorRegistryData as OperatorRecord[]).map(
    (operator) => [
      operator.operatorRef.toUpperCase(),
      operator,
    ],
  ),
);

export function getOperatorRecord(
  operatorRef: string,
): OperatorRecord {
  const normalisedRef =
    operatorRef.trim().toUpperCase();

  return (
    OPERATORS.get(normalisedRef) ?? {
      operatorRef:
        normalisedRef || operatorRef,
      name:
        normalisedRef || operatorRef,
    }
  );
}

export function getGtfsAgencyId(
  operatorRef: string,
): string | undefined {
  return getOperatorRecord(
    operatorRef,
  ).gtfsAgencyId;
}

export function getRegisteredOperators():
  OperatorRecord[] {
  return Array.from(
    OPERATORS.values(),
  );
}