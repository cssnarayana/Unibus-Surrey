import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

const indexPath = path.join(
  root,
  "public",
  "data",
  "routes",
  "surrey-routes-index.json",
);

const outputDir = path.join(
  root,
  "public",
  "data",
  "routes",
  "generated",
);

function routeSlug(route) {
  return String(route)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

if (!fs.existsSync(indexPath)) {
  throw new Error(`Missing route index: ${indexPath}`);
}

fs.mkdirSync(outputDir, { recursive: true });

const index = readJson(indexPath);
const generatedAt = new Date().toISOString();

const manifest = {
  schemaVersion: 1,
  product: "UniBus UK",
  phase: "Surrey multi-route pilot",
  generatedAt,
  sourceIndex: "/data/routes/surrey-routes-index.json",
  note: "Generated route scaffold. Official stops, ATCO codes, coordinates and timetable data will be added in later extraction steps.",
  routes: [],
};

for (const route of index.routes) {
  const id = routeSlug(route.route);
  const fileName = `route-${id}.json`;
  const filePath = path.join(outputDir, fileName);

  let routeData;

  if (fs.existsSync(filePath)) {
    routeData = readJson(filePath);
  } else {
    const isRouteOne = route.route === "1";

    routeData = {
      schemaVersion: 1,
      route: route.route,
      nightRoute: route.nightRoute ?? null,
      operator: route.operator,
      area: route.area,
      status: route.status,
      dataStatus: isRouteOne
        ? "seeded-from-current-mvp"
        : "awaiting-official-extraction",
      priority: route.priority,
      notes: route.notes,
      sources: {
        timetable: "BODS / Stagecoach TransXChange - to be extracted",
        liveVehicles: "BODS SIRI-VM / existing Stagecoach feed - to be filtered by route",
        stops: "NaPTAN ATCO stop coordinates - to be matched",
        mapLine: isRouteOne ? "/data/route1.geojson" : "to-be-generated",
      },
      directions: [],
      stops: [],
      map: {
        type: isRouteOne ? "existing-geojson" : "pending",
        geoJsonPath: isRouteOne ? "/data/route1.geojson" : null,
      },
      createdAt: generatedAt,
      updatedAt: generatedAt,
    };
  }

  writeJson(filePath, routeData);

  manifest.routes.push({
    route: route.route,
    nightRoute: route.nightRoute ?? null,
    operator: route.operator,
    area: route.area,
    status: route.status,
    dataStatus: routeData.dataStatus,
    file: `/data/routes/generated/${fileName}`,
  });
}

writeJson(
  path.join(outputDir, "route-data-manifest.json"),
  manifest,
);

console.log("");
console.log("Generated Surrey route data scaffold:");
console.log(`- ${manifest.routes.length} route files`);
console.log(`- ${path.join(outputDir, "route-data-manifest.json")}`);
console.log("");
