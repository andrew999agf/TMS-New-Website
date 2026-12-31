import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { launchBrowser } from "@/lib/engagement/docx2pdf";

/** The NOP logo as a data URL, so the PDF engine never has to fetch it over the network. */
export async function logoDataUrl(): Promise<string> {
  try {
    const png = await readFile(join(process.cwd(), "public/nop-brand/nop-logo-horizontal.png"));
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return "";
  }
}

/** Print an HTML document to PDF with the same engine the engagement letters use. */
export async function htmlToPdf(html: string): Promise<Buffer> {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}
