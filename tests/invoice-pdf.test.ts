import {describe,expect,it} from "vitest";
import {invoiceTotals,invoicePdfTool} from "../src/tools/invoice-pdf";
describe("invoice_pdf",()=>{
 it("exact decimal totals",()=>{const t=invoiceTotals({items:[{description:"A",quantity:"1.5",unit_price:"10.01"},{description:"B",quantity:"2",unit_price:"0.10"}],discount_percent:"10",tax_percent:"21"});expect(t.subtotal_cents).toBe(1522);expect(t.discount_cents).toBe(152);expect(t.tax_cents).toBe(288);expect(t.total_cents).toBe(1658);});
 it("renders pdf",async()=>{const r:any=await invoicePdfTool.run!({seller:"S",client:"C",invoice_number:"INV-1",date:"2026-12-23",currency:"USD",items:[{description:"Work",quantity:"1",unit_price:"5.00"}],payment_link:"https://ownerz.naiamstudio.com/links"},undefined as any);expect(r.pdf_base64.length).toBeGreaterThan(100);expect(r.disclaimer).toMatch(/Not tax/);});
});
