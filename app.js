
"use strict";

// ============================================
// CUSTOMS DESCRIPTION GENERATOR
// COMPLETE UPDATED VERSION
// ============================================

const $ = id => document.getElementById(id);

const REFERENCE_FILE = "./reference.xlsx";

const PACKING_TEXT =
  "All the materials are packed in a carton box with bubbled wrap cover";

const DEFAULT_MANUFACTURE_DETAILS =
  "DMart - Hyderguda, Sudheer Tapani Towers, Hyderguda-Basheerbagh Rd, Old MLA Quarters, King Koti, Himayatnagar, Hyderguda, Hyderabad, Telangana 500029";

const SELF_MADE_DETAILS =
  "Self-made by the shipper @ his / her residence in INDIA .";

const PDF_WORKER =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

let referenceRecords = [];
let customsRows = [];
let referenceLoadPromise = null;

// ============================================
// INITIALIZATION
// ============================================

function initialize() {
  $("extractBtn").addEventListener("click", processInvoice);
  $("downloadExcelBtn").addEventListener("click", downloadExcel);

  $("invoiceFile").addEventListener("change", () => {
    const file = $("invoiceFile").files[0];

    setStatus(
      file ? "Selected: " + file.name : "Please select a PDF."
    );
  });

  $("downloadExcelBtn").disabled = true;

  referenceLoadPromise = loadReferenceWorkbookFromGitHub();
}

function setStatus(message) {
  const status = $("fileStatus");
  if (status) status.textContent = message;
}

document.addEventListener("DOMContentLoaded", initialize);

// ============================================
// PROCESS INVOICE
// ============================================

async function processInvoice() {
  const file = $("invoiceFile").files[0];

  if (!file) {
    setStatus("Please select a PDF invoice first.");
    return;
  }

  if (!file.name.toLowerCase().endsWith(".pdf")) {
    setStatus("Please select a PDF file.");
    return;
  }

  if (!window.pdfjsLib) {
    setStatus("PDF reader failed to load. Check your internet connection.");
    return;
  }

  const button = $("extractBtn");

  button.disabled = true;
  button.textContent = "Processing...";

  try {
    if (referenceLoadPromise) {
      await referenceLoadPromise;
    }

    await extractInvoice(file);

  } catch (error) {
    console.error(error);
    setStatus("Error: " + error.message);

  } finally {
    button.disabled = false;
    button.textContent = "Generate Customs Description";
  }
}

// ============================================
// PDF EXTRACTION
// ============================================

async function extractInvoice(file) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;

  setStatus("Reading invoice PDF...");

  const buffer = await file.arrayBuffer();

  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(buffer)
  }).promise;

  const allItems = [];

  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    setStatus("Reading page " + pageNo + " of " + pdf.numPages);

    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();

    content.items.forEach(item => {
      if (item.str && item.str.trim()) {
        allItems.push({
          text: item.str.trim(),
          x: item.transform[4],
          y: item.transform[5],
          width: item.width || 0,
          height: item.height || 0,
          page: pageNo
        });
      }
    });
  }

  if (!allItems.length) {
    throw new Error(
      "No selectable text found. Scanned PDFs need OCR."
    );
  }

  // First attempt: extract product and manufacturer
  // from their respective invoice columns.
  let results = extractRowsWithManufacturerColumn(allItems);

  // Second attempt: extract products from reconstructed text.
  if (!results.length) {
    const lines = reconstructLines(allItems);
    results = extractRowsByText(lines);
  }

  // Third attempt: positional extraction.
  if (!results.length) {
    results = extractRowsByPosition(allItems);
  }

  results = removeDuplicateItems(results);

  if (!results.length) {
    throw new Error(
      "Could not identify invoice product descriptions."
    );
  }

  generateDescriptions(results);

  const invoiceManufacturerCount = results.filter(
    item => item.manufacturerDetails
  ).length;

  setStatus(
    "Completed. " +
    results.length +
    " unique invoice products processed. " +
    invoiceManufacturerCount +
    " product manufacturer detail(s) extracted from invoice."
  );
}

// ============================================
// NORMALIZE TEXT FOR HEADING DETECTION
// ============================================

