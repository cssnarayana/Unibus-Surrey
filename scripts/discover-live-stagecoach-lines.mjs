import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const envPath = path.join(root, ".env.local");
const configPath = path.join(root, "lib", "route1", "config.ts");
const outputPath = path.join(
  root,
  "public",
  "data",
  "routes",
  "generated",
  "live-stagecoach-lines.json",
);

const BODS_URL = "https://data.bus-data.dft.gov.uk/api/v1/datafeed/";

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;

    const key = match[1];
    let value = match[2].trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function readOperatorRef() {
  const text = fs.readFileSync(configPath, "utf8");
  const match = text.match(/operatorRef\s*:\s*['"`]([^'"`]+)['"`]/);

  if (!match) {
    throw new Error("Could not find operatorRef in lib/route1/config.ts");
  }

  return match[1];
}

function readTag(block, tagName) {
  const match = block.match(
    new RegExp(`<[^:>]*:?${tagName}[^>]*>([\\s\\S]*?)<\\/[^:>]*:?${tagName}>`, "i"),
  );

  return match ? clean(match[1]) : null;
}

function clean(value) {
  return String(value ?? "")
    .replace(/<!\[CDATA\[/g, "")
    .replace(/\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function parseVehicleActivities(xml) {
  const matches = xml.match(/<[^:>]*:?VehicleActivity[\s\S]*?<\/[^:>]*:?VehicleActivity>/gi) ?? [];

  return matches
    .map((block) => {
      const lat = Number(readTag(block, "Latitude"));
      const lon = Number(readTag(block, "Longitude"));

      return {
        vehicleRef: readTag(block, "VehicleRef"),
        operatorRef: readTag(block, "OperatorRef"),
        lineRef: readTag(block, "LineRef"),
        publishedLineName: readTag(block, "PublishedLineName"),
        destinationName: readTag(block, "DestinationName"),
        directionRef: readTag(block, "DirectionRef"),
        recordedAt: readTag(block, "RecordedAtTime"),
        lat,
        lon,
      };
    })
    .filter((bus) => Number.isFinite(bus.lat) && Number.isFinite(bus.lon));
}

function isInsideSurreySeedArea(bus) {
  return (
    bus.lat >= 51.05 &&
    bus.lat <= 51.45 &&
    bus.lon >= -0.9 &&
    bus.lon <= -0.05
  );
}

function normaliseLineLabel(bus) {
  return (
    bus.publishedLineName ||
    bus.lineRef ||
    "unknown"
  ).toString().trim();
}

function groupByLine(buses) {
  const map = new Map();

  for (const bus of buses) {
    const line = normaliseLineLabel(bus);

    if (!map.has(line)) {
      map.set(line, {
        line,
        vehicleCount: 0,
        lineRefs: new Set(),
        publishedLineNames: new Set(),
        destinations: new Set(),
        directionRefs: new Set(),
        samples: [],
      });
    }

    const item = map.get(line);
    item.vehicleCount += 1;

    if (bus.lineRef) item.lineRefs.add(bus.lineRef);
    if (bus.publishedLineName) item.publishedLineNames.add(bus.publishedLineName);
    if (bus.destinationName) item.destinations.add(bus.destinationName);
    if (bus.directionRef) item.directionRefs.add(bus.directionRef);

    if (item.samples.length < 5) {
      item.samples.push({
        vehicleRef: bus.vehicleRef,
        lineRef: bus.lineRef,
        publishedLineName: bus.publishedLineName,
        destinationName: bus.destinationName,
        directionRef: bus.directionRef,
        recordedAt: bus.recordedAt,
        lat: bus.lat,
        lon: bus.lon,
      });
    }
  }

  return [...map.values()]
    .map((item) => ({
      line: item.line,
      vehicleCount: item.vehicleCount,
      lineRefs: [...item.lineRefs].sort(),
      publishedLineNames: [...item.publishedLineNames].sort(),
      destinations: [...item.destinations].sort(),
      directionRefs: [...item.directionRefs].sort(),
      samples: item.samples,
    }))
    .sort((a, b) => {
      const aNum = Number(a.line);
      const bNum = Number(b.line);

      if (Number.isFinite(aNum) && Number.isFinite(bNum)) {
        return aNum - bNum;
      }

      return a.line.localeCompare(b.line);
    });
}

loadEnvFile(envPath);

const apiKey = process.env.BODS_API_KEY ?? process.env.BODS_KEY;

if (!apiKey) {
  throw new Error("Missing BODS_API_KEY or BODS_KEY in .env.local");
}

const operatorRef = readOperatorRef();

const url = new URL(BODS_URL);
url.searchParams.set("api_key", apiKey);
url.searchParams.set("operatorRef", operatorRef);

console.log("");
console.log("Fetching BODS live operator feed...");
console.log(`OperatorRef: ${operatorRef}`);
console.log("API key: loaded but hidden");
console.log("");

const response = await fetch(url.toString(), {
  cache: "no-store",
  headers: {
    Accept: "application/xml,text/xml,*/*",
  },
});

if (!response.ok) {
  throw new Error(`BODS returned ${response.status}`);
}

const xml = await response.text();
const allBuses = parseVehicleActivities(xml);
const surreySeedBuses = allBuses.filter(isInsideSurreySeedArea);
const lines = groupByLine(surreySeedBuses);

const payload = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  operatorRef,
  source: "BODS live vehicle feed",
  note: "Live route discovery only. This shows active lines currently visible in the operator feed inside the Surrey seed area. Stop sequences and ATCO codes require timetable/NaPTAN extraction next.",
  bounds: {
    minLat: 51.05,
    maxLat: 51.45,
    minLon: -0.9,
    maxLon: -0.05,
  },
  rawVehicleCount: allBuses.length,
  surreySeedVehicleCount: surreySeedBuses.length,
  routeLineCount: lines.length,
  lines,
};

fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

console.log(`Raw vehicles: ${allBuses.length}`);
console.log(`Surrey seed vehicles: ${surreySeedBuses.length}`);
console.log(`Lines found: ${lines.length}`);
console.log("");
console.log(`Saved: ${outputPath}`);
console.log("");
console.table(
  lines.map((line) => ({
    line: line.line,
    vehicles: line.vehicleCount,
    destinations: line.destinations.slice(0, 3).join(" | "),
  })),
);
