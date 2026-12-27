
"use strict";

// ============================================
// CUSTOMS CLEARANCE DESCRIPTION GENERATOR
// ============================================

const $ = id => document.getElementById(id);

const DB_KEY = "customs_manufacturer_database";

let invoiceItems = [];
let manufacturers = [];
let customsRows = [];

const PDF_WORKER =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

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
    setStatus("Website setup error: " + missing.join(", "));
    return;
  }

  $("extractBtn").addEventListener("click", extractInvoice);

  $("invoiceFile").addEventListener("change", function () {
    const file = this.files[0];

    setStatus(
      file
        ? "Selected: " + file.name
        : "Please select an invoice PDF."
    );
  });

  if ($("addItemBtn")) {
    $("addItemBtn").addEventListener("click", function () {
      addInvoiceItem();
    });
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

  console.log("Customs Clearance application initialized.");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initialize);
} else {
  initialize();
}

function setStatus(message) {
  const status = $("fileStatus");

  if (status) {
    status.textContent = message;
  }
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
    setStatus("Please select a valid PDF file.");
    return;
  }

  if (!window.pdfjsLib) {
    setStatus("PDF.js library not loaded. Check your internet connection.");
    console.error("PDF.js is unavailable.");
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
      setStatus(
        "Reading page " + pageNo + " of " + pdf.numPages + "..."
      );

      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();

      const pageItems = content.items
        .filter(item => item.str && item.str.trim())
        .map(item => ({
          text: item.str.trim(),
          x: item.transform[4],
          y: item.transform[5],
          page: pageNo
        }));

      allItems.push(...pageItems);
    }

    if (!allItems.length) {
      throw new Error(
        "No selectable text found. This PDF may require OCR."
      );
    }

    console.log("PDF text items:", allItems);

    const lines = reconstructLines(allItems);

    console.log("Reconstructed PDF lines:", lines);

    let results = extractRowsByPosition(allItems);

    if (!results.length) {
      console.log("Position extraction did not find rows. Trying text extraction.");

      results = extractRowsByText(lines);
    }

    results = removeDuplicateItems(results);

    if (!results.length) {
      throw new Error(
        "PDF text was read, but invoice rows could not be recognized. Check the Console for extracted PDF text."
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
    console.error("Invoice extraction error:", error);

    setStatus("Extraction failed: " + error.message);

  } finally {
    button.disabled = false;
    button.textContent = "Extract Invoice Details";
  }
}

// ============================================
// RECONSTRUCT PDF LINES
// ============================================

