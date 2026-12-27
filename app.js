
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
let invoiceManufacturerDetails = "";
let referenceLoaded = false;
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

  referenceLoadPromise = loadReferenceWorkbookFromGitHub();
}

function setStatus(message) {
  $("fileStatus").textContent = message;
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
    // Wait for reference database loading to finish.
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
    setStatus(
      "Reading page " + pageNo + " of " + pdf.numPages
    );

    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();

    content.items.forEach(item => {
      if (item.str && item.str.trim()) {
        allItems.push({
          text: item.str.trim(),
          x: item.transform[4],
          y: item.transform[5],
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

  const lines = reconstructLines(allItems);

  // Reset manufacturer information for every invoice.
  invoiceManufacturerDetails = "";

  // Extract manufacturer information from invoice.
  invoiceManufacturerDetails =
    extractManufacturerDetails(lines);

  // Extract invoice products.
  let results = extractRowsByText(lines);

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

  let manufacturerMessage = "";

  if (invoiceManufacturerDetails) {
    manufacturerMessage =
      " Invoice manufacturer details detected.";
  } else {
    manufacturerMessage =
      " Using reference manufacturer details or fallback where needed.";
  }

  setStatus(
    "Completed. " +
    results.length +
    " unique invoice product(s) processed." +
    manufacturerMessage
  );
}

// ============================================
// RECONSTRUCT PDF LINES
// ============================================

function reconstructLines(items) {
  const pages = [...new Set(items.map(item => item.page))];
  const output = [];

  pages.forEach(pageNo => {
    const pageItems = items
      .filter(item => item.page === pageNo)
      .sort((a, b) => {
        if (Math.abs(a.y - b.y) > 3) {
          return b.y - a.y;
        }

        return a.x - b.x;
      });

    const groups = [];

    pageItems.forEach(item => {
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

    groups.sort((a, b) => b.y - a.y);

    groups.forEach(group => {
      const line = group.items
        .sort((a, b) => a.x - b.x)
        .map(item => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      if (line) {
        output.push(line);
      }
    });
  });

  return output;
}

// ============================================
// MANUFACTURER HEADING DETECTION
// ============================================

function normalizeHeading(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function isManufacturerHeading(line) {
  const value = normalizeHeading(line);

  return (
    value.includes("manufacturernameandaddress") ||
    value.includes("manufacturernameaddress") ||
    value.includes("manufacturerdetails") ||
    value.includes("manufactureraddress") ||
    value.includes("manufacturername")
  );
}

function isManufacturerStopHeading(line) {
  const value = normalizeHeading(line);

  const stopWords = [
    "consigneename",
    "consigneeaddress",
    "shippername",
    "shipperaddress",
    "buyername",
    "buyeraddress",
    "invoiceno",
    "invoicedate",
    "descriptionofgoods",
    "descriptionofitems",
    "itemdescription",
    "quantity",
    "totalquantity",
    "totalamount",
    "grandtotal",
    "countryoforigin",
    "countryofdestination",
    "termsandconditions",
    "declaration",
    "bankdetails",
    "signature",
    "shippingdetails",
    "deliveryaddress",
    "billto",
    "shipto"
  ];

  return stopWords.some(word => value.includes(word));
}

// ============================================
// MANUFACTURER INLINE VALUE
// ============================================

function getInlineManufacturerValue(line) {
  const text = String(line || "").trim();

  const patterns = [
    /manufacturer\s*name\s*(?:and|&)\s*address\s*[:\-]?\s*(.*)$/i,
    /manufacturer\s*details\s*[:\-]?\s*(.*)$/i,
    /manufacturer\s*address\s*[:\-]?\s*(.*)$/i,
    /manufacturer\s*name\s*[:\-]?\s*(.*)$/i
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (match && match[1]) {
      return match[1].trim();
    }
  }

  return "";
}

// ============================================
// EXTRACT MANUFACTURER DETAILS FROM INVOICE
// ============================================

function extractManufacturerDetails(lines) {
  let headingStart = -1;
  let headingEnd = -1;
  let inlineDetails = "";

  // First search for a manufacturer heading.
  // Supports headings split across multiple PDF lines.

  for (let i = 0; i < lines.length; i++) {
    let combined = "";

    for (let j = i; j < Math.min(lines.length, i + 4); j++) {
      combined += " " + lines[j];

      const normalized = normalizeHeading(combined);

      const found =
        normalized.includes("manufacturernameandaddress") ||
        normalized.includes("manufacturernameaddress") ||
        normalized.includes("manufacturerdetails") ||
        normalized.includes("manufactureraddress");

      if (found) {
        headingStart = i;
        headingEnd = j;

        // Check whether the heading and address are on one line.
        inlineDetails = getInlineManufacturerValue(lines[j]);

        break;
      }

      // Avoid scanning too far into unrelated sections.
      if (
        j > i &&
        isManufacturerStopHeading(lines[j])
      ) {
        break;
      }
    }

    if (headingStart >= 0) {
      break;
    }
  }

  if (headingStart < 0) {
    return "";
  }

  const collected = [];

  if (inlineDetails) {
    collected.push(inlineDetails);
  }

  // Read address lines after the manufacturer heading.
  for (
    let i = headingEnd + 1;
    i < Math.min(lines.length, headingEnd + 10);
    i++
  ) {
    const line = String(lines[i] || "").trim();

    if (!line) continue;

    if (isManufacturerStopHeading(line)) {
      break;
    }

    if (
      /^(SHIP TO|BILL TO|CONSIGNEE|BUYER|DESCRIPTION OF GOODS|DESCRIPTION OF ITEMS|INVOICE NO|TOTAL AMOUNT)\b/i.test(line)
    ) {
      break;
    }

    // Skip repeated manufacturer heading fragments.
    const normalized = normalizeHeading(line);

    if (
      normalized === "manufacturername" ||
      normalized === "andaddress" ||
      normalized === "address" ||
      normalized === "manufactureraddress"
    ) {
      continue;
    }

    // Avoid adding another manufacturer label.
    const value = getInlineManufacturerValue(line);

    collected.push(value || line);
  }

  const result = collected
    .join(", ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,:;-]+|[\s,:;-]+$/g, "")
    .trim();

  if (!result) {
    return "";
  }

  const normalizedResult = normalizeHeading(result);

  if (
    normalizedResult === "manufacturernameandaddress" ||
    normalizedResult === "manufacturername" ||
    normalizedResult === "manufactureraddress"
  ) {
    return "";
  }

  return result;
}

// ============================================
// HOMEMADE DETECTION PER PRODUCT
// ============================================

function isHomemadeProduct(description) {
  const text = String(description || "").toLowerCase();

  return (
    /\bhomemade\b/i.test(text) ||
    /\bhome\s+made\b/i.test(text)
  );
}

// ============================================
// EXTRACT INVOICE PRODUCTS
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
      new RegExp(
        "\\b(" + countryPattern + ")\\b",
        "i"
      )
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

    const tail = line.substring(
      hsMatch.index + hsMatch[0].length
    );

    const numbers = tail.match(/\d+(?:\.\d+)?/g) || [];

    const nextLine = lines[i + 1] || "";

    if (
      nextLine &&
      !/\b\d{8,10}\b/.test(nextLine) &&
      !/^\s*\d+\s+\d+\s+/i.test(nextLine) &&
      !/TOTAL|SUBTOTAL|INVOICE TOTAL/i.test(nextLine) &&
      !isManufacturerHeading(nextLine) &&
      !isManufacturerStopHeading(nextLine)
    ) {
      if (nextLine.length < 150) {
        description += " " + nextLine;
      }
    }

    results.push({
      description: cleanDescription(description),
      qty: numbers[0] || "",
      unit: startMatch[1].toUpperCase()
    });
  }

  return results;
}

// ============================================
// POSITION BASED EXTRACTION FALLBACK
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
        item.text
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
        description
      });
    }
  });

  return results;
}

// ============================================
// CLEAN AND REMOVE DUPLICATES
// ============================================

function cleanDescription(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/^DESCRIPTION\s+OF\s+GOODS\s*/i, "")
    .replace(/^ITEM\s+DESCRIPTION\s*/i, "")
    .trim();
}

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

function removeDuplicateItems(items) {
  const seen = new Set();

  return items.filter(item => {
    const key = normalizeProductText(item.description);

    if (!key || seen.has(key)) {
      return false;
    }

    seen.add(key);

    return true;
  });
}

// ============================================
// MATCH REFERENCE DATABASE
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
    if (bb.has(word)) {
      common++;
    }
  });

  return (2 * common) / (aa.size + bb.size);
}

