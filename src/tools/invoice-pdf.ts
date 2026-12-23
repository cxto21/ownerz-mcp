import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";

const clean=(v:unknown,max:number)=>String(v??"").replace(/[^\x20-\x7E\xA0-\xFF€]/g,"?").trim().slice(0,max);
function scaled(v:unknown,scale:number,field:string):bigint{
 const s=String(v??"").trim(); if(!/^\d+(\.\d+)?$/.test(s)) throw new OwnerzError("invalid_input",`${field} must be a non-negative decimal`);
 const [a,b=""]=s.split("."); if(b.length>scale) throw new OwnerzError("invalid_input",`${field} allows ${scale} decimal places`);
 return BigInt(a)*10n**BigInt(scale)+BigInt(b.padEnd(scale,"0")||"0");
}
const money=(cents:bigint,currency:string)=>`${currency} ${(cents/100n).toString()}.${(cents%100n).toString().padStart(2,"0")}`;
export function invoiceTotals(input:Record<string,unknown>){
 let raw=input.items; if(typeof raw==="string"){try{raw=JSON.parse(raw)}catch{throw new OwnerzError("invalid_input","items must be a JSON array")}}
 if(!Array.isArray(raw)||raw.length<1||raw.length>50) throw new OwnerzError("invalid_input","items must contain 1-50 entries");
 const items=raw.map((it:any,i:number)=>{
   const description=clean(it?.description,200); if(!description) throw new OwnerzError("invalid_input",`items[${i}].description is required`);
   const qtyMilli=scaled(it.quantity??it.qty,3,`items[${i}].quantity`); if(qtyMilli<=0n) throw new OwnerzError("invalid_input","quantity must be positive");
   const unitCents=scaled(it.unit_price??it.unit,2,`items[${i}].unit_price`);
   const lineCents=(qtyMilli*unitCents+500n)/1000n;
   return {description,quantity:String(it.quantity??it.qty),unit_price:String(it.unit_price??it.unit),line_cents:Number(lineCents)};
 });
 const subtotal=items.reduce((a,i)=>a+BigInt(i.line_cents),0n);
 const discountPercent=scaled(input.discount_percent??"0",4,"discount_percent");
 if(discountPercent>1000000n) throw new OwnerzError("invalid_input","discount_percent must be 0-100");
 let discount=(subtotal*discountPercent+500000n)/1000000n;
 if(input.discount_amount!==undefined&&input.discount_amount!=="") discount=scaled(input.discount_amount,2,"discount_amount");
 if(discount>subtotal) throw new OwnerzError("invalid_input","discount cannot exceed subtotal");
 const taxable=subtotal-discount;
 const taxPercent=scaled(input.tax_percent??"0",4,"tax_percent");
 if(taxPercent>1000000n) throw new OwnerzError("invalid_input","tax_percent must be 0-100");
 const tax=(taxable*taxPercent+500000n)/1000000n;
 return {items,subtotal_cents:Number(subtotal),discount_cents:Number(discount),tax_cents:Number(tax),total_cents:Number(taxable+tax)};
}
export const invoicePdfTool:ToolModule={
 manifest:{id:"invoice_pdf",family:"documents",title:"Invoice PDF",
  description:"Create a simple invoice PDF with exact decimal totals. Not tax or legal advice; verify local requirements.",
  taskKeywords:["invoice","billing","pdf","receipt","payment"],
  baseCredits:8,variableUnit:"call",variableCredits:0,execution:"hosted",availability:"live",
  privacyLevel:"sandbox",contentAccess:"ephemeral_plaintext",retention:"encrypted_until_expiry",transport:"hybrid_tls_where_negotiated",provider:"ownerz",
  input:{seller:"Seller name/details",client:"Client name/details",invoice_number:"Invoice number",date:"YYYY-MM-DD",due_date:"YYYY-MM-DD",items:"Array of {description,quantity,unit_price} (1-50)",tax_percent:"0-100",discount_percent:"0-100",discount_amount:"Optional fixed discount instead of percent",currency:"3-letter code, e.g. USD",notes:"Optional notes",payment_link:"Optional https payment link"},
  output:{pdf_base64:"Base64 PDF",totals:"Exact totals in cents",disclaimer:"Not tax/legal advice"}},
 async run(input){
  const seller=clean(input.seller,500),client=clean(input.client,500),number=clean(input.invoice_number,80);
  if(!seller||!client||!number) throw new OwnerzError("invalid_input","seller, client and invoice_number are required");
  const date=clean(input.date,10),due=clean(input.due_date,10);
  for(const [f,v] of [["date",date],["due_date",due]]) if(v&&!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new OwnerzError("invalid_input",`${f} must be YYYY-MM-DD`);
  const currency=clean(input.currency||"USD",3).toUpperCase(); if(!/^[A-Z]{3}$/.test(currency)) throw new OwnerzError("invalid_input","currency must be a 3-letter code");
  const paymentLink=clean(input.payment_link,500);
  if(paymentLink){let u:URL;try{u=new URL(paymentLink)}catch{throw new OwnerzError("invalid_input","payment_link must be an https URL")} if(u.protocol!=="https:") throw new OwnerzError("invalid_input","payment_link must be an https URL")}
  const totals=invoiceTotals(input); const notes=clean(input.notes,1000);
  const pdf=await PDFDocument.create();const font=await pdf.embedFont(StandardFonts.Helvetica);const bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  let page=pdf.addPage([595,842]);let y=790;
  const line=(text:string,size=11,b=false,x=50)=>{if(y<55){page=pdf.addPage([595,842]);y=790}page.drawText(text.slice(0,110),{x,y,size,font:b?bold:font,color:rgb(.08,.1,.14)});y-=size+7};
  line(`INVOICE ${number}`,22,true);y-=10;
  line(`Seller: ${seller}`);line(`Client: ${client}`);if(date)line(`Date: ${date}`);if(due)line(`Due: ${due}`);y-=12;
  line("Description                         Qty        Unit        Amount",11,true);
  for(const i of totals.items) line(`${i.description.padEnd(34).slice(0,34)} ${i.quantity.padStart(8)} ${money(BigInt(Math.round(Number(i.unit_price)*100)),currency).padStart(12)} ${money(BigInt(i.line_cents),currency).padStart(12)}`);
  y-=12;line(`Subtotal: ${money(BigInt(totals.subtotal_cents),currency)}`,12,true);
  if(totals.discount_cents)line(`Discount: -${money(BigInt(totals.discount_cents),currency)}`);
  if(totals.tax_cents)line(`Tax: ${money(BigInt(totals.tax_cents),currency)}`);
  line(`Total due: ${money(BigInt(totals.total_cents),currency)}`,15,true);
  if(paymentLink){y-=8;line(`Pay: ${paymentLink}`)}
  if(notes){y-=8;line(`Notes: ${notes}`)}
  y-=16;line("Generated with Ownerz. Not tax or legal advice.",9);
  const bytes=await pdf.save();
  return {pdf_base64:toBase64(bytes),invoice_number:number,currency,totals,disclaimer:"Not tax or legal advice. Verify local invoice, tax and legal requirements."};
 }
};
