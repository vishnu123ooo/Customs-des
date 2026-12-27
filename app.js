
"use strict";

// ============================================
// CUSTOMS CLEARANCE AUTO DESCRIPTION GENERATOR
// ============================================

const $ = id => document.getElementById(id);

const DB_KEY = "customs_manufacturer_database";
const PDF_VERSION = "3.11.174";
const PACKING_TEXT = "All the materials are packed in a carton box with bubbled wrap cover";
const DEFAULT_MANUFACTURE_DETAILS = "DMart - Hyderguda, Sudheer Tapani Towers, Hyderguda-Basheerbagh Rd, Old MLA Quarters, King Koti, Himayatnagar, Hyderguda, Hyderabad, Telangana 500029";
let referenceRecords = [];

let invoiceItems = [];
let manufacturers = [];
let customsRows = [];

const PDF_WORKER =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/" +
  PDF_VERSION + "/pdf.worker.min.js";

// ============================================
// INITIALIZATION
// ============================================

function initialize() {
  const required = [
    "invoiceFile",
    "extractBtn",
    "fileStatus",
    "invoiceTable"
  ];

  const missing = required.filter(id => !$(id));

  if (missing.length) {
    console.error("Missing HTML elements:", missing);
    setStatus("Missing HTML elements: " + missing.join(", "));
    return;
  }

  $("extractBtn").addEventListener("click", extractInvoice);

  $("invoiceFile").addEventListener("change", function () {
    const file = this.files[0];
    setStatus(file ? "Selected: " + file.name : "Please select an invoice PDF.");
  });

  if ($("addItemBtn")) {
    $("addItemBtn").addEventListener("click", () => addInvoiceItem());
  }

  if ($("saveMfgBtn")) {
    $("saveMfgBtn").addEventListener("click", saveManufacturer);
  }

  if ($("generateBtn")) {
    $("generateBtn").addEventListener("click", generateDescriptions);
  }

  if ($("downloadExcelBtn")) {
    $("downloadExcelBtn").addEventListener("click", downloadExcel);
  }

  if ($("exportDbBtn")) {
    $("exportDbBtn").addEventListener("click", exportDatabase);
  }

  if ($("importDbFile")) {
    $("importDbFile").addEventListener("change", importDatabase);
  }

  loadManufacturers();
  addReferenceWorkbookImporter();
  loadSavedReferenceRecords();

  console.log("Customs Clearance application initialized.");
}

function setStatus(message) {
  const status = $("fileStatus");
  if (status) status.textContent = message;
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initialize);
} else {
  initialize();
}

// ============================================
// PDF EXTRACTION
// ============================================

async function extractInvoice() {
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
    setStatus("PDF.js is not loaded. Check your internet connection.");
    console.error("PDF.js library not found.");
    return;
  }

  const button = $("extractBtn");
  button.disabled = true;
  button.textContent = "Reading PDF...";

  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER;

    setStatus("Opening invoice...");

    const buffer = await file.arrayBuffer();

    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(buffer)
    }).promise;

    let allItems = [];

    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      setStatus("Reading page " + pageNo + " of " + pdf.numPages + "...");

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
        "No selectable text found. This PDF may be scanned and require OCR."
      );
    }

    console.log("PDF text extracted:", allItems);

    const lines = reconstructLines(allItems);

    console.log("PDF reconstructed lines:", lines);

    let results = extractRowsByText(lines);

    if (!results.length) {
      results = extractRowsByPosition(allItems);
    }

    results = removeDuplicateItems(results);

    if (!results.length) {
      console.error("Full PDF text:", lines);

      throw new Error(
        "PDF opened, but invoice item rows were not recognized. Please share the Console output."
      );
    }

    invoiceItems = results;
    customsRows = [];

    renderInvoiceItems();

    if ($("customsTableBody")) {
      $("customsTableBody").innerHTML =
        '<tr><td colspan="6">Generate descriptions to continue.</td></tr>';
    }

    if ($("downloadExcelBtn")) {
      $("downloadExcelBtn").disabled = true;
    }

    setStatus(
      "Success! " + results.length + " invoice item(s) extracted."
    );

    console.log("Final invoice items:", results);

  } catch (error) {
    console.error("PDF extraction error:", error);
    setStatus("Extraction failed: " + error.message);

  } finally {
    button.disabled = false;
    button.textContent = "Extract Invoice Details";
  }
}

// ============================================
// RECONSTRUCT PDF TEXT INTO LINES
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
      let group = groups.find(g => Math.abs(g.y - item.y) <= 3);

      if (!group) {
        group = { y: item.y, items: [] };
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

      if (line) output.push(line);
    });
  });

  return output;
}