function normalizeHeading(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function isCountryHeading(value) {
  const text = normalizeHeading(value);

  return (
    text === "country" ||
    text === "countryoforigin" ||
    text === "origin"
  );
}

function isDescriptionHeading(value) {
  const text = normalizeHeading(value);

  return (
    text.includes("descriptionofgoods") ||
    text.includes("descriptionofitems") ||
    text === "description" ||
    text === "goodsdescription" ||
    text === "itemdescription"
  );
}

function isManufacturerHeading(value) {
  const text = normalizeHeading(value);

  return (
    text.includes("manufacturer") ||
    text.includes("manufacturerdetails") ||
    text.includes("mfgdetails")
  );
}

// ============================================
// RECONSTRUCT PDF LINES
// ============================================

function groupPdfLines(items) {
  const groups = [];

  items
    .slice()
    .sort((a, b) => {
      if (Math.abs(a.y - b.y) > 3) {
        return b.y - a.y;
      }

      return a.x - b.x;
    })
    .forEach(item => {
      let group = groups.find(
        g => Math.abs(g.y - item.y) <= 3
      );

      if (!group) {
        group = {
          y: item.y,
          items: []
        };

        groups.push(group);
      }

      group.items.push(item);
    });

  return groups
    .sort((a, b) => b.y - a.y)
    .map(group => ({
      y: group.y,
      items: group.items.sort((a, b) => a.x - b.x),
      text: group.items
        .sort((a, b) => a.x - b.x)
        .map(item => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
    }));
}

function reconstructLines(items) {
  const pages = [...new Set(items.map(item => item.page))];
  const output = [];

  pages.forEach(pageNo => {
    const pageItems = items.filter(
      item => item.page === pageNo
    );

    groupPdfLines(pageItems).forEach(group => {
      if (group.text) output.push(group.text);
    });
  });

  return output;
}

// ============================================
// FIND TABLE HEADINGS
// ============================================

function findTableHeadings(pageItems) {
  const lines = groupPdfLines(pageItems);

  let descriptionLine = null;
  let manufacturerLine = null;
  let countryLine = null;

  for (const line of lines) {
    if (!descriptionLine && isDescriptionHeading(line.text)) {
      descriptionLine = line;
    }

    if (!manufacturerLine && isManufacturerHeading(line.text)) {
      manufacturerLine = line;
    }

    if (!countryLine && isCountryHeading(line.text)) {
      countryLine = line;
    }
  }

  // Sometimes MANUFACTURER NAME and AND ADDRESS
  // are printed on separate PDF lines.
  if (manufacturerLine) {
    const nearby = lines.filter(line =>
      Math.abs(line.y - manufacturerLine.y) <= 35 &&
      (
        normalizeHeading(line.text).includes("manufacturer") ||
        normalizeHeading(line.text).includes("andaddress") ||
        normalizeHeading(line.text).includes("address")
      )
    );

    if (nearby.length) {
      manufacturerLine = {
        y: Math.max(...nearby.map(line => line.y)),
        items: nearby.flatMap(line => line.items),
        text: nearby.map(line => line.text).join(" ")
      };
    }
  }

  return {
    lines,
    descriptionLine,
    manufacturerLine,
    countryLine
  };
}

// ============================================
// FIND COLUMN START POSITIONS
// ============================================

function findColumnPositions(headings, pageItems) {
  const {
    descriptionLine,
    manufacturerLine,
    countryLine
  } = headings;

  if (!descriptionLine || !manufacturerLine) {
    return null;
  }

  const descriptionX = Math.min(
    ...descriptionLine.items.map(item => item.x)
  );

  const manufacturerWords = manufacturerLine.items.filter(item => {
    const text = normalizeHeading(item.text);

    return (
      text.includes("manufacturer") ||
      text === "name" ||
      text.includes("address") ||
      text === "and"
    );
  });

  const manufacturerX = manufacturerWords.length
    ? Math.min(...manufacturerWords.map(item => item.x))
    : Math.min(...manufacturerLine.items.map(item => item.x));

  let countryX = Infinity;

  if (countryLine) {
    countryX = Math.min(
      ...countryLine.items.map(item => item.x)
    );
  }

  // If country heading is missing, use the page's
  // rightmost text boundary.
  if (!Number.isFinite(countryX) || countryX <= manufacturerX) {
    countryX = Math.max(
      ...pageItems.map(item => item.x + (item.width || 0))
    ) + 5;
  }

  if (
    descriptionX >= manufacturerX ||
    manufacturerX >= countryX
  ) {
    return null;
  }

  return {
    descriptionX,
    manufacturerX,
    countryX,
    headerY: Math.max(
      descriptionLine.y,
      manufacturerLine.y,
      countryLine ? countryLine.y : 0
    )
  };
}

// ============================================
// FIND PRODUCT ROW ANCHORS
// ============================================

function findProductAnchors(pageItems, positions) {
  const { headerY } = positions;

  // First preference: HS code values.
  let anchors = pageItems.filter(item =>
    item.y < headerY - 5 &&
    /^\d{8,10}$/.test(item.text.replace(/\s/g, "")) &&
    item.x >= positions.manufacturerX - 5
  );

  // Second preference: serial numbers in the first column.
  if (!anchors.length) {
    anchors = pageItems.filter(item =>
      item.y < headerY - 5 &&
      item.x < positions.descriptionX &&
      /^\d{1,3}$/.test(item.text.trim())
    );
  }

  anchors.sort((a, b) => b.y - a.y);

  const unique = [];

  anchors.forEach(anchor => {
    const exists = unique.some(existing =>
      Math.abs(existing.y - anchor.y) <= 3
    );

    if (!exists) unique.push(anchor);
  });

  return unique;
}

// ============================================
// EXTRACT PRODUCT AND MANUFACTURER COLUMNS
// ============================================

function extractRowsWithManufacturerColumn(items) {
  const results = [];

  const pages = [...new Set(items.map(item => item.page))];

  pages.forEach(pageNo => {
    const pageItems = items.filter(
      item => item.page === pageNo
    );

    const headings = findTableHeadings(pageItems);

    if (
      !headings.descriptionLine ||
      !headings.manufacturerLine
    ) {
      return;
    }

    const positions = findColumnPositions(
      headings,
      pageItems
    );

    if (!positions) return;

    const anchors = findProductAnchors(
      pageItems,
      positions
    );

    if (!anchors.length) return;

    anchors.forEach((anchor, index) => {
      const previous = anchors[index - 1];
      const next = anchors[index + 1];

      // Rows are separated by the midpoint between
      // adjacent product anchors.
      const upperBoundary = previous
        ? (previous.y + anchor.y) / 2
        : positions.headerY - 3;

      const lowerBoundary = next
        ? (anchor.y + next.y) / 2
        : anchor.y - (
            previous
              ? Math.abs(previous.y - anchor.y) / 2
              : 35
          );

      const rowItems = pageItems.filter(item =>
        item.y <= upperBoundary &&
        item.y >= lowerBoundary
      );

      const descriptionItems = rowItems.filter(item =>
        item.x >= positions.descriptionX - 2 &&
        item.x < positions.manufacturerX - 2
      );

      const manufacturerItems = rowItems.filter(item =>
        item.x >= positions.manufacturerX - 2 &&
        item.x < positions.countryX - 2
      );

      const description = cleanDescription(
        combinePdfColumn(descriptionItems)
      );

      const manufacturerDetails = cleanManufacturerText(
        combinePdfColumn(manufacturerItems)
      );

      if (!description) return;

      // Reject values that look like column headings.
      if (
        isDescriptionHeading(description) ||
        isManufacturerHeading(description)
      ) {
        return;
      }

      results.push({
        description,
        manufacturerDetails
      });
    });
  });

  return results;
}

// ============================================
// COMBINE TEXT FROM A PDF COLUMN
// ============================================

function combinePdfColumn(items) {
  const lines = groupPdfLines(items);

  return lines
    .map(line => line.items
      .map(item => item.text)
      .join(" ")
    )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

// ============================================
// CLEAN MANUFACTURER TEXT
// ============================================

function cleanManufacturerText(value) {
  return String(value || "")
    .replace(/MANUFACTURER\s*/gi, "")
    .replace(/AND\s+ADDRESS\s*/gi, "")
    .replace(/MANUFACTURER\s+NAME/gi, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,:;-]+|[\s,:;-]+$/g, "")
    .trim();
}

// ============================================
// FALLBACK: EXTRACT MANUFACTURER SECTION
// ============================================

function extractManufacturerSection(lines) {
  const collected = [];

  let started = false;

  const stopPatterns = [
    /description\s+of\s+(goods|items)/i,
    /consignee/i,
    /shipper/i,
    /buyer/i,
    /invoice\s*(no|number|date)/i,
    /total\s+(amount|quantity)/i,
    /terms\s+and\s+conditions/i,
    /declaration/i
  ];

  for (const rawLine of lines) {
    const line = String(rawLine || "").trim();

    if (!line) continue;

    if (
      /manufacturer\s*(name)?\s*(and|&)?\s*address/i.test(line) ||
      /manufacturer\s+details/i.test(line)
    ) {
      started = true;

      const inline = line.replace(
        /.*manufacturer\s*(name)?\s*(and|&)?\s*address\s*[:\-]?\s*/i,
        ""
      ).trim();

      if (inline) collected.push(inline);

      continue;
    }

    if (!started) continue;

    if (stopPatterns.some(pattern => pattern.test(line))) {
      break;
    }

    if (collected.length >= 8) break;

    collected.push(line);
  }

  return cleanManufacturerText(collected.join(", "));
}

// ============================================
// FALLBACK: EXTRACT PRODUCTS FROM TEXT
// ============================================

function extractRowsByText(lines) {
  const results = [];

  const unitPattern =
    "PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ";

  const countryPattern =
    "IN|IND|INDIA|US|USA|GB|UK";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
      .replace(/\s+/g, " ")
      .trim();

    const hsMatch = line.match(/\b\d{8,10}\b/);

    if (!hsMatch) continue;

    const prefix = line.substring(0, hsMatch.index).trim();

    const startMatch = prefix.match(
      new RegExp(
        "^\\d+\\s+\\d+\\s+(" +
        unitPattern +
        ")\\s+(.+)$",
        "i"
      )
    );

    if (!startMatch) continue;

    let description = startMatch[2];

    const countryMatch = line.match(
      new RegExp("\\b(" + countryPattern + ")\\b", "i")
    );

    if (countryMatch) {
      const position = description.toUpperCase()
        .indexOf(countryMatch[0].toUpperCase());

      if (position >= 0) {
        description = description.substring(0, position);
      }
    }

    description = cleanDescription(description);

    if (!description) continue;

    const nextLine = lines[i + 1] || "";

    if (
      nextLine &&
      !/\b\d{8,10}\b/.test(nextLine) &&
      !/^\s*\d+\s+\d+\s+/i.test(nextLine) &&
      !/TOTAL|SUBTOTAL|INVOICE TOTAL/i.test(nextLine) &&
      !/MANUFACTURER/i.test(nextLine) &&
      nextLine.length < 150
    ) {
      description += " " + nextLine;
    }

    results.push({
      description: cleanDescription(description),
      manufacturerDetails: ""
    });
  }

  return results;
}

// ============================================
// FALLBACK: POSITION BASED PRODUCT EXTRACTION
// ============================================

function extractRowsByPosition(items) {
  const results = [];

  const hsItems = items.filter(item =>
    /^\d{8,10}$/.test(item.text.replace(/\D/g, ""))
  );

  hsItems.forEach(hsItem => {
    const sameLine = items.filter(item =>
      item.page === hsItem.page &&
      Math.abs(item.y - hsItem.y) <= 3
    );

    const unitItem = sameLine.find(item =>
      /^(PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ)$/i.test(
        item.text.trim()
      )
    );

    if (!unitItem) return;

    const descriptionParts = sameLine
      .filter(item =>
        item.x > unitItem.x &&
        item.x < hsItem.x
      )
      .sort((a, b) => a.x - b.x)
      .map(item => item.text);

    const description = cleanDescription(
      descriptionParts.join(" ")
    );

    if (description) {
      results.push({
        description,
        manufacturerDetails: ""
      });
    }
  });

  return results;
}

// ============================================
// CLEAN DESCRIPTION
// ============================================

function cleanDescription(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/^DESCRIPTION\s+OF\s+GOODS\s*/i, "")
    .replace(/^DESCRIPTION\s+OF\s+ITEMS\s*/i, "")
    .replace(/^ITEM\s+DESCRIPTION\s*/i, "")
    .trim();
}

