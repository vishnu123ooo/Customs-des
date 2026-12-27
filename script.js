/* Customs Clearance Description Generator - browser-side demo */
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

const pdfInput = document.getElementById("pdfFile");
const extractBtn = document.getElementById("extractBtn");
const clearBtn = document.getElementById("clearBtn");
const fileStatus = document.getElementById("fileStatus");
const rawText = document.getElementById("rawText");
const itemsBody = document.getElementById("itemsBody");
const manufacturerInput = document.getElementById("manufacturer");
const manufacturerAddressInput = document.getElementById("manufacturerAddress");
const exportStatus = document.getElementById("exportStatus");
let invoiceText = "";

function addRow(data = {}) {
  const template = document.getElementById("rowTemplate");
  const row = template.content.firstElementChild.cloneNode(true);
  row.querySelectorAll("[data-field]").forEach(field => {
    const key = field.dataset.field;
    field.value = data[key] || "";
  });
  row.querySelector(".remove-row").addEventListener("click", () => {
    row.remove();
    if (!itemsBody.children.length) addRow();
  });
  itemsBody.appendChild(row);
}
function readRows() {
  return [...itemsBody.querySelectorAll("tr")].map(row => {
    const val = key => row.querySelector(`[data-field="${key}"]`).value.trim();
    return {description:val("description"),endUse:val("endUse"),composition:val("composition"),manufacturer:val("manufacturer"),packing:val("packing")};
  }).filter(r => Object.values(r).some(Boolean));
}
function setStatus(el, message, type="") { el.textContent = message; el.className = "status " + type; }

addRow({
  description:"Tea Powder",
  endUse:"Used for Drinking Tea",
  composition:"Tea Powder for personal use - made from tea leaves",
  manufacturer:"Jivraj Tea Ltd - 501, 5th Floor, Union Heights, Maharana Pratap Rd, Vesu, Surat, Gujarat 395007",
  packing:"All the materials are packed in a carton box with bubble wrap cover"
});

pdfInput.addEventListener("change", () => {
  const file = pdfInput.files[0];
  if (!file) return;
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    setStatus(fileStatus, "Please select a PDF file.", "error"); extractBtn.disabled = true; return;
  }
  setStatus(fileStatus, `${file.name} selected · ${(file.size/1024/1024).toFixed(2)} MB`, "success");
  extractBtn.disabled = false;
});
const dropzone = document.getElementById("dropzone");
["dragenter","dragover"].forEach(evt => dropzone.addEventListener(evt, e => {e.preventDefault();dropzone.classList.add("drag");}));
["dragleave","drop"].forEach(evt => dropzone.addEventListener(evt, e => {e.preventDefault();dropzone.classList.remove("drag");}));
dropzone.addEventListener("drop", e => {
  const file = e.dataTransfer.files[0];
  if (!file) return;
  if (!file.name.toLowerCase().endsWith(".pdf")) {setStatus(fileStatus,"Please drop a PDF file.","error");return;}
  const transfer = new DataTransfer(); transfer.items.add(file); pdfInput.files = transfer.files; pdfInput.dispatchEvent(new Event("change"));
});

extractBtn.addEventListener("click", async () => {
  const file = pdfInput.files[0];
  if (!file) return;
  if (!window.pdfjsLib) {setStatus(fileStatus,"PDF reader library could not load. Check your internet connection.","error");return;}
  extractBtn.disabled = true; extractBtn.textContent = "Reading PDF…";
  try {
    const bytes = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({data:bytes}).promise;
    let pages = [];
    for (let n=1; n<=pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => item.str).join(" "));
    }
    invoiceText = pages.join("\n\n");
    rawText.textContent = invoiceText || "No selectable text found. This may be a scanned PDF; enter details manually or add OCR in a future backend version.";
    const inferred = inferItems(invoiceText);
    if (inferred.length) {
      itemsBody.innerHTML = "";
      inferred.forEach(item => addRow(item));
      setStatus(fileStatus, `Read ${pdf.numPages} page(s). Found ${inferred.length} possible item line(s). Please verify all extracted details.`, "success");
    } else {
      setStatus(fileStatus, `Read ${pdf.numPages} page(s), but could not confidently identify item rows. Please enter the details manually.`, "success");
    }
    const mfg = findManufacturer(invoiceText);
    if (mfg && !manufacturerInput.value) manufacturerInput.value = mfg;
  } catch (err) {
    console.error(err); setStatus(fileStatus,"Could not read this PDF. Try another text-based PDF or enter the details manually.","error");
  } finally { extractBtn.disabled = false; extractBtn.textContent = "Extract invoice text"; }
});