// ============================================
// TEXT-BASED INVOICE EXTRACTION
// ============================================

function extractRowsByText(lines) {
  const results = [];

  const unitPattern =
    "PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ";

  const countryPattern =
    "IN|IND|INDIA|US|USA|GB|UK";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/g, " ").trim();

    const hsMatch = line.match(/\b\d{8,10}\b/);
    if (!hsMatch) continue;

    const prefix = line.substring(0, hsMatch.index).trim();

    const startMatch = prefix.match(
      new RegExp(
        "^\\d+\\s+\\d+\\s+(" + unitPattern + ")\\s+(.+)$",
        "i"
      )
    );

    if (!startMatch) continue;

    let description = startMatch[2];

    const countryMatch = line.match(
      new RegExp("\\b(" + countryPattern + ")\\b", "i")
    );

    if (countryMatch) {
      const countryPosition = description
        .toUpperCase()
        .indexOf(countryMatch[0].toUpperCase());

      if (countryPosition >= 0) {
        description = description.substring(0, countryPosition);
      }
    }

    description = cleanDescription(description);

    if (!description) continue;

    const tail = line.substring(hsMatch.index + hsMatch[0].length);
    const numbers = tail.match(/\d+(?:\.\d+)?/g) || [];

    let qty = numbers.length ? numbers[0] : "";

    const nextLine = lines[i + 1] || "";

    if (
      nextLine &&
      !/\b\d{8,10}\b/.test(nextLine) &&
      !/^\s*\d+\s+\d+\s+/i.test(nextLine) &&
      !/TOTAL|SUBTOTAL|INVOICE TOTAL/i.test(nextLine)
    ) {
      if (nextLine.length < 150) {
        description += " " + nextLine;
      }
    }

    results.push({
      description: cleanDescription(description),
      qty: qty,
      unit: startMatch[1].toUpperCase(),
      hs: hsMatch[0],
      country: countryMatch ? countryMatch[1].toUpperCase() : ""
    });
  }

  return results;
}

// ============================================
// POSITION-BASED FALLBACK
// ============================================

function extractRowsByPosition(items) {
  const results = [];

  const hsItems = items.filter(item =>
    /^\d{8,10}$/.test(item.text.replace(/\D/g, ""))
  );

  hsItems.forEach(hsItem => {
    const hs = hsItem.text.replace(/\D/g, "");

    const sameLine = items.filter(item =>
      item.page === hsItem.page &&
      Math.abs(item.y - hsItem.y) <= 3
    );

    const unitItem = sameLine.find(item =>
      /^(PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ)$/i.test(item.text)
    );

    if (!unitItem) return;

    const countryItem = sameLine.find(item =>
      /^(IN|IND|INDIA|US|USA|GB|UK)$/i.test(item.text)
    );

    const qtyCandidates = sameLine
      .filter(item =>
        /^\d+(?:\.\d+)?$/.test(item.text.replace(/,/g, "")) &&
        item.x > unitItem.x
      )
      .sort((a, b) => a.x - b.x);

    const descriptionParts = sameLine
      .filter(item =>
        item.x > unitItem.x &&
        item.x < hsItem.x &&
        item !== countryItem
      )
      .sort((a, b) => a.x - b.x)
      .map(item => item.text);

    const description = cleanDescription(
      descriptionParts.join(" ")
    );

    if (!description) return;

    results.push({
      description: description,
      qty: qtyCandidates.length
        ? qtyCandidates[qtyCandidates.length - 1].text
        : "",
      unit: unitItem.text.toUpperCase(),
      hs: hs,
      country: countryItem ? countryItem.text.toUpperCase() : ""
    });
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
    .replace(/^ITEM\s+DESCRIPTION\s*/i, "")
    .trim();
}

// ============================================
// REMOVE DUPLICATES
// ============================================

function normalizeProductText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(the|and|of|for|with|in|to|a|an)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function removeDuplicateItems(items) {
  const seen = new Set();

  return items.filter(item => {
    const key = normalizeProductText(item.description);

    if (!key || seen.has(key)) return false;

    seen.add(key);
    return true;
  });
}

// ============================================
// MANUAL INVOICE ITEMS
// ============================================

function addInvoiceItem(item = {}) {
  invoiceItems.push({
    description: item.description || "",
    qty: item.qty || "",
    unit: item.unit || "PCS",
    hs: item.hs || "",
    country: item.country || ""
  });

  renderInvoiceItems();
}

function renderInvoiceItems() {
  const body = $("invoiceTable");
  if (!body) return;

  body.innerHTML = "";

  invoiceItems.forEach((item, index) => {
    const row = document.createElement("tr");

    ["description", "qty", "unit", "hs", "country"].forEach(field => {
      const td = document.createElement("td");
      const input = document.createElement("input");

      input.value = item[field] || "";

      input.addEventListener("input", function () {
        invoiceItems[index][field] = input.value;
      });

      td.appendChild(input);
      row.appendChild(td);
    });

    const td = document.createElement("td");
    const button = document.createElement("button");

    button.type = "button";
    button.textContent = "Remove";
    button.className = "delete-btn";

    button.addEventListener("click", function () {
      invoiceItems.splice(index, 1);
      renderInvoiceItems();
    });

    td.appendChild(button);
    row.appendChild(td);
    body.appendChild(row);
  });

  if (!invoiceItems.length) {
    body.innerHTML =
      '<tr><td colspan="6">No invoice items extracted.</td></tr>';
  }
}

// ============================================
// MANUFACTURER DATABASE
// ============================================

function loadManufacturers() {
  try {
    manufacturers = JSON.parse(
      localStorage.getItem(DB_KEY) || "[]"
    );

    if (!Array.isArray(manufacturers)) {
      manufacturers = [];
    }
  } catch (error) {
    console.error("Manufacturer database error:", error);
    manufacturers = [];
  }

  renderManufacturers();
}

function saveDatabase() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(manufacturers));
    renderManufacturers();
  } catch (error) {
    console.error(error);
    alert("Could not save manufacturer database.");
  }
}

