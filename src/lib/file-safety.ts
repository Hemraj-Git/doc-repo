// Looks inside uploaded Office and PDF files for the tricks used to attack the person who
// opens them: macros, ActiveX, remote templates, DDE, embedded programs, PDF launch
// actions and attachments, and zip bombs. It doesn't recognise known malware; there is
// no antivirus engine. Server-side only (it uses node:zlib), but it has no other server
// imports so the tests can load it directly.

import { inflateRawSync } from "node:zlib"
import * as XLSX from "xlsx"
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, type PDFObject } from "pdf-lib"

export type SafetyResult = { ok: true } | { ok: false; reason: string }

const OK: SafetyResult = { ok: true }
const reject = (reason: string): SafetyResult => ({ ok: false, reason })

/** Limits for zip-based files (docx, xlsx, pptx). Real Office files are far below them. */
export const ZIP_LIMITS = { maxEntries: 5000, maxUnpackedBytes: 300 * 1024 * 1024 }

const LABEL: Record<string, string> = {
  doc: "Word",
  docx: "Word",
  xls: "Excel",
  xlsx: "Excel",
  ppt: "PowerPoint",
  pptx: "PowerPoint",
}
const MODERN: Record<string, string> = { doc: "docx", docx: "docx", xls: "xlsx", xlsx: "xlsx", ppt: "pptx", pptx: "pptx" }

const MESSAGES = {
  macros: (ext: string) =>
    `This ${LABEL[ext]} file contains macros, which aren't allowed. Save it as a normal .${MODERN[ext]} file without macros and upload again.`,
  activeX: (ext: string) => `This ${LABEL[ext]} file contains ActiveX controls, which aren't allowed. Remove them and upload again.`,
  remote: (ext: string) =>
    `This ${LABEL[ext]} file loads content from somewhere else (a remote template or linked object), which isn't allowed. Remove the link and upload again.`,
  dde: (ext: string) => `This ${LABEL[ext]} file contains DDE links, which can run programs. Remove them and upload again.`,
  embedded: (ext: string) =>
    `This ${LABEL[ext]} file has another file or program packaged inside it, which isn't allowed. Remove the embedded object and upload again.`,
  program: (ext: string) => `This ${LABEL[ext]} file has a button or link that runs a program, which isn't allowed. Remove it and upload again.`,
  encrypted: (ext: string) => `Password-protected ${LABEL[ext]} files can't be checked. Remove the password and upload again.`,
  damaged: (ext: string) => `This ${LABEL[ext]} file looks damaged, so it can't be checked. Re-save it and upload again.`,
  bomb: "This file is far larger once unpacked than any normal document, so it can't be accepted.",
  pdfAttachments: "This PDF has files attached inside it, which isn't allowed. Remove the attachments (or print it to a new PDF) and upload again.",
  pdfLaunch: "This PDF tries to open programs on the computer, which isn't allowed. Print it to a new PDF and upload again.",
}

/** Checks a file whose extension and first bytes have already been verified. */
export async function inspectFile(ext: string, bytes: Uint8Array): Promise<SafetyResult> {
  switch (ext) {
    case "docx":
    case "xlsx":
    case "pptx":
      return inspectOoxml(ext, bytes)
    case "doc":
    case "xls":
    case "ppt":
      return inspectLegacyOffice(ext, bytes)
    case "pdf":
      return inspectPdf(bytes)
    default:
      return OK // images and CSV: the first-bytes check already covers them
  }
}

// -----------------------------------------------------------------------------
// Zip reading. The central directory gives every entry's size before anything is
// unpacked, and each entry is inflated with a hard cap, so a zip bomb never expands.
// -----------------------------------------------------------------------------

type ZipEntry = { name: string; method: number; flags: number; compressedSize: number; size: number; localOffset: number }

class ZipError extends Error {
  kind: "damaged" | "bomb"
  constructor(kind: "damaged" | "bomb") {
    super(kind)
    this.kind = kind
  }
}