function reconstructLines(items) {
  const groups = [];

  const sorted = [...items].sort(function (a, b) {
    if (a.page !== b.page) {
      return a.page - b.page;
    }

    if (Math.abs(a.y - b.y) > 3) {
      return b.y - a.y;
    }

    return a.x - b.x;
  });

  for (const item of sorted) {
    let group = groups.find(function (g) {
      return g.page === item.page &&
        Math.abs(g.y - item.y) <= 3;
    });

    if (!group) {
      group = {
        page: item.page,
        y: item.y,
        items: []
      };

      groups.push(group);
    }

    group.items.push(item);
  }

  return groups
    .sort(function (a, b) {
      if (a.page !== b.page) {
        return a.page - b.page;
      }

      return b.y - a.y;
    })
    .map(function (group) {
      return group.items
        .sort((a, b) => a.x - b.x)
        .map(item => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    })
    .filter(Boolean);
}

// ============================================
// FIND INVOICE COLUMN POSITIONS
// ============================================

function findColumnPositions(items) {
  const groups = [];

  for (const item of items) {
    let group = groups.find(g =>
      g.page === item.page &&
      Math.abs(g.y - item.y) <= 3
    );

    if (!group) {
      group = {
        page: item.page,
        y: item.y,
        items: []
      };

      groups.push(group);
    }

    group.items.push(item);
  }

  const headerPatterns = {
    description: /DESCRIPTION\s+OF\s+GOODS/i,
    manufacturer: /MANUFACTURER/i,
    country: /COUNTRY/i,
    hs: /HS\s*CODE/i,
    qty: /\bQTY\b|\bQUANTITY\b/i,
    unit: /\bUNIT\b|\bUOM\b/i
  };

  for (const group of groups) {
    const found = {};

    for (const item of group.items) {
      const text = item.text.toUpperCase().replace(/\s+/g, " ");

      for (const field in headerPatterns) {
        if (headerPatterns[field].test(text)) {
          found[field] = item.x;
        }
      }
    }

    if (
      found.description !== undefined &&
      found.hs !== undefined
    ) {
      return {
        description: found.description,
        manufacturer: found.manufacturer,
        country: found.country,
        hs: found.hs,
        qty: found.qty,
        unit: found.unit
      };
    }
  }

  return null;
}

// ============================================
// POSITION-BASED ROW EXTRACTION
// ============================================

function extractRowsByPosition(items) {
  const results = [];

  const pages = [...new Set(items.map(item => item.page))];

  for (const pageNo of pages) {
    const pageItems = items.filter(item => item.page === pageNo);

    const header = findColumnPositions(pageItems);

    if (!header) {
      console.log("Column header not detected on page:", pageNo);
      continue;
    }

    const hsItems = pageItems.filter(item => {
      const value = item.text.replace(/\D/g, "");
      return /^\d{8,10}$/.test(value);
    });

    for (const hsItem of hsItems) {
      const hs = hsItem.text.replace(/\D/g, "");

      if (hs.length < 8 || hs.length > 10) {
        continue;
      }

      const sameLine = pageItems.filter(item =>
        Math.abs(item.y - hsItem.y) <= 3
      );

      const unitItem = sameLine.find(item =>
        item.x >= (header.unit !== undefined ? header.unit - 5 : 0) &&
        (header.description === undefined || item.x < header.description) === false &&
        /^(PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ)$/i.test(item.text)
      );

      if (!unitItem) {
        continue;
      }

      const countryItem = sameLine.find(item =>
        header.country !== undefined &&
        item.x >= header.country - 5 &&
        item.x < header.hs &&
        /^(IN|IND|INDIA|US|USA|GB|UK)$/i.test(item.text)
      );

      const qtyItem = sameLine.find(item =>
        header.qty !== undefined &&
        item.x >= header.qty - 5 &&
        /^\d+(?:\.\d+)?$/.test(item.text.replace(/,/g, ""))
      );

      const previousHs = hsItems
        .filter(item => item.y > hsItem.y + 3)
        .sort((a, b) => a.y - b.y)[0];

      const nextHs = hsItems
        .filter(item => item.y < hsItem.y - 3)
        .sort((a, b) => b.y - a.y)[0];

      const upperLimit = previousHs
        ? previousHs.y - 3
        : Infinity;

      const lowerLimit = nextHs
        ? nextHs.y + 3
        : hsItem.y - 45;

      let descriptionEnd = header.manufacturer;

      if (descriptionEnd === undefined) {
        descriptionEnd = header.country;
      }

      if (descriptionEnd === undefined) {
        descriptionEnd = header.hs;
      }

      const descriptionParts = pageItems
        .filter(item =>
          item.x >= header.description - 3 &&
          item.x < descriptionEnd - 2 &&
          item.y <= upperLimit &&
          item.y >= lowerLimit
        )
        .sort((a, b) => {
          if (Math.abs(a.y - b.y) > 2) {
            return b.y - a.y;
          }

          return a.x - b.x;
        })
        .map(item => item.text);

      let description = cleanDescription(
        descriptionParts.join(" ")
      );

      if (!description) {
        continue;
      }

      results.push({
        description: description,
        qty: qtyItem ? qtyItem.text.replace(/,/g, "") : "",
        unit: unitItem.text.toUpperCase(),
        hs: hs,
        country: countryItem ? countryItem.text.toUpperCase() : ""
      });
    }
  }

  return results;
}

// ============================================
// TEXT-BASED FALLBACK EXTRACTION
// ============================================

function extractRowsByText(lines) {
  const results = [];

  const units = "PCS|PC|NOS|KG|SET|BOX|UNIT|PAIR|PR|DOZ";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/g, " ").trim();

    const hsMatch = line.match(/\b(\d{8,10})\b/);

    if (!hsMatch) {
      continue;
    }

    const prefix = line.substring(0, hsMatch.index).trim();

    const startMatch = prefix.match(
      new RegExp("^\\d+\\s+\\d+\\s+(" + units + ")\\s+(.+)$", "i")
    );

    if (!startMatch) {
      continue;
    }

    const descriptionAndManufacturer = startMatch[2];

    let description = descriptionAndManufacturer;

    const countryMatch = line.match(
      /\b(IN|IND|INDIA|US|USA|GB|UK)\b/i
    );

    if (countryMatch) {
      const countryPosition = description.indexOf(countryMatch[0]);

      if (countryPosition >= 0) {
        description = description.substring(0, countryPosition);
      }
    }

    description = cleanDescription(description);

    if (!description) {
      continue;
    }

    const tail = line.substring(hsMatch.index + hsMatch[0].length);

    const numbers = tail.match(/\d+(?:\.\d+)?/g) || [];

    let qty = numbers.length ? numbers[0] : "";

    // Some invoices place quantity after the weight column.
    if (numbers.length >= 2) {
      qty = numbers[1];
    }

    results.push({
      description: description,
      qty: qty,
      unit: startMatch[1].toUpperCase(),
      hs: hsMatch[1],
      country: countryMatch ? countryMatch[1].toUpperCase() : ""
    });
  }

  return results;
}