function saveManufacturer() {
  const keywords = $("mfgKeywords").value
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean);

  const record = {
    id: String(Date.now()),
    keywords: keywords,
    name: $("mfgName").value.trim(),
    address: $("mfgAddress").value.trim(),
    endUse: $("mfgEndUse").value.trim(),
    composition: $("mfgComposition").value.trim(),
    packing: $("mfgPacking").value.trim()
  };

  if (!keywords.length || !record.name || !record.address) {
    alert("Enter keywords, manufacturer name and full address.");
    return;
  }

  manufacturers.push(record);
  saveDatabase();

  [
    "mfgKeywords",
    "mfgName",
    "mfgAddress",
    "mfgEndUse",
    "mfgComposition",
    "mfgPacking"
  ].forEach(id => {
    $(id).value = "";
  });

  alert("Manufacturer details saved successfully.");
}

function renderManufacturers() {
  const list = $("manufacturerList");
  if (!list) return;

  list.innerHTML = "";

  manufacturers.forEach(m => {
    const card = document.createElement("div");
    card.className = "manufacturer-card";

    const info = document.createElement("div");

    const name = document.createElement("strong");
    name.textContent = m.name || "";

    const address = document.createElement("p");
    address.textContent = m.address || "";

    const keywords = document.createElement("p");
    keywords.textContent =
      "Keywords: " + (m.keywords || []).join(", ");

    info.append(name, address, keywords);

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Delete";
    button.className = "delete-btn";

    button.addEventListener("click", function () {
      manufacturers = manufacturers.filter(
        item => item.id !== m.id
      );
      saveDatabase();
    });

    card.append(info, button);
    list.appendChild(card);
  });
}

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

  if (!target) return null;

  let best = null;
  let bestScore = 0;

  referenceRecords.forEach(record => {
    const candidates = [
      record.description,
      ...(record.keywords || [])
    ].filter(Boolean);

    candidates.forEach(candidate => {
      const source = normalizeProductText(candidate);

      if (!source) return;

      let score = 0;

      if (source === target) {
        score = 1;
      } else if (source.includes(target) || target.includes(source)) {
        score = Math.min(
          0.96,
          0.78 +
          (Math.min(source.length, target.length) /
            Math.max(source.length, target.length)) * 0.18
        );
      } else {
        score = similarityScore(target, source);
      }

      if (score > bestScore) {
        bestScore = score;
        best = record;
      }
    });
  });

  return bestScore >= 0.42 ? best : null;
}

function findManufacturer(description) {
  const referenceMatch = findReferenceRecord(description);

  if (referenceMatch) return referenceMatch;

  const product = normalizeProductText(description);

  let best = null;
  let bestScore = 0;

  manufacturers.forEach(record => {
    (record.keywords || []).forEach(keyword => {
      const key = normalizeProductText(keyword);

      if (!key) return;

      const score = product.includes(key)
        ? 1
        : similarityScore(product, key);

      if (score > bestScore) {
        bestScore = score;
        best = record;
      }
    });
  });

  return bestScore >= 0.42 ? best : null;
}

