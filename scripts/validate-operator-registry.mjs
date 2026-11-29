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
    if (!entry.isFile()) {
      continue;
    }

    if (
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
      const nextCharacter =
        source[index + 1];

      if (
        insideQuotes &&
        nextCharacter === '"'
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
      (character === "\n" ||
        character === "\r") &&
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

      const rowHasContent =
        currentRow.some(
          (value) =>
            value.trim().length > 0,
        );

      if (rowHasContent) {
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

if (
  !fs.existsSync(registryPath)
) {
  console.error(
    "Operator registry was not found:",
  );

  console.error(registryPath);

  console.error(
    "\nCreate data/reference/operator-registry.json first.",
  );

  process.exit(1);
}

const agencyPath = findFile(
  gtfsRoot,
  "agency.txt",
);

if (!agencyPath) {
  console.error(
    "Could not find agency.txt inside:",
  );

  console.error(gtfsRoot);

  console.error(
    "\nCheck that the GTFS files are stored under data/gtfs.",
  );

  process.exit(1);
}

const registry = JSON.parse(
  fs.readFileSync(
    registryPath,
    "utf8",
  ),
);

const agencies = parseCsv(
  fs.readFileSync(
    agencyPath,
    "utf8",
  ),
);

const agenciesById = new Map(
  agencies.map((agency) => [
    agency.agency_id,
    agency,
  ]),
);

let checked = 0;
let matched = 0;
let missing = 0;
let withoutMapping = 0;

console.log(
  `GTFS agency file: ${path.relative(
    projectRoot,
    agencyPath,
  )}`,
);

console.log(
  `GTFS agencies found: ${agencies.length}`,
);

console.log("");

for (const operator of registry) {
  if (!operator.gtfsAgencyId) {
    withoutMapping += 1;

    console.log(
      `[NO MAPPING] ${operator.operatorRef} — ${operator.name}`,
    );

    continue;
  }

  checked += 1;

  const agency =
    agenciesById.get(
      operator.gtfsAgencyId,
    );

  if (!agency) {
    missing += 1;

    console.log(
      `[MISSING] ${operator.operatorRef} — ${operator.gtfsAgencyId}`,
    );

    continue;
  }

  matched += 1;

  console.log(
    `[OK] ${operator.operatorRef} — ${operator.gtfsAgencyId} — ${agency.agency_name}`,
  );
}

console.log("");
console.log("Summary");
console.log(`Checked: ${checked}`);
console.log(`Matched: ${matched}`);
console.log(`Missing: ${missing}`);

console.log(
  `Without mapping: ${withoutMapping}`,
);

if (missing > 0) {
  console.log("");

  console.log(
    "Some configured GTFS agency IDs were not found.",
  );

  console.log(
    "Do not generate the timetable catalogue until these mappings are corrected.",
  );

  process.exitCode = 1;
}