// ============================================
// CLEAN DESCRIPTIONS
// ============================================

function cleanDescription(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/^DESCRIPTION\s+OF\s+GOODS/i, "")
    .replace(/^(ITEM\s+DESCRIPTION)/i, "")
    .replace(/\s+(IN|IND|INDIA|US|USA|GB|UK)$/i, "")
    .trim();
}

// ============================================
// REMOVE DUPLICATE ROWS
// ============================================

function removeDuplicateItems(items) {
  const seen = new Set();

  return items.filter(item => {
    const key = [
      item.description,
      item.hs,
      item.qty
    ].join("|").toLowerCase();

    if (seen.has(key)) {
      return false;
    }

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
    localStorage.setItem(
      DB_KEY,
      JSON.stringify(manufacturers)
    );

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

function findManufacturer(description) {
  const product = description.toLowerCase().trim();

  const matches = [];

  manufacturers.forEach(m => {
    (m.keywords || []).forEach(keyword => {
      const key = keyword.toLowerCase().trim();

      if (key && product.includes(key)) {
        matches.push({
          record: m,
          score: key.length
        });
      }
    });
  });

  matches.sort((a, b) => b.score - a.score);

  return matches.length ? matches[0].record : null;
}

// ============================================
// GENERATE CUSTOMS DESCRIPTIONS
// ============================================

function generateDescriptions() {
  if (!invoiceItems.length) {
    alert("Please upload an invoice or add an item manually.");
    return;
  }

  customsRows = invoiceItems.map(item => {
    const manufacturer = findManufacturer(item.description);

    return {
      "Description of Items": item.description,
      "End Use": manufacturer ? manufacturer.endUse || "" : "",
      "Product Composition": manufacturer
        ? manufacturer.composition || ""
        : "",
      "Manufacture Details": manufacturer
        ? [manufacturer.name, manufacturer.address]
            .filter(Boolean)
            .join(", ")
        : "",
      "Packing Type": manufacturer
        ? manufacturer.packing || ""
        : ""
    };
  });

  renderCustoms();

  $("downloadExcelBtn").disabled = !customsRows.length;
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
