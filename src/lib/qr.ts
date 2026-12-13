/** A QR code as rows of "0"/"1" (made on the server; the page only draws the squares). */
import qrcode from "qrcode-generator";

export function qrRows(text: string): string[] {
  const q = qrcode(0, "M"); // 0 = the smallest size that holds the text
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (q.isDark(r, c) ? "1" : "0")).join(""));
}