// ============================================
// REFERENCE EXCEL IMPORT
// ============================================

const REFERENCE_DB_NAME = "customs_reference_database";
const REFERENCE_STORE_NAME = "products";

function openReferenceDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(
        new Error("This browser does not support local reference storage.")
      );
      return;
    }

    const request = indexedDB.open(REFERENCE_DB_NAME, 1);

    request.onupgradeneeded = function () {
      const db = request.result;

      if (!db.objectStoreNames.contains(REFERENCE_STORE_NAME)) {
        db.createObjectStore(
          REFERENCE_STORE_NAME,
          { keyPath: "id" }
        );
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => reject(
      request.error || new Error("Could not open reference storage.")
    );
  });
}

async function saveReferenceRecords(records) {
  const db = await openReferenceDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
      REFERENCE_STORE_NAME,
      "readwrite"
    );

    const store = transaction.objectStore(REFERENCE_STORE_NAME);

    store.clear();

    records.forEach((record, index) => {
      store.put({
        ...record,
        id: String(index)
      });
    });

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();

      reject(
        transaction.error ||
        new Error("Could not save reference products.")
      );
    };
  });
}

async function loadSavedReferenceRecords() {
  try {
    const db = await openReferenceDatabase();

    const records = await new Promise((resolve, reject) => {
      const request = db
        .transaction(REFERENCE_STORE_NAME, "readonly")
        .objectStore(REFERENCE_STORE_NAME)
        .getAll();

      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });

    db.close();

    if (records.length) {
      referenceRecords = records;

      const status = $("referenceWorkbookStatus");

      if (status) {
        status.textContent =
          records.length + " saved reference products ready.";
      }
    }

  } catch (error) {
    console.warn(
      "Could not load saved reference workbook:",
      error
    );
  }
}

function addReferenceWorkbookImporter() {
  const list = $("manufacturerList");

  if (!list || $("referenceWorkbookFile")) return;

  const wrapper = document.createElement("div");

  wrapper.className = "reference-import";

  wrapper.style.cssText =
    "margin:14px 0;padding:12px;border:1px solid #d7dce2;border-radius:8px;";

  const heading = document.createElement("strong");

  heading.textContent = "Import Main Reference Excel File";

  const note = document.createElement("p");

  note.textContent =
    "Upload the reference workbook containing Description of Items, End Use, Product Composition and Manufacture Details.";

  const input = document.createElement("input");

  input.type = "file";
  input.id = "referenceWorkbookFile";
  input.accept = ".xlsx,.xls";

  input.addEventListener("change", importReferenceWorkbook);

  const status = document.createElement("p");

  status.id = "referenceWorkbookStatus";
  status.textContent = "No reference Excel file loaded.";

  wrapper.append(heading, note, input, status);

  list.before(wrapper);
}

function findHeader(headers, alternatives) {
  const normalized = headers.map(header =>
    normalizeProductText(header)
  );

  for (const alt of alternatives) {
    const index = normalized.indexOf(
      normalizeProductText(alt)
    );

    if (index >= 0) return index;
  }

  return -1;
}

async function importReferenceWorkbook(event) {
  const file = event.target.files && event.target.files[0];

  if (!file) return;

  const status = $("referenceWorkbookStatus");

  try {
    if (!window.XLSX) {
      throw new Error(
        "Excel reader is not loaded. Check the SheetJS script in index.html."
      );
    }

    if (status) {
      status.textContent = "Reading reference Excel file...";
    }

    const buffer = await file.arrayBuffer();

    const workbook = XLSX.read(buffer, {
      type: "array"
    });

    const imported = [];

    workbook.SheetNames.forEach(sheetName => {
      const rows = XLSX.utils.sheet_to_json(
        workbook.Sheets[sheetName],
        {
          defval: "",
          raw: false
        }
      );

      if (!rows.length) return;

      const headers = Object.keys(rows[0]);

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

      if (descIndex < 0) return;

      rows.forEach(row => {
        const description = String(
          row[headers[descIndex]] || ""
        ).trim();

        if (!description) return;

        imported.push({
          description: description,
          keywords: [description],

          endUse: endUseIndex >= 0
            ? String(row[headers[endUseIndex]] || "").trim()
            : "",

          composition: compositionIndex >= 0
            ? String(row[headers[compositionIndex]] || "").trim()
            : "",

          name: "",

          address: manufactureIndex >= 0
            ? String(row[headers[manufactureIndex]] || "").trim()
            : ""
        });
      });
    });

    if (!imported.length) {
      throw new Error(
        "No usable rows found. Confirm the workbook has a Description of Items column."
      );
    }

    referenceRecords = imported;

    await saveReferenceRecords(imported);

    if (status) {
      status.textContent =
        "Loaded and saved " +
        imported.length +
        " reference products from " +
        file.name +
        ".";
    }

    alert(
      "Reference Excel imported and saved successfully: " +
      imported.length +
      " product record(s)."
    );

  } catch (error) {
    console.error("Reference Excel import error:", error);

    if (status) {
      status.textContent = "Import failed: " + error.message;
    }

    alert(
      "Could not import reference Excel: " + error.message
    );

  } finally {
    event.target.value = "";
  }
}

