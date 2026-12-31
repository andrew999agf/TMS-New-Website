/**
 * Automatic filing for NOP documents: from a file's name and folder, suggest a
 * title, category, property, year and whether it is highly confidential. It is
 * a suggestion only; the owner reviews every row before anything is saved.
 * Runs in the browser (no server code, no AI).
 */

export type FilingHint = { code: string; address: string; words: string[] };
export type Filing = { title: string; category: string; propertyCode: string | null; taxYear: number | null; highlyConfidential: boolean; notes: string | null };

const RULES: [RegExp, string][] = [
  [/\b(ein|ss-?4|cp ?575|irs letter|company ?details|coinfo)\b|\bein\b/, "Company records"],
  [/cert(ificate)?[ -]?of[ -]?formation|certofformation|company[ -]?agreement|coagr|operating agreement|\bsos\b|franchise|public information report|\bpir\b|minutes|consent/, "Company records"],
  [/settlement|closing|\bdeed\b(?! of trust)|title (policy|commitment)|earnest money|\bhud\b|\balta\b|warranty deed|purchase contract/, "Deeds and closings"],
  [/deed of trust|\bnote\b|loan|amortization|promissory|payoff|lien release/, "Loans"],
  [/insurance|policy|binder|declarations|\bdec page|honeycomb|amtrust|premium invoice|\binvoice\b.*(polic|insur|honeycomb)/, "Insurance"],
  [/appraisal|\bcad\b|\btad\b|property (search|information)|tax statement|protest|taxes? overview|rendition|(bosque|tarrant|county) record/, "Property tax"],
  [/sublease|lease|rental agreement|tenant|estoppel/, "Leases"],
  [/1065|k-1|1040|tax return|taxable income|tax package|general ledger|financial statements|trial balance|1099|w-9/, "Tax returns"],
  [/bank statement|statement.*\d{4}|account-\d{4}|\.csv$/, "Bank statements"],
  [/receipt|paid invoice/, "Receipts"],
  [/\bbill\b|invoice|utility|electric|water bill/, "Bills"],
  [/survey|plat|floor ?plan|site plan|planner|blueprint/, "Surveys and plans"],
  [/template|letterhead|ltr[ -]header|ltr[ -]footer|envelope|business card|logo|original-forms|\bform\b|standard/, "Templates"],
  [/photo|picture|img_|street ?view|\.(jpe?g|heic)$/, "Photos"],
];

const clean = (s: string) => s
  .replace(/(\.(pdf|png|jpe?g|gif|webp|heic|docx?|xlsx?|txt|csv|md))+$/i, "").replace(/\.[a-z]{2,4}$/i, "")
  .replace(/^[0-9a-f]{8}-/, "")
  .replace(/[_]+/g, " ").replace(/\s*-{2,}\s*/g, " - ")
  .replace(/(?<!\d)-(?=\S)|(?<=\S)-(?!\d)/g, (m, i, all) => (/\d/.test(all[i - 1] ?? "") && /\d/.test(all[i + 1] ?? "") ? m : " "))
  .replace(/\s+/g, " ")
  .replace(/\s*\(\d+\)$/, "").replace(/(?<!\b(?:page|part|no|vol|exhibit|schedule))\s+1$/i, "").trim();

function yearOf(text: string): number | null {
  const full = /(?<!\d)(20[1-3]\d)(?!\d)/.exec(text) ?? /(?<!\d)(20[1-3]\d)(?=[01]\d[0-3]\d)/.exec(text);
  if (full) return Number(full[1]);
  const span = /(?<!\d)(\d{2})[-–](\d{2})(?!\d)/.exec(text);
  if (span && Number(span[2]) === Number(span[1]) + 1 && Number(span[1]) >= 15 && Number(span[1]) <= 39) return 2000 + Number(span[1]);
  return null;
}

/** path: the file's name, with any folders from a zip ("115-w-river/Rental-Planner-2026.pdf"). */
export function classifyFile(path: string, hints: FilingHint[]): Filing {
  const parts = path.split("/").filter(Boolean);
  const name = parts[parts.length - 1] ?? path;
  const folders = parts.slice(0, -1);
  const lower = path.toLowerCase().replace(/[_]+/g, " ");
  const nameLower = name.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  const folderLower = folders.join(" ").toLowerCase().replace(/[-_]+/g, " ");
  const isTemplate = /template|original forms|brand/.test(folderLower) || /template|\bstandard\b|^nop 0\d /.test(nameLower);
  const isProspect = folders.some((f) => /^prospects?$/i.test(f));

  let category = "";
  if (isProspect) category = "Prospects";
  else if (isTemplate) category = "Templates";
  else {
    // The file name decides first; the folder only when the name says nothing.
    for (const [re, cat] of RULES) if (re.test(nameLower)) { category = cat; break; }
    if (!category) {
      const folder = folderLower;
      if (/company|sos/.test(folder)) category = "Company records";
      else if (/bank/.test(folder)) category = "Bank statements";
      else if (/forms|brand|template/.test(folder)) category = "Templates";
      else if (/\.(png|jpe?g|heic|webp)$/i.test(name)) category = "Photos";
    }
  }

  let propertyCode: string | null = null;
  if (!isProspect) {
    let best = 0;
    for (const h of hints) {
      const score = h.words.reduce((t, w) => t + (new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[ -]?")}([^a-z0-9]|$)`).test(lower) ? (/^\d+$/.test(w) ? 2 : 1) : 0), 0);
      if (score > best) { best = score; propertyCode = h.code; }
    }
    if (category === "Company records" || category === "Templates") propertyCode = null;
  }

  const highlyConfidential = /\bein\b|ss-?4|cp ?575|social security|\bssn\b|confidential/.test(nameLower);
  let title = clean(name);
  if (isProspect && folders.length > 1) title = `${folders[1].replace(/^\d{4}-/, "")}: ${title}`;
  return {
    title: title || name,
    category,
    propertyCode,
    taxYear: category === "Templates" ? null : yearOf(name) ?? (isProspect ? yearOf(folders[1] ?? "") : null),
    highlyConfidential,
    notes: folders.length ? `From the folder ${folders.join(" / ")}` : null,
  };
}

/** Skip system files a zip carries along. */
export function ignorable(path: string): boolean {
  const name = path.split("/").pop() ?? "";
  return !name || name.startsWith(".") || path.includes("__MACOSX/") || /^(thumbs\.db|desktop\.ini)$/i.test(name);
}

export function mimeFor(name: string): string {
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  return ({ pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic",
    txt: "text/plain", csv: "text/csv", md: "text/markdown",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc: "application/msword",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls: "application/vnd.ms-excel" } as Record<string, string>)[ext] ?? "application/octet-stream";
}
