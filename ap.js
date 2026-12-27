
// ===============================================
// CUSTOMS CLEARANCE AUTO DESCRIPTION GENERATOR
// ===============================================

const DB_KEY = "customs_manufacturer_database";

let invoiceItems = [];
let customsRows = [];
let manufacturers = [];

const $ = id => document.getElementById(id);

// PDF.js worker configuration
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

// ===============================================
// 1. LOAD MANUFACTURER DATABASE
// ===============================================

function loadManufacturers() {
  try {
    manufacturers = JSON.parse(localStorage.getItem(DB_KEY) || "[]");
  } catch {
    manufacturers = [];
  }

  renderManufacturers();
}

function saveDatabase() {
  localStorage.setItem(DB_KEY, JSON.stringify(manufacturers));
  renderManufacturers();
}

// ===============================================
// 2. PDF UPLOAD AND EXTRACTION
// ===============================================

$("extractBtn").addEventListener("click", extractInvoice);

async function extractInvoice() {
  const file = $("invoiceFile").files[0];

  if (!file) {
    alert("Please upload an invoice PDF.");
    return;
  }

  if (!window.pdfjsLib) {
    alert("PDF reader library could not load. Check your internet connection.");
    return;
  }

  $("fileStatus").textContent = "Reading invoice PDF...";

  $("extractBtn").disabled = true;

  try {
    const buffer = await file.arrayBuffer();

    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(buffer)
    }).promise;

    let lines = [];

    // Read each page and reconstruct lines using text positions
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();

      const groups = new Map();

      content.items.forEach(item => {
        if (!item.str || !item.str.trim()) return;

        const y = Math.round(item.transform[5] / 2) * 2;
        const x = item.transform[4];

        if (!groups.has(y)) groups.set(y, []);

        groups.get(y).push({
          x,
          text: item.str
        });
      });

      const pageLines = [...groups.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([y, items]) => {
          items.sort((a, b) => a.x - b.x);
          return items.map(item => item.text).join(" ");
        });

      lines.push(...pageLines);
    }

    const extracted = parseInvoiceLines(lines);

    if (extracted.length === 0) {
      $("fileStatus").textContent =
        "No item rows detected. Please add the invoice items manually.";

      if (invoiceItems.length === 0) addInvoiceItem();
    } else {
      invoiceItems = extracted;
      renderInvoiceItems();

      $("fileStatus").textContent =
        extracted.length + " item(s) extracted. Please verify the values.";
    }

  } catch (error) {
    console.error(error);

    $("fileStatus").textContent =
      "PDF extraction failed. Please add the items manually.";

    alert("Unable to read this PDF. It may be scanned or use an unsupported layout.");
  }

  $("extractBtn").disabled = false;
}

// ===============================================
// 3. PARSE INVOICE ITEM ROWS
// ===============================================

function parseInvoiceLines(lines) {
  const results = [];

  const units = ["PCS", "PC", "NOS", "KG", "SET", "BOX", "UNIT"];

  for (const originalLine of lines) {
    const line = originalLine.replace(/\s+/g, " ").trim();

    // Example:
    // 1 1 PCS GREEN TEA POWDER IN 0.10
    // 0902400000 8 300.00 2400.00

    const pattern =
      /^(\d+)\s+(\d+)\s+([A-Z]+)\s+(.+?)\s+([A-Z]{2,3})\s+([\d.]+)\s+(\d{6,10})\s+([\d.]+)\s+([\d,.]+)\s+([\d,.]+)$/i;

    const match = line.match(pattern);

    if (!match) continue;

    if (!units.includes(match[3].toUpperCase())) continue;

    const description = match[4].trim();

    if (!description) continue;

    results.push({
      description: description,
      qty: match[8],
      unit: match[3].toUpperCase(),
      hs: match[7],
      country: match[5]
    });
  }

  return results;
}

// ===============================================
// 4. ADD INVOICE ITEMS MANUALLY
// ===============================================

$("addItemBtn").addEventListener("click", () => {
  addInvoiceItem();
});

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

// ===============================================
// 5. DISPLAY INVOICE ITEMS
// ===============================================