function readZipDirectory(b: Uint8Array): ZipEntry[] {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let eocd = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ZipError("damaged")
  const total = dv.getUint16(eocd + 10, true)
  const dirOffset = dv.getUint32(eocd + 16, true)
  // Zip64 markers: no Office document under 50 MB needs them.
  if (total === 0xffff || dirOffset === 0xffffffff) throw new ZipError("bomb")
  if (total > ZIP_LIMITS.maxEntries) throw new ZipError("bomb")

  const names = new TextDecoder()
  const entries: ZipEntry[] = []
  let p = dirOffset
  let unpacked = 0
  for (let n = 0; n < total; n++) {
    if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw new ZipError("damaged")
    const nameLength = dv.getUint16(p + 28, true)
    const entry: ZipEntry = {
      flags: dv.getUint16(p + 8, true),
      method: dv.getUint16(p + 10, true),
      compressedSize: dv.getUint32(p + 20, true),
      size: dv.getUint32(p + 24, true),
      localOffset: dv.getUint32(p + 42, true),
      name: names.decode(b.subarray(p + 46, p + 46 + nameLength)),
    }
    if (entry.size === 0xffffffff || entry.compressedSize === 0xffffffff) throw new ZipError("bomb")
    unpacked += entry.size
    if (unpacked > ZIP_LIMITS.maxUnpackedBytes) throw new ZipError("bomb")
    entries.push(entry)
    p += 46 + nameLength + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true)
  }
  return entries
}

/** Unpacks one entry, refusing to produce more than its declared size. */
function unzipEntry(b: Uint8Array, e: ZipEntry): Uint8Array {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const h = e.localOffset
  if (h + 30 > b.length || dv.getUint32(h, true) !== 0x04034b50) throw new ZipError("damaged")
  if (e.flags & 1) throw new ZipError("damaged") // encrypted entry
  const start = h + 30 + dv.getUint16(h + 26, true) + dv.getUint16(h + 28, true)
  const data = b.subarray(start, start + e.compressedSize)
  if (data.length !== e.compressedSize) throw new ZipError("damaged")
  let out: Uint8Array
  if (e.method === 0) out = data
  else if (e.method === 8) {
    try {
      out = e.size === 0 ? new Uint8Array(0) : inflateRawSync(data, { maxOutputLength: e.size })
    } catch {
      throw new ZipError("damaged") // corrupt, or bigger than it claims
    }
  } else throw new ZipError("damaged")
  if (out.length !== e.size) throw new ZipError("damaged")
  return out
}

/** XML text, honouring a UTF-16 encoding and resolving character references (&#68; → D). */
function xmlText(bytes: Uint8Array): string {
  let encoding = "utf-8"
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le"
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be"
  else if (bytes[0] === 0x3c && bytes[1] === 0x00) encoding = "utf-16le"
  else if (bytes[0] === 0x00 && bytes[1] === 0x3c) encoding = "utf-16be"
  const text = new TextDecoder(encoding).decode(bytes)
  return text.replace(/&#(x?)([0-9a-f]+);/gi, (m, hex: string, digits: string) => {
    const code = parseInt(digits, hex ? 16 : 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
  })
}

const EXTERNAL_TYPES = /\/(attachedTemplate|oleObject|frame|subDocument)$/i

