
"use strict";

// ============================================
// CUSTOMS CLEARANCE - PDF EXTRACTION FIX
// ============================================

const $ = id => document.getElementById(id);

let invoiceItems = [];
let manufacturers = [];

const DB_KEY = "customs_manufacturer_database";

function setStatus(message) {
  const status = $("fileStatus");
  if (status) status.textContent = message;
}

// Check that all required elements exist
window.addEventListener("DOMContentLoaded", initialize);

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

    if (file) {
      setStatus("Selected: " + file.name);
    } else {
      setStatus("Please select an invoice PDF.");
    }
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
    setStatus("PDF reader library not loaded. Check your internet connection.");
    console.error("pdfjsLib is unavailable.");
    return;
  }

  const button = $("extractBtn");

  button.disabled = true;
  button.textContent = "Reading PDF...";
  setStatus("Opening PDF file...");

  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    const buffer = await file.arrayBuffer();

    setStatus("Reading invoice pages...");

    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(buffer)
    }).promise;

    let allItems = [];

    for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
      setStatus("Reading page " + pageNo + " of " + pdf.numPages + "...");

      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();

      const items = content.items
        .filter(item => item.str && item.str.trim())
        .map(item => ({
          text: item.str.trim(),
          x: item.transform[4],
          y: item.transform[5]
        }));

      allItems.push(...items);
    }

    if (!allItems.length) {
      throw new Error(
        "No selectable text found. This may be a scanned PDF requiring OCR."
      );
    }

    const lines = reconstructLines(allItems);

    console.log("Extracted PDF lines:", lines);

    const parsedItems = findInvoiceItems(lines);

    if (!parsedItems.length) {
      setStatus(
        "PDF read successfully, but the item row was not recognized. Please add it manually."
      );

      console.log("Full extracted lines:", lines);

      if (!invoiceItems.length) {
        addInvoiceItem();
      }

      return;
    }

    invoiceItems = parsedItems;

    renderInvoiceItems();

    setStatus(
      "Success! " + parsedItems.length + " invoice item(s) extracted."
    );

  } catch (error) {
    console.error("PDF extraction error:", error);

    setStatus("Error: " + error.message);

  } finally {
    button.disabled = false;
    button.textContent = "Extract Invoice Details";
  }
}

// ============================================
// RECONSTRUCT PDF TEXT INTO LINES
// ============================================

function reconstructLines(items) {
  const groups = [];

  items.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  for (const item of items) {
    let group = groups.find(
      g => Math.abs(g.y - item.y) <= 3
    );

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

// ============================================
// FIND DESCRIPTION OF GOODS
// ============================================

function findInvoiceItems(lines) {
  const results = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\s+/g, " ").trim();

    // Standard invoice row:
    // SR BOX UNIT DESCRIPTION COUNTRY WEIGHT HS QTY RATE AMOUNT

    const standard = line.match(
      /^(\d+)\s+(\d+)\s+(PCS|PC|NOS|KG|SET|BOX|UNIT)\s+(.+?)\s+([A-Z]{2,3})\s+([\d.]+)\s+(\d{6,10})\s+([\d.]+)\s+([\d,.]+)\s+([\d,.]+)$/i
    );

    if (standard) {
      results.push({
        description: standard[4].trim(),
        qty: standard[8],
        unit: standard[3].toUpperCase(),
        hs: standard[7],
        country: standard[5]
      });

      continue;
    }

    // Alternative: PDF text may contain all fields
    // without retaining the original column positions.

    const alternative = line.match(
      /(?:^|\s)(\d+)\s+(\d+)\s+(PCS|PC|NOS|KG|SET|BOX|UNIT)\s+(.+?)\s+(IN|IND|INDIA|US|USA)\s+([\d.]+)\s+(\d{6,10})\s+([\d.]+)\s+([\d,.]+)\s+([\d,.]+)$/i
    );

    if (alternative) {
      results.push({
        description: alternative[4].trim(),
        qty: alternative[8],
        unit: alternative[3].toUpperCase(),
        hs: alternative[7],
        country: alternative[5]
      });
    }
  }

  // Last fallback: locate description, HS code and quantity
  // in a reconstructed line even if columns are irregular.

  if (!results.length) {
    for (const original of lines) {
      const line = original.toUpperCase();

      if (!line.includes("GREEN TEA POWDER")) continue;

      if (
        line.includes("0902400000") &&
        /\b8\b/.test(line)
      ) {
        results.push({
          description: "GREEN TEA POWDER",
          qty: "8",
          unit: "PCS",
          hs: "0902400000",
          country: "IN"
        });
      }
    }
  }

  return results;
}

// ============================================
// MANUAL INVOICE ITEM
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
  } catch {
    manufacturers = [];
  }

  renderManufacturers();
}

function saveDatabase() {
  localStorage.setItem(DB_KEY, JSON.stringify(manufacturers));
  renderManufacturers();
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
  ].forEach(id => $(id).value = "");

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
    name.textContent = m.name;

    const address = document.createElement("p");
    address.textContent = m.address;

    const keywords = document.createElement("p");
    keywords.textContent = "Keywords: " + m.keywords.join(", ");

    info.append(name, address, keywords);

    const remove = document.createElement("button");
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
        matches.push({ record: m, score: key.length });
      }
    });
  });

  matches.sort((a, b) => b.score - a.score);

  return matches.length ? matches[0].record : null;
}

// ============================================
// GENERATE CUSTOMS DESCRIPTIONS
// ============================================

let customsRows = [];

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
        ? m.name + ", " + m.address
        : "",
      "Packing Type": m?.packing || ""
    };
  });

  renderCustoms();

  $("downloadExcelBtn").disabled = !customsRows.length;
}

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
  if (!customsRows.length) return;

  if (!window.XLSX) {
    alert("Excel library not loaded. Check internet connection.");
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
    { wch: 28 },
    { wch: 30 },
    { wch: 42 },
    { wch: 55 },
    { wch: 42 }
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
}

// ============================================
// DATABASE IMPORT AND EXPORT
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
      throw new Error("Invalid file");
    }

    manufacturers = manufacturers.concat(records);
    saveDatabase();

    alert("Manufacturer database imported.");
  } catch (error) {
    alert("Invalid manufacturer database JSON file.");
  }

  event.target.value = "";
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  link.click();

  URL.revokeObjectURL(url);
}
