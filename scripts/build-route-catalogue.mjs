import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();

const registryPath = path.join(
  projectRoot,
  "data",
  "reference",
  "operator-registry.json",
);

const gtfsRoot = path.join(
  projectRoot,
  "data",
  "gtfs",
);

const outputPath = path.join(
  projectRoot,
  "data",
  "derived",
  "route-catalogue.json",
);

function findFile(
  directory,
  targetFilename,
) {
  if (!fs.existsSync(directory)) {
    return undefined;
  }

  const entries = fs.readdirSync(
    directory,
    {
      withFileTypes: true,
    },
  );

  for (const entry of entries) {
    if (
      entry.isFile() &&
      entry.name.toLowerCase() ===
        targetFilename.toLowerCase()
    ) {
      return path.join(
        directory,
        entry.name,
      );
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const result = findFile(
      path.join(
        directory,
        entry.name,
      ),
      targetFilename,
    );

    if (result) {
      return result;
    }
  }

  return undefined;
}

function parseCsv(text) {
  const rows = [];

  let currentRow = [];
  let currentField = "";
  let insideQuotes = false;

  const source = text.replace(
    /^\uFEFF/,
    "",
  );

  for (
    let index = 0;
    index < source.length;
    index += 1
  ) {
    const character =
      source[index];

    if (character === '"') {
      if (
        insideQuotes &&
        source[index + 1] === '"'
      ) {
        currentField += '"';
        index += 1;
      } else {
        insideQuotes =
          !insideQuotes;
      }

      continue;
    }

    if (
      character === "," &&
      !insideQuotes
    ) {
      currentRow.push(
        currentField,
      );

      currentField = "";
      continue;
    }

    if (
      (
        character === "\n" ||
        character === "\r"
      ) &&
      !insideQuotes
    ) {
      if (
        character === "\r" &&
        source[index + 1] === "\n"
      ) {
        index += 1;
      }

      currentRow.push(
        currentField,
      );

      currentField = "";

      if (
        currentRow.some(
          (value) =>
            value.trim().length > 0,
        )
      ) {
        rows.push(currentRow);
      }

      currentRow = [];
      continue;
    }

    currentField += character;
  }

  if (
    currentField.length > 0 ||
    currentRow.length > 0
  ) {
    currentRow.push(
      currentField,
    );

    rows.push(currentRow);
  }

  if (rows.length === 0) {
    return [];
  }

  const headers = rows[0].map(
    (header) =>
      header.trim(),
  );

  return rows
    .slice(1)
    .map((values) => {
      return Object.fromEntries(
        headers.map(
          (header, index) => [
            header,
            values[index] ?? "",
          ],
        ),
      );
    });
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

if (
  !fs.existsSync(registryPath)
) {
  console.error(
    `Operator registry not found: ${registryPath}`,
  );

  process.exit(1);
}

const routesPath = findFile(
  gtfsRoot,
  "routes.txt",
);

if (!routesPath) {
  console.error(
    `Could not find routes.txt under ${gtfsRoot}`,
  );

  process.exit(1);
}

const registry = JSON.parse(
  fs.readFileSync(
    registryPath,
    "utf8",
  ),
);

const gtfsRoutes = parseCsv(
  fs.readFileSync(
    routesPath,
    "utf8",
  ),
);

const operatorsByAgencyId =
  new Map();

for (const operator of registry) {
  if (!operator.gtfsAgencyId) {
    continue;
  }

  operatorsByAgencyId.set(
    operator.gtfsAgencyId,
    operator,
  );
}

const routes = [];

for (const route of gtfsRoutes) {
  const agencyId =
    cleanText(route.agency_id);

  const operator =
    operatorsByAgencyId.get(
      agencyId,
    );

  if (!operator) {
    continue;
  }

  const routeTypeNumber =
    Number.parseInt(
      route.route_type,
      10,
    );

  routes.push({
    operatorRef:
      operator.operatorRef,

    operatorName:
      operator.name,

    agencyId,

    routeId:
      cleanText(route.route_id),

    routeShortName:
      cleanText(
        route.route_short_name,
      ),

    routeLongName:
      cleanText(
        route.route_long_name,
      ),

    routeDescription:
      cleanText(
        route.route_desc,
      ),

    routeType:
      Number.isFinite(
        routeTypeNumber,
      )
        ? routeTypeNumber
        : undefined,

    routeColour:
      cleanText(
        route.route_color,
      ),

    routeTextColour:
      cleanText(
        route.route_text_color,
      ),
  });
}

routes.sort(
  (first, second) => {
    const operatorComparison =
      first.operatorName.localeCompare(
        second.operatorName,
      );

    if (
      operatorComparison !== 0
    ) {
      return operatorComparison;
    }

    const routeComparison =
      first.routeShortName.localeCompare(
        second.routeShortName,
        undefined,
        {
          numeric: true,
        },
      );

    if (
      routeComparison !== 0
    ) {
      return routeComparison;
    }

    return first.routeLongName.localeCompare(
      second.routeLongName,
    );
  },
);

const routeCountsByOperator =
  Object.fromEntries(
    registry.map(
      (operator) => [
        operator.operatorRef,
        routes.filter(
          (route) =>
            route.operatorRef ===
            operator.operatorRef,
        ).length,
      ],
    ),
  );

const output = {
  generatedAt:
    new Date().toISOString(),

  sourceFile:
    path.relative(
      projectRoot,
      routesPath,
    ),

  summary: {
    totalGtfsRoutes:
      gtfsRoutes.length,

    registeredAgencyCount:
      operatorsByAgencyId.size,

    matchedRouteCount:
      routes.length,

    routeCountsByOperator,
  },

  routes,
};

fs.mkdirSync(
  path.dirname(outputPath),
  {
    recursive: true,
  },
);

fs.writeFileSync(
  outputPath,
  `${JSON.stringify(
    output,
    null,
    2,
  )}\n`,
  "utf8",
);

console.log(
  `GTFS routes read: ${gtfsRoutes.length}`,
);

console.log(
  `Registered agencies: ${operatorsByAgencyId.size}`,
);

console.log(
  `Matched routes: ${routes.length}`,
);

console.log(
  `Catalogue written to: ${path.relative(
    projectRoot,
    outputPath,
  )}`,
);

console.log("");
console.log(
  "Routes by operator:",
);

for (
  const [
    operatorRef,
    count,
  ] of Object.entries(
    routeCountsByOperator,
  )
) {
  if (count === 0) {
    continue;
  }

  console.log(
    `  ${operatorRef}: ${count}`,
  );
}