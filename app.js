```javascript
"use strict";

// ============================================
// CUSTOMS CLEARANCE DESCRIPTION GENERATOR
// ============================================

const $ = id => document.getElementById(id);

const DB_KEY = "customs_manufacturer_database";

let invoiceItems = [];
let manufacturers = [];
let customsRows = [];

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
    setStatus(file ? "Selected: " + file.name : "Please select an invoice PDF.");
  });

  $("addItemBtn")?.addEventListener("click", () => addInvoiceItem());
  $("saveMfgBtn")?.addEventListener("click", saveManufacturer);
  $("generateBtn")?.addEventListener("click", generateDescriptions);
  $("downloadExcelBtn")?.addEventListener("click", downloadExcel);
  $("exportDbBtn")?.addEventListener("click", exportDatabase);
  $("importDbFile")?.addEventListener("change", importDatabase);

  loadManufacturers();

  console.log("Customs Clearance website initialized.");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initialize);
} else {
  initialize();
}

function setStatus(message) {
  const status = $("fileStatus");
  if (status) status.textContent = message;
}

// ============================================
// PDF EXTRACTION
// ============================================

async function extractInvoice() {
  const file = $("invoiceFile")?.files?.[0];

  if (!file) {
    setStatus("Please select a PDF invoice first.");
    return;
  }

  if (!file.name.toLowerCase().endsWith(".pdf")) {
    setStatus("Please select a valid PDF file.");
    return;
  }

  if (!window.pdfjsLib) {
    setStatus("PDF reader not loaded. Refresh the page and try again.");
    console.error("PDF.js library is unavailable.");
    return;
  }

  const button = $("extractBtn");
  button.disabled = true;
  button.textContent = "Reading PDF...";

  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    setStatus("Opening invoice...");

    const buffer = await file.arrayBuffer();

    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(buffer)
    }).promise;

    let extractedPages = [];

    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      setStatus(`Reading page ${pageNo} of ${pdf.numPages}...`);

      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();

      const pageItems = content.items
        .filter(item => item.str && item.str.trim())
        .map(item => ({
          text: item.str.trim(),
          x: item.transform[4],
          y: item.transform[5]
        }));

      extractedPages.push(pageItems);
    }

    const totalItems = extractedPages.reduce(
      (sum, page) => sum + page.length, 0
    );

    if (!totalItems) {
      throw new Error(
        "No selectable text found. This PDF may need OCR."
      );
    }

    let parsedItems = [];

    for (const pageItems of extractedPages) {
      const pageResults = extractRowsByPosition(pageItems);
      parsedItems.push(...pageResults);
    }

    // Fallback for PDFs where the table positions cannot be identified.
    if (!parsedItems.length) {
      const allLines = extractedPages.flatMap(reconstructLines);
      parsedItems = extractRowsByText(allLines);
    }

    // Remove duplicate rows.
    parsedItems = removeDuplicateItems(parsedItems);

    if (!parsedItems.length) {
      console.log("PDF text:", extractedPages);
      throw new Error(
        "PDF was read, but invoice rows could not be identified. Please share the browser Console error."
      );
    }

    invoiceItems = parsedItems;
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
      `Success! ${parsedItems.length} invoice item(s) extracted.`
    );

    console.log("Extracted invoice items:", parsedItems);

  } catch (error) {
    console.error("Invoice extraction error:", error);
    setStatus("Extraction failed: " + error.message);

  } finally {
    button.disabled = false;
    button.textContent = "Extract Invoice Details";
  }
}

// ============================================
// POSITION-BASED EXTRACTION
// Helps with wrapped descriptions and columns.
// ============================================

function extractRowsByPosition(items) {
  const rows = [];

  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 2) return b.y - a.y;
    return a.x - b.x;
  });

  const header = findColumnPositions(sorted);

  if (!header) return rows;

  const hsItems = sorted.filter(item =>
    /^\d{6,10}$/.test(item.text.replace(/\D/g, "")) &&
    item.text.replace(/\D/g, "").length >= 6
  );

  const validHsItems = hsItems.filter(item => {
    const text = item.text.replace(/\D/g, "");
    return text.length >= 8 && text.length <= 10;
  });

  for (const hsItem of validHsItems) {
    const hs = hsItem.text.replace(/\D/g, "");

    // Find the row containing this HS code.
    const sameLine = sorted.filter(item =>
      Math.abs(item.y - hsItem.y) <= 3
    );

    const countryItem = sameLine.find(item =>
      item.x >= header.country &&
      item.x < header.hs &&
      /^(IN|IND|INDIA|US|USA|GB|UK)$/i.test(item.text)
    );

    const qtyItem = sameLine.find(item =>
      item.x >= header.qty &&
      /^\d+(?:\.\d+)?$/.test(item.text.replace(/,/g, ""))
    );

    const unitItem = sameLine.find(item =>
      item.x >= header.unit &&
      item.x < header.description &&
      /^(PCS|PC|NOS|KG|SET|BOX|UNIT)$/i.test(item.text)
    );

    if (!unitItem) continue;

    // Collect description text from the description column.
    // Include wrapped continuation lines below the main row.
    const nextHsY = validHsItems
      .filter(other => other.y < hsItem.y - 3)
      .map(other => other.y)
      .sort((a, b) => b - a)[0];

    const lowerLimit = nextHsY !== undefined
      ? Math.max(nextHsY + 3, hsItem.y - 35)
      : hsItem.y - 35;

    const descriptionParts = sorted
      .filter(item =>
        item.x >= header.description - 3 &&
        item.x < header.manufacturer - 3 &&
        item.y <= hsItem.y + 3 &&
        item.y >= lowerLimit
      )
      .sort((a, b) => {
        if (Math.abs(a.y - b.y) > 2) return b.y - a.y;
        return a.x - b.x;
      })
      .map(item => item.text);

    let description = descriptionParts
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    description = cleanDescription(description);

    if (!description) continue;

    rows.push({
      description,
      qty: qtyItem ? qtyItem.text.replace(/,/g, "") : "",
      unit: unitItem.text.toUpperCase(),
      hs,
      country: countryItem ? countryItem.text.toUpperCase() : ""
    });
  }

  return rows;
}

function findColumnPositions(items) {
  const findX = patterns => {
    const found = items.filter(item => {
      const text = item.text.toUpperCase().replace(/[^A-Z ]/g, " ");
      return patterns.some(pattern => text.includes(pattern));
    });

    return found.length
      ? Math.min(...found.map(item => item.x))
      : null;
  };

  const description = findX(["DESCRIPTION OF GOODS"]);
  const manufacturer = findX(["MANUFACTURER NAME", "MANUFACTURER"]);
  const country = findX(["COUNTRY"]);
  const hs = findX(["HS CODE"]);
  const qty = findX(["QTY"]);
  const unit = findX(["UNIT OF MEASURE"]);

  if (
    description === null ||
    manufacturer === null ||
    country === null ||
    hs === null ||
    qty === null ||
    unit === null
  ) {
    return null;
  }

  return {
    description,
    manufacturer,
    country,
    hs,
    qty,
    unit
  };
}

function cleanDescription(value) {
  return value
    .replace(/\s+/g, " ")
    .replace(/^(DESCRIPTION OF GOODS\s*)/i, "")
    .replace(/\s+(IN|IND|INDIA|US|USA|GB|UK)$/i, "")
    .trim();
}

// ============================================
// TEXT-BASED FALLBACK EXTRACTION
// ============================================

function reconstructLines(items) {
  const groups = [];

  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });

  for (const item of sorted) {
    let group = groups.find(g => Math.abs(g.y - item.y) <= 3);

    if (!group) {
      group = { y: item.y, items: [] };
      groups.push(group);
    }

    group.items.push(item);
  }

  return groups
    .sort((a, b) => b.y - a.y)
    .map(group =>
      group.items
        .sort((a, b) => a.x - b.x)
        .map(item => item.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);
}

function extractRowsByText(lines) {
  const results = [];

  const rowStart =
    /^\s*(\d+)\s+(\d+)\s+(PCS|PC|NOS|KG|SET|BOX|UNIT)\s+/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/g, " ").trim();

    const hsMatch = line.match(/\b(\d{8,10})\b/);
    if (!hsMatch) continue;

    const start = line.match(rowStart);
    if (!start) continue;

    const hs = hsMatch[1];
    const beforeHs = line.substring(0, hsMatch.index).trim();

    const countryMatch = line.match(
      /\b(IN|IND|INDIA|US|USA|GB|UK)\b/i
    );

    if (!countryMatch) continue;

    const afterUnit = beforeHs.substring(start[0].length);
    const description = cleanDescription(
      afterUnit.substring(0, countryMatch.index - start[0].length)
    );

    const tail = line.substring(hsMatch.index + hs.length);
    const tailNumbers = tail.match(/\d+(?:\.\d+)?/g) || [];

    if (!description) continue;

    // Description continuation on the following line.
    let finalDescription = description;

    const nextLine = lines[i + 1] || "";

    if (
      nextLine &&
      !rowStart.test(nextLine) &&
      !/\b\d{8,10}\b/.test(nextLine) &&
      !/SUBTOTAL|INVOICE TOTAL|SPECIAL INSTRUCTIONS/i.test(nextLine)
    ) {
      finalDescription += " " + nextLine.trim();
    }

    results.push({
      description: cleanDescription(finalDescription),
      qty: tailNumbers[1] || tailNumbers[0] || "",
      unit: start[3].toUpperCase(),
      hs,
      country: countryMatch[1].toUpperCase()
    });
  }

  return results;
}

function removeDuplicateItems(items) {
  const seen = new Set();

  return items.filter(item => {
    const key = [
      item.description,
      item.hs,
      item.qty
    ].join("|").toLowerCase();

    if (seen.has(key)) return false;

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

      input.addEventListener("input", () => {
        invoiceItems[index][field] = input.value;
      });

      td.appendChild(input);
      row.appendChild(td);
    });

    const td = document.createElement("td");
    const btn = document.createElement("button");

    btn.type = "button";
    btn.textContent = "Remove";
    btn.className = "delete-btn";

    btn.addEventListener("click", () => {
      invoiceItems.splice(index, 1);
      renderInvoiceItems();
    });

    td.appendChild(btn);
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

    if (!Array.isArray(manufacturers)) manufacturers = [];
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
    alert("Could not save manufacturer database in this browser.");
    console.error(error);
  }
}

function saveManufacturer() {
  const keywords = $("mfgKeywords").value
    .split(",")
    .map(x => x.trim().toLowerCase())
    .filter(Boolean);

  const record = {
    id: String(Date.now()),
    keywords,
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

  alert("Manufacturer details saved.");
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

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Delete";
    remove.className = "delete-btn";

    remove.addEventListener("click", () => {
      manufacturers = manufacturers.filter(x => x.id !== m.id);
      saveDatabase();
    });

    card.append(info, remove);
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
    const m = findManufacturer(item.description);

    return {
      "Description of Items": item.description,
      "End Use": m?.endUse || "",
      "Product Composition": m?.composition || "",
      "Manufacture Details": m
        ? [m.name, m.address].filter(Boolean).join(", ")
        : "",
      "Packing Type": m?.packing || ""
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
      const input = document.createElement("textarea");

      input.value = record[field] || "";

      input.addEventListener("input", () => {
        customsRows[index][field] = input.value;
      });

      td.appendChild(input);
      row.appendChild(td);
    });

    const td = document.createElement("td");
    const remove = document.createElement("button");

    remove.type = "button";
    remove.textContent = "Remove";
    remove.className = "delete-btn";

    remove.addEventListener("click", () => {
      customsRows.splice(index, 1);
      renderCustoms();
      $("downloadExcelBtn").disabled = !customsRows.length;
    });

    td.appendChild(remove);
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
    $("exportStatus").textContent = "Excel file downloaded successfully.";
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

    alert(validRecords.length + " manufacturer record(s) imported.");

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

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
```