function findReferenceRecord(description) {
  const target = normalizeProductText(description);

  let best = null;
  let bestScore = 0;

  referenceRecords.forEach(record => {
    const source = normalizeProductText(
      record.description
    );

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

  // Avoid assigning unrelated reference products.
  return bestScore >= 0.42 ? best : null;
}

// ============================================
// LOAD REFERENCE EXCEL FROM GITHUB
// ============================================

function findHeader(headers, alternatives) {
  const normalized = headers.map(normalizeProductText);

  for (const alt of alternatives) {
    const index = normalized.indexOf(
      normalizeProductText(alt)
    );

    if (index >= 0) {
      return index;
    }
  }

  return -1;
}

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

    referenceLoaded = true;

    setStatus(
      "Reference database loaded successfully (" +
      referenceRecords.length +
      " products). Upload your invoice."
    );

  } catch (error) {
    referenceLoaded = false;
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

    // PRIORITY 1:
    // Homemade detection for each individual product.
    if (isHomemadeProduct(item.description)) {
      manufacturerDetails = SELF_MADE_DETAILS;
    }

    // PRIORITY 2:
    // Manufacturer details available in invoice.
    else if (invoiceManufacturerDetails) {
      manufacturerDetails = invoiceManufacturerDetails;
    }

    // PRIORITY 3:
    // Manufacturer details from matching reference.
    else if (match && match.address) {
      manufacturerDetails = match.address;
    }

    // PRIORITY 4:
    // Default fallback address.
    else {
      manufacturerDetails = DEFAULT_MANUFACTURE_DETAILS;
    }

    return {
      "Description of Items": item.description,

      // ONLY FROM REFERENCE DATABASE.
      // No match means blank.
      "End Use": match ? match.endUse : "",

      // ONLY FROM REFERENCE DATABASE.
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