function inspectOoxml(ext: string, bytes: Uint8Array): SafetyResult {
  try {
    const entries = readZipDirectory(bytes)
    const read = (e: ZipEntry) => xmlText(unzipEntry(bytes, e))

    for (const e of entries) {
      const name = e.name.toLowerCase()
      if (/(^|\/)vbaproject\.bin$/.test(name) || /(^|\/)vbadata\.xml$/.test(name) || /^xl\/(intl)?macrosheets\//.test(name)) {
        return reject(MESSAGES.macros(ext))
      }
      if (/(^|\/)activex\//.test(name)) return reject(MESSAGES.activeX(ext))
    }

    for (const e of entries) {
      const name = e.name.toLowerCase()

      if (name === "[content_types].xml") {
        // Only Override entries describe parts that exist; some tools list a vbaProject Default even with no macros.
        const overrides = read(e).match(/<(?:\w+:)?Override\b[^>]*>/gi) ?? []
        if (overrides.some((o) => /macroEnabled|vbaProject|vbaData/i.test(o))) return reject(MESSAGES.macros(ext))
      } else if (name.endsWith(".rels")) {
        for (const rel of read(e).match(/<(?:\w+:)?Relationship\b[^>]*>/gi) ?? []) {
          const external = /\bTargetMode\s*=\s*["']External["']/i.test(rel)
          const type = /\bType\s*=\s*["']([^"']*)["']/i.exec(rel)?.[1] ?? ""
          if (external && EXTERNAL_TYPES.test(type)) return reject(MESSAGES.remote(ext))
        }
      } else if (/^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$|^word\/glossary\/document\.xml$/.test(name)) {
        const xml = read(e)
        // Field codes can be split across runs ("DD" + "EAUTO"), so join them all before matching.
        const instr = [...xml.matchAll(/<(?:\w+:)?instrText\b[^>]*>([^<]*)</gi)].map((m) => m[1]).join("")
        const simple = [...xml.matchAll(/<(?:\w+:)?fldSimple\b[^>]*\binstr\s*=\s*("[^"]*"|'[^']*')/gi)].map((m) => m[1])
        if ([instr, ...simple].some((s) => /\bDDE(AUTO)?\b/i.test(s))) return reject(MESSAGES.dde(ext))
      } else if (/^xl\/externallinks\/[^/]+\.xml$/.test(name)) {
        if (/<(?:\w+:)?(ddeLink|oleLink)\b/i.test(read(e))) return reject(MESSAGES.dde(ext))
      } else if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
        // DDE formulas look like app|'topic'!item. Quoted strings are removed first so text such as "a|b!" isn't mistaken for one.
        for (const m of read(e).matchAll(/<(?:\w+:)?f\b[^>]*>([^<]*)</gi)) {
          const formula = m[1].replace(/&quot;/g, '"').replace(/"[^"]*"/g, "")
          if (/\|/.test(formula) && /!/.test(formula)) return reject(MESSAGES.dde(ext))
        }
      } else if (/^ppt\/(slides|slidelayouts|slidemasters)\/[^/]+\.xml$/.test(name)) {
        const xml = read(e)
        if (/ppaction:\/\/macro/i.test(xml)) return reject(MESSAGES.macros(ext))
        if (/ppaction:\/\/program/i.test(xml)) return reject(MESSAGES.program(ext))
      } else if (/(^|\/)embeddings\/[^/]+\.bin$/.test(name)) {
        // An OLE "Package" (Ole10Native) can carry any file, including programs and scripts.
        const inner = compoundFile(unzipEntry(bytes, e))
        if (inner && hasOle10Native(inner)) return reject(MESSAGES.embedded(ext))
      }
    }
    return OK
  } catch (error) {
    if (error instanceof ZipError) return reject(error.kind === "bomb" ? MESSAGES.bomb : MESSAGES.damaged(ext))
    throw error
  }
}

// -----------------------------------------------------------------------------
// Legacy Office (.doc, .xls, .ppt): OLE compound files.
// -----------------------------------------------------------------------------

/** The parts of SheetJS's compound-file reader this uses (it ships untyped). */
type Cfb = { FullPaths: string[]; FileIndex: { content?: ArrayLike<number> | null }[] }

function compoundFile(bytes: Uint8Array): Cfb | null {
  try {
    return XLSX.CFB.read(bytes, { type: "buffer" }) as Cfb
  } catch {
    return null
  }
}

/** Last part of each storage or stream path, e.g. "Root Entry/Macros/VBA/" → "VBA". */
const pathNames = (cfb: Cfb) => cfb.FullPaths.map((p) => p.replace(/\/$/, "").split("/").pop() ?? "")

const hasOle10Native = (cfb: Cfb) => pathNames(cfb).some((n) => n.toLowerCase() === "\x01ole10native")

function streamBytes(cfb: Cfb, name: string): Uint8Array | null {
  const i = cfb.FullPaths.findIndex((p) => p.split("/").pop()?.toLowerCase() === name.toLowerCase())
  const content = i >= 0 ? cfb.FileIndex[i]?.content : null
  return content ? Uint8Array.from(content) : null
}

function inspectLegacyOffice(ext: string, bytes: Uint8Array): SafetyResult {
  const cfb = compoundFile(bytes)
  if (!cfb) return reject(MESSAGES.damaged(ext))

  const names = pathNames(cfb).map((n) => n.toLowerCase())
  if (names.some((n) => n === "vba" || n === "_vba_project_cur" || n === "_vba_project" || n === "macros")) return reject(MESSAGES.macros(ext))
  if (hasOle10Native(cfb)) return reject(MESSAGES.embedded(ext))

  if (ext === "xls") {
    const workbook = streamBytes(cfb, "Workbook") ?? streamBytes(cfb, "Book")
    if (workbook) {
      const found = scanExcelGlobals(workbook)
      if (found === "macro-sheet") return reject(MESSAGES.macros(ext))
      if (found === "encrypted") return reject(MESSAGES.encrypted(ext))
    }
  }

  if (ext === "ppt") {
    // PowerPoint keeps its VBA project inside the main stream: a VBAInfo container (0x03FF)
    // holding a VBAInfoAtom (0x0400).
    const main = streamBytes(cfb, "PowerPoint Document")
    if (main) {
      for (let i = 0; i + 12 <= main.length; i++) {
        if (main[i] === 0x0f && main[i + 1] === 0x00 && main[i + 2] === 0xff && main[i + 3] === 0x03 && main[i + 10] === 0x00 && main[i + 11] === 0x04) {
          return reject(MESSAGES.macros(ext))
        }
      }
    }
  }
  return OK
}

/**
 * Walks the workbook-globals records of an .xls file. Excel 4.0 (XLM) macro sheets and VB
 * modules are listed as BoundSheet records (0x0085) of type 1 or 6; a FILEPASS record
 * (0x002F) means the file is encrypted and the rest can't be read.
 */
function scanExcelGlobals(stream: Uint8Array): "macro-sheet" | "encrypted" | null {
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
  let p = 0
  while (p + 4 <= stream.length) {
    const type = dv.getUint16(p, true)
    const size = dv.getUint16(p + 2, true)
    if (type === 0x002f) return "encrypted"
    if (type === 0x0085 && size >= 6 && p + 4 + 6 <= stream.length) {
      const sheetType = stream[p + 4 + 5]
      if (sheetType === 0x01 || sheetType === 0x06) return "macro-sheet"
    }
    if (type === 0x000a) break // end of the globals
    p += 4 + size
  }
  return null
}

// -----------------------------------------------------------------------------
// PDF. JavaScript is allowed (fillable forms use it); attached files and launch
// actions are not. Every object is walked, including those in compressed streams.
// -----------------------------------------------------------------------------

async function inspectPdf(bytes: Uint8Array): Promise<SafetyResult> {
  let pdf: PDFDocument
  try {
    pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false })
  } catch (error) {
    // Unusual but harmless PDFs still upload; note it for the server log.
    console.warn(`[file-safety] PDF could not be parsed, accepted unchecked: ${(error as Error).message}`)
    return OK
  }

  const name = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : null)
  const state: { found: "launch" | "attachment" | null } = { found: null }
  const seen = new Set<PDFObject>()

  const walk = (o: PDFObject | undefined, depth: number) => {
    if (!o || state.found || depth > 64 || seen.has(o)) return
    seen.add(o)
    const dict = o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null
    if (dict) {
      if (name(dict.get(PDFName.of("S"))) === "Launch") state.found = "launch"
      else if (name(dict.get(PDFName.of("Subtype"))) === "FileAttachment" || dict.has(PDFName.of("EF")) || dict.has(PDFName.of("EmbeddedFiles"))) {
        state.found = "attachment"
      }
      for (const [, value] of dict.entries()) walk(value, depth + 1)
    } else if (o instanceof PDFArray) {
      for (const value of o.asArray()) walk(value, depth + 1)
    }
  }
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    walk(object, 0)
    if (state.found) break
  }

  if (state.found === "launch") return reject(MESSAGES.pdfLaunch)
  if (state.found === "attachment") return reject(MESSAGES.pdfAttachments)
  return OK
}