function renderInvoiceItems() {
  const body = $("invoiceTable");

  body.innerHTML = "";

  invoiceItems.forEach((item, index) => {
    const row = document.createElement("tr");

    const fields = [
      ["description", item.description],
      ["qty", item.qty],
      ["unit", item.unit],
      ["hs", item.hs],
      ["country", item.country]
    ];

    fields.forEach(([field, value]) => {
      const td = document.createElement("td");
      const input = document.createElement("input");

      input.value = value || "";
      input.addEventListener("input", () => {
        invoiceItems[index][field] = input.value;
      });

      td.appendChild(input);
      row.appendChild(td);
    });

    const actionCell = document.createElement("td");
    const remove = document.createElement("button");

    remove.textContent = "Remove";
    remove.className = "delete-btn";

    remove.addEventListener("click", () => {
      invoiceItems.splice(index, 1);
      renderInvoiceItems();
    });

    actionCell.appendChild(remove);
    row.appendChild(actionCell);

    body.appendChild(row);
  });

  if (invoiceItems.length === 0) {
    body.innerHTML =
      '<tr><td colspan="6">No invoice items extracted.</td></tr>';
  }
}

// ===============================================
// 6. SAVE MANUFACTURER DETAILS
// ===============================================

$("saveMfgBtn").addEventListener("click", saveManufacturer);

function saveManufacturer() {
  const keywords = $("mfgKeywords").value
    .split(",")
    .map(x => x.trim().toLowerCase())
    .filter(Boolean);

  const manufacturer = {
    id: Date.now().toString(),

    keywords: keywords,

    name: $("mfgName").value.trim(),

    address: $("mfgAddress").value.trim(),

    endUse: $("mfgEndUse").value.trim(),

    composition: $("mfgComposition").value.trim(),

    packing: $("mfgPacking").value.trim()
  };

  if (
    keywords.length === 0 ||
    !manufacturer.name ||
    !manufacturer.address
  ) {
    alert("Enter product keywords, manufacturer name and address.");
    return;
  }

  manufacturers.push(manufacturer);

  saveDatabase();

  [
    "mfgKeywords",
    "mfgName",
    "mfgAddress",
    "mfgEndUse",
    "mfgComposition",
    "mfgPacking"
  ].forEach(id => $(id).value = "");

  alert("Manufacturer details saved successfully.");
}

// ===============================================
// 7. DISPLAY MANUFACTURER DATABASE
// ===============================================

function renderManufacturers() {
  const list = $("manufacturerList");

  list.innerHTML = "";

  manufacturers.forEach(manufacturer => {
    const card = document.createElement("div");

    card.className = "manufacturer-card";

    const info = document.createElement("div");

    const name = document.createElement("strong");
    name.textContent = manufacturer.name;

    const keywords = document.createElement("p");
    keywords.textContent =
      "Keywords: " + manufacturer.keywords.join(", ");

    const address = document.createElement("p");
    address.textContent = manufacturer.address;

    info.append(name, keywords, address);

    const remove = document.createElement("button");
    remove.textContent = "Delete";
    remove.className = "delete-btn";

    remove.addEventListener("click", () => {
      manufacturers = manufacturers.filter(
        m => m.id !== manufacturer.id
      );

      saveDatabase();
    });

    card.append(info, remove);

    list.appendChild(card);
  });
}

// ===============================================
// 8. MATCH MANUFACTURER WITH PRODUCT
// ===============================================

function findManufacturer(description) {
  const product = description.toLowerCase().trim();

  let matches = [];

  manufacturers.forEach(manufacturer => {
    manufacturer.keywords.forEach(keyword => {
      const key = keyword.toLowerCase().trim();

      if (!key) return;

      // Exact phrase or keyword contained in product description
      if (
        product === key ||
        product.includes(key)
      ) {
        matches.push({
          manufacturer: manufacturer,
          score: key.length
        });
      }
    });
  });

  matches.sort((a, b) => b.score - a.score);

  return matches.length
    ? matches[0].manufacturer
    : null;
}

// ===============================================
// 9. GENERATE CUSTOMS DESCRIPTIONS
// ===============================================

$("generateBtn").addEventListener("click", generateDescriptions);

