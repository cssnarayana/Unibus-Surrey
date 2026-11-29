import {
  getOperatorRecord,
} from "./operatorRegistry";

export function getOperatorName(
  operatorRef: string,
): string {
  return getOperatorRecord(
    operatorRef,
  ).name;
}

export function getOperatorLabel(
  operatorRef: string,
): string {
  const record =
    getOperatorRecord(operatorRef);

  if (
    record.name.toUpperCase() ===
    record.operatorRef.toUpperCase()
  ) {
    return record.operatorRef;
  }

  return `${record.name} (${record.operatorRef})`;
}