// ============================================
// NORMALIZE PRODUCT TEXT
// ============================================

function normalizeProductText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(
      /\b(the|and|of|for|with|in|to|a|an)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
}

// ============================================
// REMOVE DUPLICATE PRODUCTS
// ============================================

function removeDuplicateItems(items) {
  const seen = new Map();

  items.forEach(item => {
    const key = normalizeProductText(item.description);

    if (!key) return;

    if (!seen.has(key)) {
      seen.set(key, {
        ...item
      });

    } else {
      const existing = seen.get(key);

      if (
        !existing.manufacturerDetails &&
        item.manufacturerDetails
      ) {
        existing.manufacturerDetails =
          item.manufacturerDetails;
      }
    }
  });

  return Array.from(seen.values());
}

// ============================================
// HOMEMADE DETECTION
// ============================================

function isHomemadeProduct(description) {
  return /\bhome[\s-]*made\b/i.test(
    String(description || "")
  );
}

// ============================================
// REFERENCE MATCHING
// ============================================

function tokenSet(value) {
  return new Set(
    normalizeProductText(value)
      .split(" ")
      .filter(word => word.length > 1)
  );
}

function similarityScore(a, b) {
  const aa = tokenSet(a);
  const bb = tokenSet(b);

  if (!aa.size || !bb.size) return 0;

  let common = 0;

  aa.forEach(word => {
    if (bb.has(word)) common++;
  });

  return (2 * common) / (aa.size + bb.size);
}