function generateDescriptions() {
  if (invoiceItems.length === 0) {
    alert("Please upload an invoice or add items manually.");
    return;
  }

  customsRows = invoiceItems.map(item => {
    const manufacturer = findManufacturer(item.description);

    return {
      "Description of Items": item.description,

      "End Use": manufacturer?.endUse || "",

      "Product Composition": manufacturer?.composition || "",

      "Manufacture Details": manufacturer
        ? manufacturer.name + ", " + manufacturer.address
        : "",

      "Packing Type": manufacturer?.packing || ""
    };
  });

  renderCustomsDescriptions();

  $("downloadExcelBtn").disabled = customsRows.length === 0;

  const unmatched = customsRows.filter(
    row => !row["Manufacture Details"]
  ).length;

  $("exportStatus").textContent = unmatched
    ? unmatched + " item(s) need manufacturer details."
    : "Manufacturer details matched. Please review the output.";
}

// ===============================================
// 10. DISPLAY AND EDIT CUSTOMS OUTPUT
// ===============================================

function renderCustomsDescriptions() {
  const body = $("customsTableBody");

  body.innerHTML = "";

  const fields = [
    "Description of Items",
    "End Use",
    "Product Composition",
    "Manufacture Details",
    "Packing Type"
  ];

  customsRows.forEach((item, index) => {
    const row = document.createElement("tr");

    fields.forEach(field => {
      const td = document.createElement("td");

      const textarea = document.createElement("textarea");

      textarea.value = item[field] || "";

      textarea.addEventListener("input", () => {
        customsRows[index][field] = textarea.value;
      });

      td.appendChild(textarea);
      row.appendChild(td);
    });

    const action = document.createElement("td");

    const remove = document.createElement("button");

    remove.textContent = "Remove";
    remove.className = "delete-btn";

    remove.addEventListener("click", () => {
      customsRows.splice(index, 1);
      renderCustomsDescriptions();

      $("downloadExcelBtn").disabled =
        customsRows.length === 0;
    });

    action.appendChild(remove);
    row.appendChild(action);

    body.appendChild(row);
  });

  if (customsRows.length === 0) {
    body.innerHTML =
      '<tr><td colspan="6">No descriptions generated yet.</td></tr>';
  }
}

// ===============================================
// 11. EXPORT TO EXCEL
// ===============================================

$("downloadExcelBtn").addEventListener("click", downloadExcel);

function downloadExcel() {
  if (customsRows.length === 0) {
    alert("No customs descriptions available.");
    return;
  }

  if (!window.XLSX) {
    alert("Excel library could not load. Check your internet connection.");
    return;
  }

  const headers = [
    "Description of Items",
    "End Use",
    "Product Composition",
    "Manufacture Details",
    "Packing Type"
  ];

  const worksheet = XLSX.utils.json_to_sheet(
    customsRows,
    { header: headers }
  );

  worksheet["!cols"] = [
    { wch: 28 },
    { wch: 30 },
    { wch: 42 },
    { wch: 55 },
    { wch: 42 }
  ];

  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    "Customs Descriptions"
  );

  XLSX.writeFile(
    workbook,
    "Customs_Clearance_Descriptions.xlsx"
  );

  $("exportStatus").textContent = "Excel file downloaded.";
}

// ===============================================
// 12. EXPORT MANUFACTURER DATABASE
// ===============================================

$("exportDbBtn").addEventListener("click", () => {
  const blob = new Blob(
    [JSON.stringify(manufacturers, null, 2)],
    { type: "application/json" }
  );

  downloadFile(blob, "manufacturer-database.json");
});

// ===============================================
// 13. IMPORT MANUFACTURER DATABASE
// ===============================================

$("importDbFile").addEventListener("change", async event => {
  const file = event.target.files[0];

  if (!file) return;

  try {
    const imported = JSON.parse(await file.text());

    if (!Array.isArray(imported)) {
      throw new Error("Invalid database format");
    }

    imported.forEach(record => {
      if (
        record &&
        Array.isArray(record.keywords) &&
        record.name &&
        record.address
      ) {
        manufacturers.push({
          ...record,
          id: record.id || Date.now().toString() + Math.random()
        });
      }
    });

    saveDatabase();

    alert("Manufacturer database imported successfully.");

  } catch (error) {
    alert("Unable to import this JSON file.");
  }

  event.target.value = "";
});

// ===============================================
// 14. DOWNLOAD HELPER
// ===============================================

function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = filename;

  link.click();

  URL.revokeObjectURL(url);
}

// ===============================================
// 15. INITIALIZE WEBSITE
// ===============================================

loadManufacturers();