// ============================================
// GENERATE CUSTOMS DESCRIPTIONS
// ============================================

function generateDescriptions() {
  if (!invoiceItems.length) {
    alert("Please upload an invoice or add an item manually.");
    return;
  }

  const uniqueItems = removeDuplicateItems(invoiceItems);

  customsRows = uniqueItems.map(item => {
    const match = findManufacturer(item.description);

    const manufactureDetails = match
      ? String(
          match.address ||
          [match.name].filter(Boolean).join(", ") ||
          ""
        ).trim()
      : "";

    return {
      "Description of Items": item.description,

      "End Use": match
        ? match.endUse || ""
        : "",

      "Product Composition": match
        ? match.composition || ""
        : "",

      "Manufacture Details":
        manufactureDetails || DEFAULT_MANUFACTURE_DETAILS,

      "Packing Type": PACKING_TEXT
    };
  });

  renderCustoms();

  if ($("downloadExcelBtn")) {
    $("downloadExcelBtn").disabled = !customsRows.length;
  }

  if ($("exportStatus")) {
    $("exportStatus").textContent =
      uniqueItems.length +
      " unique product description(s) generated. Standard packing type applied to all rows.";
  }
}

function renderCustoms() {
  const body = $("customsTableBody");

  if (!body) return;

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

      textarea.addEventListener("input", function () {
        customsRows[index][field] = textarea.value;
      });

      td.appendChild(textarea);
      row.appendChild(td);
    });

    const td = document.createElement("td");
    const button = document.createElement("button");

    button.type = "button";
    button.textContent = "Remove";
    button.className = "delete-btn";

    button.addEventListener("click", function () {
      customsRows.splice(index, 1);

      renderCustoms();

      $("downloadExcelBtn").disabled = !customsRows.length;
    });

    td.appendChild(button);
    row.appendChild(td);

    body.appendChild(row);
  });
}

// ============================================
// EXCEL EXPORT
// ============================================

function downloadExcel() {
  if (!customsRows.length) {
    alert("Generate customs descriptions first.");
    return;
  }

  if (!window.XLSX) {
    alert("Excel library not loaded. Check your internet connection.");
    return;
  }

  const headers = [
    "Description of Items",
    "End Use",
    "Product Composition",
    "Manufacture Details",
    "Packing Type"
  ];

  const sheet = XLSX.utils.json_to_sheet(customsRows, {
    header: headers
  });

  sheet["!cols"] = [
    { wch: 35 },
    { wch: 30 },
    { wch: 40 },
    { wch: 55 },
    { wch: 35 }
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

  if ($("exportStatus")) {
    $("exportStatus").textContent =
      "Excel file downloaded successfully.";
  }
}

// ============================================
// MANUFACTURER DATABASE IMPORT / EXPORT
// ============================================

function exportDatabase() {
  const blob = new Blob(
    [JSON.stringify(manufacturers, null, 2)],
    { type: "application/json" }
  );

  downloadBlob(blob, "manufacturer-database.json");
}

async function importDatabase(event) {
  const file = event.target.files[0];

  if (!file) return;

  try {
    const records = JSON.parse(await file.text());

    if (!Array.isArray(records)) {
      throw new Error("Invalid database format.");
    }

    const validRecords = records.filter(record =>
      record &&
      Array.isArray(record.keywords) &&
      typeof record.name === "string"
    );

    manufacturers = manufacturers.concat(validRecords);

    saveDatabase();

    alert(
      validRecords.length +
      " manufacturer record(s) imported successfully."
    );

  } catch (error) {
    console.error(error);

    alert("Invalid manufacturer database JSON file.");

  } finally {
    event.target.value = "";
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = filename;

  document.body.appendChild(link);

  link.click();

  link.remove();

  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}