function findReferenceRecord(description) {
  const target = normalizeProductText(description);

  let best = null;
  let bestScore = 0;

  referenceRecords.forEach(record => {
    const source = normalizeProductText(record.description);

    if (!source) return;

    let score = 0;

    if (source === target) {
      score = 1;

    } else if (
      source.includes(target) ||
      target.includes(source)
    ) {
      score = Math.min(
        0.96,
        0.78 +
        (
          Math.min(source.length, target.length) /
          Math.max(source.length, target.length)
        ) * 0.18
      );

    } else {
      score = similarityScore(target, source);
    }

    if (score > bestScore) {
      bestScore = score;
      best = record;
    }
  });

  return bestScore >= 0.42 ? best : null;
}

// ============================================
// REFERENCE EXCEL HEADER DETECTION
// ============================================

function findHeader(headers, alternatives) {
  const normalized = headers.map(normalizeProductText);

  for (const alt of alternatives) {
    const index = normalized.indexOf(
      normalizeProductText(alt)
    );

    if (index >= 0) return index;
  }

  return -1;
}

// ============================================
// LOAD REFERENCE EXCEL FROM GITHUB
// ============================================

async function loadReferenceWorkbookFromGitHub() {
  try {
    if (!window.XLSX) {
      throw new Error("Excel reader did not load.");
    }

    setStatus("Loading reference database from GitHub...");

    const response = await fetch(
      REFERENCE_FILE + "?v=" + Date.now(),
      { cache: "no-store" }
    );

    if (!response.ok) {
      throw new Error(
        "reference.xlsx not found in GitHub repository root."
      );
    }

    const buffer = await response.arrayBuffer();

    const workbook = XLSX.read(buffer, {
      type: "array",
      sheetRows: 40000
    });

    const sheet =
      workbook.Sheets[workbook.SheetNames[0]];

    if (!sheet) {
      throw new Error("No worksheet found.");
    }

    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      defval: "",
      raw: false
    });

    if (!rows.length) {
      throw new Error("Reference worksheet is empty.");
    }

    const headers = rows[0].map(value =>
      String(value || "").trim()
    );

    const descIndex = findHeader(headers, [
      "Description of Items",
      "Description of Item",
      "Description",
      "Product Description",
      "Item Description"
    ]);

    const endUseIndex = findHeader(headers, [
      "End Use",
      "Enduse",
      "Use"
    ]);

    const compositionIndex = findHeader(headers, [
      "Product Composition",
      "Composition",
      "Material Composition"
    ]);

    const manufactureIndex = findHeader(headers, [
      "Manufacture Details",
      "Manufacturer Details",
      "Manufacturer",
      "Mfg Details",
      "Mfg Address"
    ]);

    if (descIndex < 0) {
      throw new Error(
        "Description of Items column not found."
      );
    }

    const unique = new Map();

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];

      const description = String(
        row[descIndex] || ""
      ).trim();

      if (!description) continue;

      const key = normalizeProductText(description);

      if (!key) continue;

      const record = {
        description,

        endUse: endUseIndex >= 0
          ? String(row[endUseIndex] || "").trim()
          : "",

        composition: compositionIndex >= 0
          ? String(row[compositionIndex] || "").trim()
          : "",

        address: manufactureIndex >= 0
          ? String(row[manufactureIndex] || "").trim()
          : ""
      };

      const existing = unique.get(key);

      if (!existing) {
        unique.set(key, record);

      } else {
        if (!existing.endUse) {
          existing.endUse = record.endUse;
        }

        if (!existing.composition) {
          existing.composition = record.composition;
        }

        if (!existing.address) {
          existing.address = record.address;
        }
      }
    }

    referenceRecords = Array.from(unique.values());

    if (!referenceRecords.length) {
      throw new Error("No reference products found.");
    }

    setStatus(
      "Reference database loaded successfully (" +
      referenceRecords.length +
      " products). Upload your invoice."
    );

  } catch (error) {
    referenceRecords = [];

    console.error(error);

    setStatus(
      "Reference database error: " + error.message
    );
  }
}

