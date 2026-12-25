// Everyday tools: one definition drives catalog cards, SEO landings,
// the focused local page, and agent-link presets. Local tools run in the
// browser and are free; hosted tools are registered separately in
// src/tools/everyday-hosted.ts; stored objects live in everyday-objects.ts.
export type EverydayKind = "local" | "hosted" | "stored" | "gated";
export interface EverydayToolDef {
  id: string; title: string; family: "documents" | "media" | "security" | "agents" | "account" | "games";
  description: string; keywords: string[]; kind: EverydayKind; accept?: string; multiple?: boolean;
}
const d = (id: string, title: string, family: EverydayToolDef["family"], kind: EverydayKind, description: string, keywords: string[], accept?: string, multiple?: boolean): EverydayToolDef =>
  ({ id, title, family, kind, description, keywords, accept, multiple });

export const EVERYDAY_TOOLS: EverydayToolDef[] = [
  // A. PDF / HEIC / GIF
  d("pdf_merge","Merge PDF","documents","local","Combine PDFs in your browser in the order you choose. Nothing uploads; real PDF bytes are verified.",["merge","pdf","combine"],".pdf,application/pdf",true),
  d("pdf_split","Split PDF","documents","local","Extract a page range from a PDF locally and download the new PDF. Nothing uploads.",["split","pdf","extract","pages"],".pdf,application/pdf"),
  d("pdf_compress","Compress PDF","documents","local","Shrink a PDF locally by optimizing structure or rasterizing pages at a chosen quality. Raster mode can drop selectable text and says so before export.",["compress","pdf","shrink","smaller"],".pdf,application/pdf"),
  d("pdf_rotate_pages","Rotate PDF Pages","documents","local","Rotate all or selected PDF pages locally. Nothing uploads.",["rotate","pdf","pages"],".pdf,application/pdf"),
  d("pdf_organize_pages","Remove and Reorder PDF Pages","documents","local","Keep pages in an exact order such as 3,1,4-6 and remove the rest, locally.",["remove","reorder","pdf","pages","organize"],".pdf,application/pdf"),
  d("pdf_to_images","PDF to Images","documents","local","Render PDF pages to PNG or JPEG locally, one image or a ZIP. Nothing uploads.",["pdf","jpg","png","images","convert"],".pdf,application/pdf"),
  d("images_to_pdf","Images to PDF","documents","local","Turn JPEG, PNG, WebP, or GIF images into one PDF locally, in order.",["images","jpg","png","pdf","convert"],"image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif",true),
  d("pdf_sign_fill","Sign and Fill PDF","documents","local","Fill PDF form fields and add a typed or drawn signature locally. This is a visual signature, not a qualified digital signature.",["sign","fill","pdf","form","signature"],".pdf,application/pdf"),
  d("pdf_password_protect","Password Protect PDF","documents","local","Encrypt your own PDF with a password locally. Keep the password: Ownerz cannot recover it.",["password","protect","encrypt","pdf"],".pdf,application/pdf"),
  d("pdf_to_word","PDF to Word","documents","local","Extract PDF text into an editable Word document locally. Layout is simplified; scanned PDFs need OCR first.",["pdf","word","docx","convert"],".pdf,application/pdf"),
  d("office_to_pdf","Word, Excel, PowerPoint to PDF","documents","local","Convert DOCX, XLSX, or PPTX text and tables to a readable PDF locally. Complex layout, charts, and animations are simplified.",["word","excel","powerpoint","docx","xlsx","pptx","pdf"],".docx,.xlsx,.pptx"),
  d("ocr_searchable_pdf","OCR Searchable PDF","documents","gated","OCR searchable PDF is gated until page rendering plus per-page OCR can be verified end to end at an exact quote. OCR image is live for single pages.",["ocr","searchable","pdf","scan"],".pdf,application/pdf"),
  d("heic_to_jpg","HEIC to JPG","media","local","Convert HEIC or HEIF photos to JPEG locally. Metadata is not copied. A decoder downloads only if your browser cannot decode HEIC itself.",["heic","heif","jpg","jpeg","iphone"],".heic,.heif,image/heic,image/heif",true),
  d("video_to_gif","Video to GIF","media","local","Turn a short video segment into a looping GIF locally. Nothing uploads.",["video","gif","convert","loop"],"video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"),
  // B. Image / creator
  d("image_batch_convert","Batch Convert Images","media","local","Convert many JPEG, PNG, WebP, or GIF images to PNG, JPEG, or WebP locally and download a ZIP.",["batch","convert","images","png","jpg","webp"],"image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif",true),
  d("image_compress_target","Compress Image to Target KB","media","local","Compress an image locally toward an exact KB target by adjusting quality and dimensions.",["compress","image","kb","target","smaller"],"image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"),
  d("image_social_crop","Social Media Image Crop","media","local","Crop an image locally to common social sizes and aspect ratios.",["social","crop","instagram","tiktok","youtube","image"],"image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"),
  d("favicon_generator","Favicon Generator","media","local","Create favicon PNG sizes and a web manifest snippet from one image, locally in a ZIP.",["favicon","icon","website","png"],"image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"),
  d("svg_optimize","Optimize SVG","media","local","Remove comments, metadata, and excess whitespace from an SVG locally without changing paths.",["svg","optimize","compress","vector"],".svg,image/svg+xml"),
  d("png_to_svg","PNG to SVG","media","gated","True vector tracing is gated until a reliable license-clean tracer is integrated. Ownerz will not fake it by embedding a raster image in an SVG.",["png","svg","vector","trace"],"image/png,.png"),
  d("image_upscale","Upscale Image","media","gated","AI upscale is gated until a real model/provider, exact quote, and caps are approved. No fake sharpening is sold as AI.",["upscale","image","ai","enhance"],"image/*"),
  d("image_restore","Restore Photo","media","gated","AI photo restoration is gated until a real model/provider, exact quote, and caps are approved.",["restore","photo","ai","repair"],"image/*"),
  d("image_remove_object","Remove Object from Photo","media","gated","AI object removal is gated until a real model/provider, exact quote, and caps are approved. Manual blur region is live in Media Studio.",["remove","object","photo","ai"],"image/*"),
  // C. Video / audio
  d("video_merge","Merge Videos","media","local","Join short videos locally in real time and export WebM. Nothing uploads; browser codec limits apply.",["merge","join","video"],"video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm",true),
  d("video_rotate_crop","Rotate and Crop Video","media","local","Rotate, flip, and center-crop a video locally, exporting WebM.",["rotate","crop","video"],"video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"),
  d("video_vertical_resize","Vertical Video Resize","media","local","Resize video to 9:16, 1:1, 4:5, or 16:9 locally with crop or blurred background, exporting WebM.",["vertical","resize","9:16","reels","tiktok","video"],"video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"),
  d("captions_editor","Captions Editor","media","local","Create, edit, shift, and convert SRT and VTT captions locally.",["captions","subtitles","srt","vtt","editor"],".srt,.vtt,text/plain"),
  d("captions_burn","Burn Captions into Video","media","local","Burn SRT or VTT captions into a video locally and export WebM. Nothing uploads.",["burn","captions","subtitles","video"],"video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"),
  d("audio_silence_remover","Remove Silence from Audio","media","local","Detect and remove long silent sections from audio locally and export WAV.",["silence","remove","audio","podcast"],"audio/mpeg,audio/wav,audio/ogg,audio/flac,.mp3,.wav,.ogg,.flac"),
  d("audio_noise_remover","Reduce Audio Noise","media","local","Basic local noise reduction with high-pass and spectral gating. It is not AI restoration and says so.",["noise","remove","audio","clean"],"audio/mpeg,audio/wav,audio/ogg,audio/flac,.mp3,.wav,.ogg,.flac"),
  d("audio_join","Join Audio","media","local","Join audio files locally in order, with optional crossfade, and export WAV.",["join","merge","audio"],"audio/mpeg,audio/wav,audio/ogg,audio/flac,.mp3,.wav,.ogg,.flac",true),
  d("ringtone_maker","Ringtone Maker","media","local","Cut a short ringtone locally with fades and export WAV.",["ringtone","audio","cut"],"audio/mpeg,audio/wav,audio/ogg,audio/flac,.mp3,.wav,.ogg,.flac"),
  d("text_to_speech","Text to Speech","media","local","Read text aloud with your browser voices. Recording/download depends on browser support and is labeled honestly.",["text","speech","tts","voice","read"]),
  d("screen_recorder","Screen Recorder","media","local","Record your screen, window, or tab locally after explicit browser permission. Nothing uploads.",["screen","record","video","capture"]),
  d("teleprompter","Teleprompter","media","local","A local teleprompter with speed, size, mirror mode, and countdown.",["teleprompter","script","video","present"]),
  d("vocal_separator","Separate Vocals and Instrumental","media","gated","Vocal separation is gated until a real model/provider, exact quote, and caps are approved. No fake karaoke split.",["vocal","instrumental","karaoke","separate"],"audio/*"),
  // D. Daily / work
  d("password_generator","Password Generator","security","local","Generate strong passwords locally with your browser random source. Nothing is sent or stored.",["password","generator","strong","random"]),
  d("passphrase_generator","Passphrase Generator","security","local","Generate memorable passphrases locally. Nothing is sent or stored.",["passphrase","password","generator","words"]),
  d("zip_create_extract","Create and Extract ZIP","documents","local","Create a ZIP or list and extract entries locally with zip-slip and decompression caps.",["zip","archive","extract","compress"],undefined,true),
  d("file_checksum","File Checksum","security","local","Compute SHA-256 and SHA-512 checksums locally and compare an expected value.",["checksum","sha256","sha512","hash","file"]),
  d("short_link","Short Link","account","stored","Create an expiring short link on your account and selected network. Storage is quoted by size x retention; delete or extend in Expiry Center.",["short","link","url","redirect"]),
  d("bio_page","Bio Page","account","stored","Create a simple expiring bio page with links. Storage is quoted by size x retention; no ads or tracking pixels.",["bio","link","page","profile"]),
  d("poll_maker","Poll Maker","account","stored","Create an expiring poll and share the link. Responses are capped, results are owner-only unless you publish them.",["poll","vote","survey"]),
  d("form_builder","Form Builder","account","stored","Create a simple expiring form and collect capped responses. Owner-only results; delete or extend in Expiry Center.",["form","collect","responses","survey"]),
  d("booking_page","Booking Page","account","stored","Publish simple availability slots and collect booking requests. This is a request page, not calendar sync or payment.",["booking","appointment","schedule","slots"]),
  d("cv_builder","CV Builder","documents","local","Build a clean CV PDF locally from structured fields. Nothing uploads.",["cv","resume","pdf","job"]),
  d("quote_generator","Quote Generator","documents","local","Create a clean quote PDF locally with exact decimal totals.",["quote","estimate","pdf","business"]),
  d("receipt_generator","Receipt Generator","documents","local","Create a clean receipt PDF locally with exact decimal totals.",["receipt","pdf","payment","business"]),
  d("contract_generator","Simple Contract Generator","documents","local","Create a simple agreement PDF locally from your own terms. Template only, not legal advice.",["contract","agreement","pdf","simple"]),
  d("currency_converter","Currency Converter","agents","hosted","Convert currencies with cached daily reference rates. Reference only, not a trading or settlement rate.",["currency","convert","exchange","money"]),
  d("unit_converter","Unit Converter","agents","hosted","Convert length, mass, temperature, volume, area, speed, and data units exactly.",["unit","convert","measure"]),
  d("timezone_converter","Timezone Converter","agents","hosted","Convert a date and time between IANA timezones, including DST rules.",["timezone","time","convert","dst"]),
  d("word_counter","Word Counter","documents","hosted","Count words, characters, sentences, paragraphs, and reading time.",["word","count","characters","reading"]),
  d("text_cleaner","Text Cleaner","documents","hosted","Clean whitespace, duplicate lines, case, accents, and slugs in text.",["text","clean","slug","case","lines"]),
  d("file_compare","Compare Files","security","local","Compare two files locally by size, type, and SHA-512, with a text line diff for small text files.",["compare","files","diff","hash"],undefined,true),
  // E. Web / security / crypto
  d("seo_meta_preview","SEO and Social Preview","agents","hosted","Fetch a public page safely and preview title, description, canonical, robots, Open Graph, and Twitter cards.",["seo","meta","og","preview","website"]),
  d("broken_link_checker","Broken Link Checker","agents","hosted","Check a bounded set of links from a public page with SSRF protection and rate limits.",["broken","link","checker","website"]),
  d("email_auth_check","Email Authentication Check","security","hosted","Check public SPF, DKIM selector, and DMARC DNS records for a domain.",["spf","dkim","dmarc","email","dns"]),
  d("email_header_analyzer","Email Header Analyzer","security","hosted","Parse pasted email headers locally in the hosted sandbox: hops, authentication results, and warnings. Values are bounded and not stored.",["email","header","analyzer","spf","dkim"]),
  d("wallet_history_csv","Wallet History CSV","agents","hosted","Export bounded public Starknet wallet activity as CSV from public RPC/index data. Public data only.",["wallet","history","csv","starknet","export"]),
  d("token_market_brief","Token Market Brief","agents","hosted","A bounded public token price and market snapshot. Information only, not financial advice.",["token","market","price","brief","crypto"]),
  d("address_risk_check","Address Risk Check","security","hosted","Heuristic public checks for a Starknet or EVM address: format, contract/account signals, and known Ownerz objects. Not a safety guarantee.",["address","risk","wallet","check","security"]),
  d("signature_verify","Verify Signature","security","hosted","Verify an Ed25519 signature over a message with a public key. No private key is accepted.",["signature","verify","ed25519","public key"]),
  d("chinchon_scorekeeper","Chinchon","games","local","Scorekeeper for in-person Chinchon: 2 to 8 players, limits 50/70/100/150 or custom, round shortcuts, menos diez, chinchon instant win, elimination and rejoin. Free, no signup, saved only on this device.",["chinchon","scorekeeper","score","cards","game","anotador","puntos"]),
  d("tax_history_export","Tax History Export","agents","hosted","Export bounded public wallet activity in a tax-friendly CSV with dates and amounts. Not tax advice; verify with your accountant.",["tax","history","csv","wallet","export"]),
];
export const EVERYDAY_TOOL_IDS = EVERYDAY_TOOLS.map((t) => t.id);
export const everydayTool = (id: string) => EVERYDAY_TOOLS.find((t) => t.id === id);