/* Conservative starter heuristics: the user must verify the result. */
function findManufacturer(text) {
  const lines = text.split(/\n/).map(s=>s.trim()).filter(Boolean);
  const idx = lines.findIndex(s=>/manufacturer|manufactured by|mfg\.?\s*by|producer/i.test(s));
  if (idx >= 0) return lines.slice(idx, Math.min(idx+4, lines.length)).join(", ").slice(0,500);
  return "";
}
function inferItems(text) {
  if (!text.trim()) return [];
  const lines = text.split(/\n/).map(s=>s.trim()).filter(s=>s.length>2);
  const candidates = [];
  for (const line of lines) {
    if (/^(description|item description|product|goods|invoice|quantity|qty|amount|total|subtotal|hs code|hsn)/i.test(line)) continue;
    if (line.length < 4 || line.length > 140) continue;
    if (/\b\d+([.,]\d+)?\s*(pcs|pieces|kg|kgs|g|gm|boxes|cartons|sets|nos)\b/i.test(line) || /^[A-Z][A-Za-z0-9 ,&()\/.-]{3,70}$/.test(line)) {
      if (!candidates.includes(line)) candidates.push(line);
    }
  }
  return candidates.slice(0,30).map(description => ({
    description,
    endUse:"",
    composition:"",
    manufacturer:"",
    packing:""
  }));
}
function applyManufacturerFallback() {
  const name = manufacturerInput.value.trim();
  const address = manufacturerAddressInput.value.trim();
  const fallback = [name,address].filter(Boolean).join(" - ");
  if (!fallback) return;
  itemsBody.querySelectorAll('textarea[data-field="manufacturer"]').forEach(field => {if (!field.value.trim()) field.value = fallback;});
}
manufacturerInput.addEventListener("change", applyManufacturerFallback);
manufacturerAddressInput.addEventListener("change", applyManufacturerFallback);

document.getElementById("addRowBtn").addEventListener("click",()=>addRow());
document.getElementById("addRowBtnBottom").addEventListener("click",()=>addRow());
clearBtn.addEventListener("click",()=>{
  pdfInput.value=""; invoiceText=""; rawText.textContent="Extracted text will appear here after upload.";
  manufacturerInput.value="";manufacturerAddressInput.value="";
  itemsBody.innerHTML="";addRow();extractBtn.disabled=true;
  setStatus(fileStatus,"Cleared. No invoice uploaded yet.");setStatus(exportStatus,"");
});

document.getElementById("exportBtn").addEventListener("click",()=>{
  const rows=readRows();
  if(!rows.length){setStatus(exportStatus,"Add at least one item before exporting.","error");return;}
  if(!window.XLSX){setStatus(exportStatus,"Excel export library could not load. Check your internet connection.","error");return;}
  applyManufacturerFallback();
  const finalRows=readRows();
  const data=finalRows.map(r=>({
    "Description of Items":r.description,
    "End Use":r.endUse,
    "Product Composition":r.composition,
    "Manufacture Details":r.manufacturer,
    "Packing Type":r.packing
  }));
  const sheet=XLSX.utils.json_to_sheet(data);
  sheet["!cols"]=[{wch:26},{wch:28},{wch:42},{wch:52},{wch:42}];
  sheet["!rows"]=data.map(()=>({hpt:48}));
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,sheet,"Customs Descriptions");
  XLSX.writeFile(book,"Customs_Clearance_Descriptions.xlsx");
  setStatus(exportStatus,`Excel file generated with ${data.length} item(s). Verify details before submitting to customs.`,"success");
});