// ============================================
// GENERATE FIVE COLUMN OUTPUT
// ============================================

function generateDescriptions(invoiceItems) {
  customsRows = removeDuplicateItems(invoiceItems).map(item => {

    const match = findReferenceRecord(item.description);

    let manufacturerDetails = "";

    // PRIORITY 1: Homemade product.
    if (isHomemadeProduct(item.description)) {
      manufacturerDetails = SELF_MADE_DETAILS;
    }

    // PRIORITY 2: Manufacturer details from invoice.
    else if (
      item.manufacturerDetails &&
      item.manufacturerDetails.trim()
    ) {
      manufacturerDetails =
        item.manufacturerDetails.trim();
    }

    // PRIORITY 3: Matching reference Excel manufacturer details.
    else if (match && match.address) {
      manufacturerDetails = match.address;
    }

    // PRIORITY 4: Default fallback address.
    else {
      manufacturerDetails = DEFAULT_MANUFACTURE_DETAILS;
    }

    return {
      "Description of Items": item.description,

      // Only from reference Excel.
      // No match means blank.
      "End Use": match ? match.endUse : "",

      // Only from reference Excel.
      // No match means blank.
      "Product Composition": match
        ? match.composition
        : "",

      "Manufacture Details": manufacturerDetails,

      "Packing Type": PACKING_TEXT
    };
  });

  renderCustoms();

  $("downloadExcelBtn").disabled =
    !customsRows.length;

  $("exportStatus").textContent =
    customsRows.length +
    " unique products ready for Excel.";
}

// ============================================
// DISPLAY CUSTOMS TABLE
// ============================================

function renderCustoms() {
  const body = $("customsTableBody");

  body.innerHTML = "";

  const fields = [
    "Description of Items",
    "End Use",
    "Product Composition",
    "Manufacture Details",
    "Packing Type"
  ];

  customsRows.forEach((record, index) => {
    const row = document.createElement("tr");

    fields.forEach(field => {
      const td = document.createElement("td");

      const textarea = document.createElement("textarea");

      textarea.value = record[field] || "";

      textarea.setAttribute(
        "aria-label",
        field + " row " + (index + 1)
      );

      textarea.addEventListener("input", () => {
        customsRows[index][field] = textarea.value;
      });

      td.appendChild(textarea);
      row.appendChild(td);
    });

    body.appendChild(row);
  });
}

// ============================================
// DOWNLOAD EXCEL
// ============================================

function downloadExcel() {
  if (!customsRows.length) {
    alert("Generate descriptions first.");
    return;
  }

  if (!window.XLSX) {
    alert("Excel library did not load.");
    return;
  }

  const headers = [
    "Description of Items",
    "End Use",
    "Product Composition",
    "Manufacture Details",
    "Packing Type"
  ];

  const sheet = XLSX.utils.json_to_sheet(
    customsRows,
    { header: headers }
  );

  sheet["!cols"] = [
    { wch: 35 },
    { wch: 30 },
    { wch: 40 },
    { wch: 55 },
    { wch: 55 }
  ];

  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    sheet,
    "Customs Descriptions"
  );

  XLSX.writeFile(
    workbook,
    "Customs_Clearance_Descriptions.xlsx"
  );

  $("exportStatus").textContent =
    "Excel file downloaded successfully.";
}
